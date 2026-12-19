const { conversation } = require("./conversation");
const { Speech } = require("./speech");
const { readMessage } = require("./chat-stream");
const { instructions } = require("./realtime");
const { tool, validate, LocalCommands } = require("./commands");

class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.lastTurnAt = 0;
    this.rate = this.constructor.rate;
    this.speech = new Speech(
      () => {
        if (!this.runningTurn) {
          this.interrupt();
          this.status("Listening…");
        }
      },
      (audio, pending) => this.ask(null, audio, pending),
      this.prepare,
      this.rate,
    );
  }
  audio(data) {
    this.speech.push(data);
  }
  abortPendingAsr() {
    this.asrCtrl?.abort();
    this.asrCtrl = null;
    this.speech?.reset?.();
  }
  async ask(text, audio, pending) {
    if (this.closed) return;
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    // If voice arrives via local ASR, transcribe FIRST before aborting a running multi-step turn,
    // so coughs, speaker bleed, or filler ("呃"/"嗯") never kill an in-progress task.
    const fromVoice = !!audio;
    if (fromVoice && this.isStandby?.()) return;
    if (audio && this.speech.recognize) {
      const asrCtrl = pending?.controller ?? new AbortController();
      this.asrCtrl = asrCtrl;
      if (!this.runningTurn) {
        this.arm();
        this.status("Transcribing locally…");
      }
      try {
        text = await this.speech.transcript(audio, asrCtrl.signal, pending);
      } catch (e) {
        if (!this.runningTurn && !asrCtrl.signal.aborted && !this.isStandby?.()) {
          console.log("[opensky] turn_err:", e.message);
          this.done(e.message);
        }
        return;
      } finally {
        if (this.asrCtrl === asrCtrl) this.asrCtrl = null;
      }
      if (this.closed || asrCtrl.signal.aborted || this.isStandby?.()) return;
      const cleaned = (text || "").trim();
      if (!cleaned || /^[呃嗯啊哦额唉哼哈，,。！？.!?、；;\s]+$/.test(cleaned)) {
        if (!this.runningTurn) this.done("Listening…");
        return;
      }
      text = cleaned;
      audio = null;
      this.log?.("ASR", cleaned);
      this.status("🗣️ " + cleaned);
    } else if (text) {
      this.log?.("CMD", text);
    }
    this.turn?.abort();
    const turn = new AbortController();
    this.turn = turn;
    this.runningTurn = true;
    try {
      if (text && fromVoice && this.interceptHabit) {
        const hres = await this.interceptHabit(text);
        if (turn.signal.aborted) return;
        if (hres?.handled) {
          this.done(hres.message || "Done");
          return;
        }
        if (hres?.rewrite) text = hres.rewrite;
      }
      if (text && this.speech.recognize) {
        const step = this.shortcuts.match(text, this.language);
        const numbered = this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          try {
            const result = await this.act(validate([step]), true);
            if (turn.signal.aborted) return;
            this.shortcuts.completed(step);
            this.done(result || "Done · " + text);
            return;
          } catch (localErr) {
            if (
              ![
                "open",
                "close_window",
                "focus_window",
                "maximize_window",
                "minimize_window",
              ].includes(step.action) ||
              turn.signal.aborted
            )
              throw localErr;
          }
        }
        if (this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
      }
      if (this.history.length && this.lastTurnAt && Date.now() - this.lastTurnAt > 60000) {
        this.history = [];
      }
      const dialogue =
        !audio && conversation(text, this.history, this.preferences);
      const now = new Date();
      const clockHint = `\nCurrent local time: ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}.`;
      const asrHint =
        "\nVoice commands may contain Chinese/English homophone speech-to-text typos; infer the real app, tab, or button from the visible screen and open windows.";
      const habitHint = this.habitsPrompt ? this.habitsPrompt(text || "") : "";
      const messages = dialogue || [
        {
          role: "system",
          content: [instructions + clockHint + asrHint, habitHint, this.preferences]
            .filter(Boolean)
            .join("\n"),
        },
        ...this.history,
      ];
      const prompt = audio
        ? {
            type: "input_audio",
            input_audio: { format: "wav", data: audio.split(",")[1] },
          }
        : { type: "text", text };
      const seen = new Set();
      for (let i = 0; i < 20; i++) {
        this.arm();
        let frameMs = 0, observeMs = 0;
        if (!dialogue) {
          this.status("Looking…");
          const tFrame = Date.now();
          const url = await this.frame();
          frameMs = Date.now() - tFrame;
          if (turn.signal.aborted) return;
          const tObs = Date.now();
          const hint = this.observe && (await this.observe(url));
          observeMs = Date.now() - tObs;
          if (turn.signal.aborted) return;
          const content = [
            i
              ? { type: "text", text: "Updated screen after your actions." }
              : prompt,
            ...(hint ? [{ type: "text", text: hint }] : []),
            { type: "image_url", image_url: { url } },
          ];
          messages.push({ role: "user", content });
        }
        this.status("Thinking…");
        const tLlm = Date.now();
        let res, requestSignal;
        for (let attempt = 0; attempt < 3; attempt++) {
          requestSignal = AbortSignal.any([
            turn.signal,
            AbortSignal.timeout(45000),
          ]);
          try {
            res = await this.request(endpoint, {
              method: "POST",
              redirect: "error",
              signal: requestSignal,
              headers: {
                ...(this.key ? { Authorization: "Bearer " + this.key } : {}),
                "Content-Type": "application/json",
                ...this.constructor.headers,
              },
              body: JSON.stringify({
                model: this.model,
                ...(this.constructor.stream ? { stream: true } : {}),
                messages,
                tools: dialogue
                  ? undefined
                  : [
                      {
                        type: "function",
                        function: {
                          name: tool.name,
                          description: tool.description,
                          parameters: tool.parameters,
                        },
                      },
                    ],
                ...this.options?.(),
              }),
            });
            break;
          } catch (netErr) {
            if (attempt < 2 && !turn.signal.aborted && /fetch failed|ECONNRESET|socket|EOF|ETIMEDOUT|timeout|aborted/i.test(String(netErr?.message || "") + " " + String(netErr?.cause?.code || ""))) {
              console.log("[opensky] fetch retry", attempt + 1, netErr.message, netErr.cause?.code || "");
              this.log?.("RETRY", `attempt=${attempt + 1} err=${netErr.message} code=${netErr.cause?.code || ""}`);
              await new Promise((r) => setTimeout(r, 300));
              continue;
            }
            throw netErr;
          }
        }
        if (!res.ok)
          throw Error(
            {
              401: "Check your " + label + " API key.",
              402: label + " needs more credits.",
              429: label + " rate limit reached. Try again shortly.",
            }[res.status] ||
              label + " returned " + res.status + ". Check model availability.",
          );
        let reportedUsage = null;
        const message = await readMessage(
          res,
          requestSignal,
          (partial) => {
            if (!turn.signal.aborted) this.status(partial);
          },
          label,
          (u) => {
            reportedUsage = u;
          },
        );
        const llmMs = Date.now() - tLlm;
        const rtok = reportedUsage?.completion_tokens_details?.reasoning_tokens ?? "";
        this.log?.(
          "PERF",
          `step=${i + 1} frame=${frameMs}ms obs=${observeMs}ms llm=${llmMs}ms tok=${reportedUsage?.prompt_tokens ?? "?"}/${reportedUsage?.completion_tokens ?? "?"}${rtok !== "" ? "(think=" + rtok + ")" : ""}`,
        );
        try {
          const pt = Number(reportedUsage?.prompt_tokens || (dialogue ? 500 : 1200));
          const ct = Number(reportedUsage?.completion_tokens || 120);
          const port = process.env.OPENSKY_WHISPER_PORT || "8178";
          fetch(`http://127.0.0.1:${port}/usage/record`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              provider: this.provider || label,
              model: this.model || "",
              prompt_tokens: pt,
              completion_tokens: ct,
            }),
          }).catch(() => {});
        } catch {}
        if (turn.signal.aborted) return;
        if (!message) throw Error("No response from " + label + ".");
        if (!message.tool_calls?.length) {
          const reply =
            typeof message.content === "string" && message.content.trim()
              ? message.content.trim()
              : "Done";
          this.history = [
            ...this.history,
            { role: "user", content: text || "Previous spoken request" },
            { role: "assistant", content: reply },
          ].slice(-8);
          this.log?.("REPLY", reply);
          this.done(reply);
          return;
        }
        if (
          dialogue ||
          message.tool_calls.length !== 1 ||
          !message.tool_calls[0]?.id ||
          message.tool_calls[0].function?.name !== tool.name
        )
          throw Error("Unsupported tool request.");
        const call = message.tool_calls[0];
        console.log("[opensky] tool_call:", call.function.arguments);
        this.log?.("TOOL", call.function.arguments);
        if (typeof call.id !== "string" || seen.has(call.id))
          throw Error("Paused · Duplicate tool request.");
        seen.add(call.id);
        let parsed;
        let result;
        try {
          parsed = JSON.parse(call.function.arguments);
          if (typeof parsed?.steps === "string") {
            parsed.steps = JSON.parse(parsed.steps);
          }
          result = await this.act(validate(parsed?.steps));
        } catch (stepErr) {
          if (turn.signal.aborted) return;
          if (/Paused|Cancelled|You took control/i.test(stepErr.message))
            throw stepErr;
          console.log("[opensky] step_retry_err:", stepErr.message);
          this.log?.("STEP_ERR", stepErr.message);
          result =
            "Tool error: " +
            stepErr.message +
            ". Return valid JSON object {steps:[{action,...}]} with valid x,y numbers.";
        }
        if (turn.signal.aborted) return;
        messages.at(-1).content.splice(1);
        messages.push(message, {
          role: "tool",
          tool_call_id: call.id,
          content: result || "Executed",
        });
      }
      throw Error("Paused after 20 steps.");
    } catch (e) {
      console.log("[opensky] turn_err:", e.message, e.cause?.code || e.cause?.message || "");
      this.log?.("ERR", `${e.message}${e.cause?.code ? " (" + e.cause.code + ")" : ""}`);
      if (!turn.signal.aborted) {
        if (/API key|credits|Whisper disconnected|Start whisper-server/i.test(e.message))
          this.fail(e.message);
        else {
          this.speech.reset();
          this.done(e.message);
        }
      }
    } finally {
      this.lastTurnAt = Date.now();
      if (this.turn === turn) this.runningTurn = false;
    }
  }
  interrupt() {
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = ChatCompletions;
