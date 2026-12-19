const wrap = document.getElementById("wrap");
const stage = document.getElementById("stage");
const video = document.getElementById("petVideo");
const img = document.getElementById("petImg");
const bubble = document.getElementById("bubble");
const bubbleText = document.getElementById("bubbleText");
const badgeLabel = document.getElementById("badgeLabel");
const kbBtn = document.getElementById("kbBtn");
const inputWrap = document.getElementById("inputWrap");
const petInput = document.getElementById("petInput");

const DEFAULT_BASE = "../pet-skins/dafeiyu/";
const DEFAULT_SKIN = {
  id: "builtin:dafeiyu",
  name: "大肥鱼",
  states: {
    idle: DEFAULT_BASE + "sleep.webm",
    standby: DEFAULT_BASE + "idle.webm",
    wake: DEFAULT_BASE + "wake.webm",
    listening: DEFAULT_BASE + "listen.webm",
    thinking: DEFAULT_BASE + "think.webm",
    working: DEFAULT_BASE + "work.webm",
    done: DEFAULT_BASE + "done.webm",
    drag: DEFAULT_BASE + "drag.webm",
    balance_rich: DEFAULT_BASE + "balance_rich.webm",
    balance_ok: DEFAULT_BASE + "balance_ok.webm",
    balance_low: DEFAULT_BASE + "balance_low.webm",
  },
  idleFun: [
    DEFAULT_BASE + "idle_bubble.webm",
    DEFAULT_BASE + "idle_cube.webm",
    DEFAULT_BASE + "idle_stretch.webm",
    DEFAULT_BASE + "idle_yawn.webm",
    DEFAULT_BASE + "idle_hum.webm",
  ],
};

let activeSkin = DEFAULT_SKIN;
let wakeWordLabel = "大肥鱼";

function labelForState(st) {
  if (st === "standby") return "待机·喊" + wakeWordLabel;
  if (st === "listening") return "我在听…";
  if (st === "thinking") return "处理中…";
  return "临时闭麦";
}

let currentState = "idle";
let currentMedia = "";
let bubbleTimer = null;
let revertTimer = null;
let dragging = false;

function isVideoUrl(src) {
  return /\.(webm|mp4)(\?.*)?$/i.test(src || "");
}

function playUrl(src, temporaryMs = 0) {
  if (!src) return;
  if (currentMedia !== src) {
    currentMedia = src;
    if (isVideoUrl(src)) {
      img.hidden = true;
      video.hidden = false;
      video.src = src;
      video.play().catch(() => {});
    } else {
      video.pause();
      video.hidden = true;
      img.hidden = false;
      img.src = src;
    }
  }
  clearTimeout(revertTimer);
  if (temporaryMs > 0) {
    revertTimer = setTimeout(() => {
      if (!dragging) playAnim(currentState);
    }, temporaryMs);
  }
}

function resolveStateUrl(name) {
  const s = activeSkin?.states || DEFAULT_SKIN.states;
  return (
    s[name] ||
    (name === "standby" ? s.idle : null) ||
    s.standby ||
    s.idle ||
    Object.values(s)[0] ||
    DEFAULT_SKIN.states.idle
  );
}

function playAnim(name, temporaryMs = 0) {
  playUrl(resolveStateUrl(name), temporaryMs);
}

function applySkin(skin) {
  if (!skin || !skin.states) return;
  activeSkin = skin;
  currentMedia = "";
  if (!dragging) playAnim(currentState);
}

// Play a random cute idle animation every ~35s when standby/idle
setInterval(() => {
  if (dragging) return;
  if (currentState !== "standby" && currentState !== "idle") return;
  const fun = activeSkin?.idleFun || [];
  if (!fun.length) return;
  const pick = fun[Math.floor(Math.random() * fun.length)];
  playUrl(pick, 4500);
}, 35000);

function showBubble(text, durationMs = 3600) {
  clearTimeout(bubbleTimer);
  const clean = (text || "").trim();
  if (!clean) {
    bubble.classList.add("hidden");
    return;
  }
  bubbleText.textContent = clean.length > 96 ? clean.slice(0, 96) + "…" : clean;
  bubble.classList.remove("hidden");
  if (durationMs > 0) {
    bubbleTimer = setTimeout(() => {
      bubble.classList.add("hidden");
    }, durationMs);
  }
}

function setState(state) {
  currentState = state || "idle";
  wrap.dataset.state = currentState;
  badgeLabel.textContent = labelForState(currentState);
  if (!dragging) playAnim(currentState);
}

function setInputOpen(open) {
  if (open) {
    inputWrap.classList.remove("hidden");
    setTimeout(() => {
      petInput.focus();
      petInput.select();
    }, 30);
  } else {
    inputWrap.classList.add("hidden");
    petInput.blur();
  }
}

