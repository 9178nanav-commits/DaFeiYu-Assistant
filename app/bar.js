const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording;
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  input.placeholder =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  refresh();
}
let voice = false,
  busy = false,
  stream,
  context,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;
const panel = document.querySelector("main");
function resizeBar() {
  const style = getComputedStyle(panel);
  const settings = $("settings");
  let height =
    panel.offsetHeight +
    parseFloat(style.marginTop) +
    parseFloat(style.marginBottom);
  if (!settings.hidden) {
    // Ask for the full page even when it is squeezed into the compact window.
    const limit = parseFloat(getComputedStyle(settings).maxHeight);
    height += Math.min(settings.scrollHeight, limit) - settings.offsetHeight;
  }
  sky.send("resize", height, !settings.hidden);
}
const barObserver = new ResizeObserver(resizeBar);
barObserver.observe(panel);
// Switching tabs can change the content height without resizing the panel.
for (const child of $("settings").children) barObserver.observe(child);

// The live state already has a dedicated line. Avoid opening an answer
// panel for a second copy of "Listening" on every quiet turn.
let listeningMessage = false;
function syncResponse() {
  $("response").hidden =
    !$("answer").textContent ||
    (listeningMessage && voice && !$("identity").hidden);
}
function refresh() {
  const text = !!input.value.trim();
  $("go").hidden = !!prefs?.wayland && !text;
  $("go").classList.toggle("text", text);
  $("go").classList.toggle("voice", voice);
  $("go").title = text
    ? tr("Run command")
    : voice
      ? tr("End voice")
      : tr("Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  $("stop").hidden = !busy && !voice;
  $("state").textContent = voice
    ? prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm"
      ? tr("Sharing mic + screen")
      : wording?.listening || tr("Listening")
    : busy
      ? wording?.working || tr("Working")
      : "";
  $("identity").classList.toggle("listening", voice);
  syncResponse();
}
function status(text) {
  const answer = $("answer");
  const { scrollTop, scrollHeight, clientHeight, textContent } = answer;
  const atBottom = scrollHeight - clientHeight - scrollTop <= 1;
  listeningMessage = text === "Listening…" || text === tr("Listening…");
  answer.textContent =
    wording && text === "Listening…"
      ? wording.listening + "…"
      : wording && text === "Done"
        ? wording.done
        : text;
  syncResponse();
  // Keep the reader's place only while the same reply is growing or finishing.
  answer.scrollTop =
    !atBottom && answer.textContent.startsWith(textContent)
      ? scrollTop
      : answer.scrollHeight;
}
function fail(e) {
  status(
    tr(e.message.replace(/^Error invoking remote method '[^']+': Error: /, "")),
  );
}
input.oninput = () => {
  refresh();
  if (!prefs?.wayland && input.value.length === 1 && $("settings").hidden)
    sky.send("warm");
};
$("dismiss").onclick = () => status("");
function release() {
  version++;
  releaseDisplay();
}
function releaseDisplay() {
  displayVersion++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
function reset() {
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = busy = false;
  refresh();
}
async function startVoice(automatic, standby = false, keepWake = false) {
  const v = version;
  const session = await sky.invoke("voice", automatic, standby, keepWake);
  if (v !== version || !session) return;
  voice = true;
  refresh();
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  stream.getAudioTracks()[0].onended = () => {
    if (stream === mic) sky.send("stop");
  };
  context = new AudioContext({ sampleRate: session.rate || 24000 });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.port.onmessage = (e) => {
    if (voice && v === version) sky.send("audio", e.data);
  };
  const silent = context.createGain();
  silent.gain.value = 0;
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(silent)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden) return;
  if (input.value.trim()) {
    sky.send("command", input.value);
    input.value = "";
    refresh();
  } else if (prefs?.wayland) return;
  else if (voice) sky.send("stop");
  else await beginVoice();
};
function formatVoiceError(e) {
  const raw = String(e?.message || e || "")
    .replace(/^Error invoking remote method '[^']+': Error: /, "")
    .trim();
  const name = String(e?.name || "");
  if (name === "NotFoundError" || /Requested device not found|device not found/i.test(raw))
    return "未检测到麦克风设备，请检查麦克风连接或系统录音设置";
  if (name === "NotAllowedError" || /Permission denied|NotAllowed/i.test(raw))
    return "麦克风或录屏权限被拒，请检查 Windows 隐私→麦克风权限";
  if (name === "NotReadableError" || /Could not start audio source/i.test(raw))
    return "麦克风被其他软件占用或无法读取";
  if (/whisper|Start whisper-server/i.test(raw))
    return "后台语音服务未就绪，请稍等 3 秒重试或查看 data\\helper.log";
  return raw ? "启动聆听失败：" + raw : "启动聆听失败";
}
async function beginVoice(automatic = false, standby = false, keepWake = false) {
  const requested = version;
  try {
    if (!prefs?.onboarded) {
      if (prefs?.portable) sky.send("openWizard");
      else await openSettings();
      return;
    }
    await startVoice(automatic, standby, keepWake);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    const friendly = formatVoiceError(e);
    sky.send("stop", friendly);
    setTimeout(() => status(friendly), 60);
  }
}
function playWakeChime() {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    for (const [freq, start, dur] of [[880, 0, 0.09], [1320, 0.08, 0.14]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    }
    setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch {}
}
function playConfirmChime() {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
    setTimeout(() => ctx.close().catch(() => {}), 260);
  } catch {}
}
window.__toggleVoice = (standby = false, keepWake = false) => {
  if (voice) sky.send("stop");
  else beginVoice(false, standby, keepWake);
};
$("stop").onclick = () => sky.send("stop");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (!$("settings").hidden) $("back").click();
    else sky.send("hide");
  }
};
function capture() {
  if (opening) return opening;
  const v = displayVersion;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
const frameCanvas = document.createElement("canvas");
async function media(kind, arg, fresh = false) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  await capture();
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  const c = kind === "crop" ? document.createElement("canvas") : frameCanvas;
  const r = kind === "crop" ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = kind === "crop" ? 1 : Math.min(1, 1440 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext("2d");
  ctx.drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  // Subtle 0..1000 ruler overlay on AI frames (never on clipboard crop)
  if (kind !== "crop") {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255, 65, 65, 0.28)";
    ctx.font = "bold 15px sans-serif";
    ctx.textBaseline = "top";
    for (let v = 100; v <= 900; v += 100) {
      const gx = Math.round((c.width * v) / 1000);
      const gy = Math.round((c.height * v) / 1000);
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, c.height);
      ctx.moveTo(0, gy);
      ctx.lineTo(c.width, gy);
      ctx.stroke();
      ctx.fillStyle = "rgba(0, 0, 0, 0.68)";
      ctx.fillRect(gx + 2, 2, 34, 18);
      ctx.fillRect(2, gy + 2, 34, 18);
      ctx.fillStyle = "#ffe84a";
      ctx.fillText(String(v), gx + 5, 3);
      ctx.fillText(String(v), 5, gy + 3);
    }
    ctx.restore();
  }
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.78);
}
sky.on("ui", async (name, data) => {
  if (name === "updateProgress") {
    $("checkUpdates").disabled = !!data;
    $("updateStatus").textContent = data || tr("Updates from GitHub");
    return;
  }
  switch (name) {
    case "setup":
      if (prefs?.portable) {
        sky.send("openWizard");
        break;
      }
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if (prefs?.portable) {
        sky.send("openWizard");
        break;
      }
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      input.focus();
      break;
    case "status":
      status(data);
      break;
    case "busy":
      busy = data;
      refresh();
      break;
    case "reset":
      reset();
      break;
    case "chime":
      playWakeChime();
      break;
    case "chimeDone":
      playConfirmChime();
      break;
    case "toggleVoice":
      if (voice) sky.send("stop");
      else await beginVoice();
      break;
    case "release":
      release();
      break;
    case "cancel":
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(data.kind, data.arg, data.fresh),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
input.focus();
