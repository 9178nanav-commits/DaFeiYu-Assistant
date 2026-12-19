const { quickCommand } = require("./languages");
const { shortcut } = require("./shortcuts");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const appNames = [...Object.keys(programs), ...folders];
// Names models often use for the same programs.
const aliases = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  finder: "files",
  "file explorer": "files",
  "system settings": "settings",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
};
// "Chrome", "Google Chrome.app" and "Safari" mean listed programs.
function appName(text) {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.app$/, "");
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}
// Every desktop driver accepts these chords.
const chordPattern =
  "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown)";
const chordOnly = new RegExp("^" + chordPattern + "$", "i");

function spoken(input) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey,? )?open ?sky,? /, "")
    .replace(/^(?:can you |could you )/, "")
    .replace(/^please,? /, "")
    .replace(/,? please$/, "");
}
function local(input, language, platform = process.platform) {
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  const text = spoken(input);
  const open = /^open (?:(?:my|the) )?([a-z]+)( folder)?$/.exec(text);
  if (
    open &&
    (folders.includes(open[1]) ||
      (!open[2] && Object.hasOwn(programs, open[1])))
  )
    return { action: "open", text: open[1] };
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact.
  const key = new RegExp("^press (" + chordPattern + ")$", "i");
  const chord = key.exec(input.trim()) || key.exec(text);
  if (chord) return { action: "press", text: chord[1] };
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  const cleanZh = input.trim().replace(/[，,。！？.!?、；;]+$/g, "");
  if (/^(?:下一个|下一个视频|下一条|换下一个|换一个|下个视频)$/.test(cleanZh))
    return { action: "press", text: "down" };
  if (/^(?:上一个|上一个视频|上一条|回上一个|上个视频)$/.test(cleanZh))
    return { action: "press", text: "up" };
  if (/^(?:暂停|播放|暂停视频|继续播放|停一下)$/.test(cleanZh))
    return { action: "press", text: "space" };
  if (/^(?:请|帮我)?(?:查(?:一下?)?|查询|看(?:一下?)?|看看|查看)?(?:现在|当前|今日|今天|累计|api|deepseek|gemini)?(?:账户)?(?:余额|花费|消费|费用|额度|剩余额度|花了多少(?:钱)?|用了多少(?:钱)?|还剩多少(?:钱)?|还有多少(?:钱)?|多少(?:钱)?)(?:多少(?:钱)?|了)?[？?]?$/i.test(cleanZh) && /(?:余额|花费|消费|费用|额度|花了|用了|还剩|还有多少)/.test(cleanZh))
    return { action: "check_balance" };
  return quickCommand(input, language);
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language = "auto") {
    const previous = this.previous;
    this.reset();
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more)$/.test(
        spoken(input),
      ) ||
        (["auto", "zh", "zh-Hans", "zh-Hant"].includes(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
const actions = [
  "open",
  "close_window",
  "kill_app",
  "focus_window",
  "maximize_window",
  "minimize_window",
  "volume",
  "check_balance",
  "find_files",
  "copy_file",
  "move",
  "click",
  "double_click",
  "right_click",
  "click_text",
  "double_click_text",
  "zoom",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
];
const number = { type: "number", minimum: 0, maximum: 1000 };
const maxSteps = 16;
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits. All positions and dimensions use 0 to 1000 on each axis. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "Literal typing, label, shortcut, target visible text (for click_text/double_click_text), window/app keyword (for open/close_window/kill_app/focus_window), file search query (for find_files), exact file path (for copy_file), or built-in: " +
                appNames.join(", "),
            },
            dy: {
              type: "integer",
              description: "Scroll amount. Positive down.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
          },
        },
      },
    },
  },
};
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (s && (s.action === "key" || s.action === "hotkey" || s.action === "shortcut")) {
      s.action = "press";
    }
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    if (s.action === "press") {
      if (!s.text) {
        if (typeof s.key === "string") s.text = s.key;
        else if (Array.isArray(s.keys)) s.text = s.keys.join("+");
      }
      if (typeof s.text === "string") {
        s.text = s.text
          .replace(/\b(?:win|windows|super)\b/gi, "meta")
          .replace(/\b(?:control)\b/gi, "ctrl")
          .replace(/\b(?:cmd|command)\b/gi, "primary")
          .replace(/\b(?:esc)\b/gi, "escape")
          .replace(/\b(?:return)\b/gi, "enter");
      }
    }
    if (s.action === "scroll" && Number.isFinite(s.dy)) s.dy = Math.round(s.dy);
    if (s.action === "record" && Number.isFinite(s.seconds))
      s.seconds = Math.max(1, Math.min(15, Math.round(s.seconds)));
    const { action: a, x, y, w, h } = s;
    if (
      [
        "open",
        "close_window",
        "kill_app",
        "focus_window",
        "maximize_window",
        "minimize_window",
        "volume",
        "click_text",
        "double_click_text",
        "find_files",
        "copy_file",
        "type",
        "press",
        "label",
      ].includes(a) &&
      (typeof s.text !== "string" || !s.text || s.text.length > 5000)
    )
      throw Error("Invalid text");
    if (a === "open") {
      const name = appName(s.text);
      s.text = appNames.includes(name) ? name : s.text.trim();
    }
    if (a === "press" && !chordOnly.test(s.text.trim()))
      throw Error("Unsupported shortcut");
    if (a === "scroll" && (!Number.isInteger(s.dy) || Math.abs(s.dy) > 3000))
      throw Error("Invalid scroll amount");
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (
      ["move", "zoom", "label", "line", "box", "copy_region"].includes(a) ||
      x != null ||
      y != null
    ) {
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000))
        throw Error("Invalid position");
    }
    if (
      ["box", "line", "copy_region"].includes(a) &&
      (![w, h].every((n) => Number.isFinite(n) && n > 0) ||
        x + w > 1000 ||
        y + h > 1000)
    )
      throw Error("Invalid region");
  }
  return steps;
}
module.exports = {
  spoken,
  local,
  LocalCommands,
  programs,
  folders,
  validate,
  tool,
  maxSteps,
};