kbBtn.addEventListener("mousedown", (e) => {
  e.stopPropagation();
});
kbBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  window.sky.send("petAction", "toggleInput");
});

inputWrap.addEventListener("mousedown", (e) => {
  e.stopPropagation();
});

inputWrap.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = petInput.value.trim();
  petInput.value = "";
  setInputOpen(false);
  if (text) window.sky.send("petSubmit", text);
  else window.sky.send("petInputClose");
});

petInput.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    petInput.value = "";
    setInputOpen(false);
    window.sky.send("petInputClose");
  }
});

// Load saved skin manifest on boot
window.sky
  .invoke("petSkin")
  .then((skin) => {
    if (skin && typeof skin === "object") applySkin(skin);
    else playAnim(currentState);
  })
  .catch(() => playAnim(currentState));

window.sky.on("pet", (payload) => {
  if (!payload || typeof payload !== "object") return;
  if (payload.type === "skin" && payload.skin) {
    applySkin(payload.skin);
    if (payload.toast) showBubble(payload.toast, 2600);
    return;
  }
  if (payload.type === "input") {
    setInputOpen(!!payload.open);
    return;
  }
  if (payload.type === "size" && Number.isFinite(payload.size)) {
    document.documentElement.style.setProperty("--pet-size", payload.size + "px");
    return;
  }
  if (payload.type === "wakeWord" && payload.word) {
    wakeWordLabel = payload.word;
    badgeLabel.textContent = labelForState(currentState);
    return;
  }
  if (payload.type === "balance") {
    if (!dragging && payload.anim) playAnim(payload.anim, 4500);
    showBubble((payload.text || "").replace(/ · /g, "\n"), 6500);
    return;
  }
  if (payload.type === "state") {
    const prev = currentState;
    setState(payload.state);
    if (payload.state === "listening" && prev === "standby") {
      playAnim("wake", 1400);
    }
  } else if (payload.type === "status") {
    const msg = (payload.text || "").trim();
    if (!msg) return;
    if (/^🗣️/.test(msg)) {
      window.__lastHeard = msg;
      if (!dragging) playAnim("thinking");
      showBubble(msg, 0);
    } else if (/Transcribing|正在识别|正在听写/i.test(msg)) {
      window.__lastHeard = "";
      if (!dragging) playAnim("working");
      showBubble(msg, 0);
    } else if (/Done|已关闭|已切换|已最大化|已最小化|完成|已导出/.test(msg)) {
      window.__lastHeard = "";
      if (!dragging) playAnim("done", 1800);
      showBubble(msg, 3000);
    } else if (/Locating|click|open|scroll|type|press|zoom|wait|Thinking|Looking|正在|思考|查看|定位/i.test(msg)) {
      if (!dragging) playAnim("working");
      const text = window.__lastHeard ? `${window.__lastHeard}\n${msg}` : msg;
      showBubble(text, 0);
    } else if (/待机中|已唤醒|Listening|我在听|已临时闭麦/i.test(msg)) {
      window.__lastHeard = "";
      showBubble(msg, /待机中/.test(msg) ? 2200 : 3800);
    } else {
      window.__lastHeard = "";
      showBubble(msg, 5500);
    }
  }
});

// Smooth drag + click / double-click / right-click
let pointerDown = false;
let moved = false;
let startX = 0;
let startY = 0;
let clickTimer = null;

stage.addEventListener("mousedown", (e) => {
  if (e.button === 2) return;
  if (e.target === kbBtn || kbBtn.contains(e.target)) return;
  pointerDown = true;
  moved = false;
  startX = e.screenX;
  startY = e.screenY;
});

window.addEventListener("mousemove", (e) => {
  if (!pointerDown) return;
  const dx = e.screenX - startX;
  const dy = e.screenY - startY;
  if (!moved && Math.hypot(dx, dy) > 4) {
    moved = true;
    dragging = true;
    playAnim("drag");
  }
  if (moved) {
    startX = e.screenX;
    startY = e.screenY;
    window.sky.send("petMove", dx, dy);
  }
});

window.addEventListener("mouseup", (e) => {
  if (!pointerDown) return;
  pointerDown = false;
  if (dragging) {
    dragging = false;
    playAnim(currentState);
    return;
  }
  if (e.button === 0) {
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
      window.sky.send("petAction", "toggleInput");
    } else {
      clickTimer = setTimeout(() => {
        clickTimer = null;
        window.sky.send("petAction", "click");
      }, 230);
    }
  }
});

stage.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  window.sky.send("petAction", "menu");
});
