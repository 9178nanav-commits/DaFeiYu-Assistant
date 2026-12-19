const $ = (id) => document.getElementById(id);

const VISION_META = {
  bailian: {
    label: "阿里云百炼",
    keyUrl: "https://www.aliyun.com/product/bailian?source=5176.29345612&userCode=fajxtuy8",
    keyLabel: "去阿里云百炼开通并获取密钥 ↗",
    placeholder: "粘贴阿里云百炼密钥（sk- 开头）",
    models: [
      { id: "qwen3.8-flash", label: "qwen3.8-flash（推荐 · 快且省钱）" },
      { id: "qwen3-vl-plus", label: "qwen3-vl-plus（高精度看图）" },
      { id: "qwen3.7-plus", label: "qwen3.7-plus（综合均衡）" },
      { id: "qwen3.8-max", label: "qwen3.8-max（旗舰强推理）" },
      { id: "__custom__", label: "手动输入其他模型名…" },
    ],
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultAsr: "bailian",
    defaultAsrName: "百炼 qwen3-asr-flash",
    defaultHabitName: "百炼 qwen3.7-plus",
    showBaseUrl: false,
    showProxy: false,
  },
  deepseek: {
    label: "DeepSeek",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyLabel: "去 DeepSeek 获取密钥 ↗",
    placeholder: "粘贴 DeepSeek 密钥（sk- 开头）",
    models: [
      { id: "deepseek-flash", label: "deepseek-flash（看图操控 · 超便宜，小图标定位略弱）" },
      { id: "__custom__", label: "手动输入其他模型名…" },
    ],
    baseUrl: "https://api.deepseek.com/v1",
    defaultAsr: "deepseek",
    defaultAsrName: "DeepSeek 语音",
    defaultHabitName: "DeepSeek deepseek-flash",
    note: "（看图小图标定位略弱，追求精准推荐阿里云百炼）",
    showBaseUrl: false,
    showProxy: false,
  },
  gemini: {
    label: "Google Gemini",
    keyUrl: "https://aistudio.google.com/apikey",
    keyLabel: "去 Google AI Studio 获取密钥 ↗",
    placeholder: "粘贴 Google Gemini 密钥（AIza 开头）",
    models: [
      { id: "gemini-3-flash-preview", label: "gemini-3-flash-preview（推荐 · 快且准）" },
      { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite（极速）" },
      { id: "__custom__", label: "手动输入其他模型名…" },
    ],
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultAsr: "gemini",
    defaultAsrName: "Gemini 语音",
    defaultHabitName: "gemini-3-flash-preview",
    showBaseUrl: false,
    showProxy: true,
  },
  custom: {
    label: "自定义服务",
    keyUrl: "https://openrouter.ai/keys",
    keyLabel: "参考：OpenRouter 等第三方服务 ↗",
    placeholder: "粘贴该服务的 API Key",
    models: [
      { id: "__custom__", label: "点上方「获取可用模型」或直接手动输入…" },
    ],
    baseUrl: "",
    defaultAsr: "openai_whisper",
    defaultAsrName: "自定义语音服务",
    defaultHabitName: "跟随看屏幕模型",
    showBaseUrl: true,
    showProxy: true,
  },
};

const ASR_META = {
  bailian: {
    label: "百炼 qwen3-asr-flash",
    keyUrl: "https://www.aliyun.com/product/bailian?source=5176.29345612&userCode=fajxtuy8",
    keyLabel: "去阿里云百炼开通并获取密钥 ↗",
    placeholder: "粘贴阿里云百炼密钥（sk- 开头）",
    showBaseUrl: false,
    showProxy: false,
  },
  deepseek: {
    label: "DeepSeek 语音",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyLabel: "去 DeepSeek 获取密钥 ↗",
    placeholder: "粘贴 DeepSeek 密钥（sk- 开头）",
    showBaseUrl: false,
    showProxy: false,
  },
  gemini: {
    label: "Gemini 语音",
    keyUrl: "https://aistudio.google.com/apikey",
    keyLabel: "去 Google AI Studio 获取密钥 ↗",
    placeholder: "粘贴 Google Gemini 密钥",
    showBaseUrl: false,
    showProxy: true,
  },
  openai_whisper: {
    label: "自定义语音服务",
    keyUrl: "",
    keyLabel: "",
    placeholder: "粘贴该语音服务的密钥",
    showBaseUrl: true,
    showProxy: true,
  },
};

const HABIT_PRESET_META = {
  auto: {
    label: "默认自动",
    models: [],
    baseUrl: "",
    showBaseUrl: false,
    showProxy: false,
  },
  bailian: {
    label: "阿里云百炼",
    keyLabel: "百炼密钥（留空则自动共用第 1 页密钥）",
    keyPlaceholder: "留空自动共用第 1 页百炼密钥，或填独立密钥…",
    models: [
      { id: "qwen3.7-plus", label: "qwen3.7-plus（推荐 · 理解大白话稳）" },
      { id: "qwen3.8-max", label: "qwen3.8-max（旗舰强理解）" },
      { id: "qwen3.8-flash", label: "qwen3.8-flash（极速极省）" },
      { id: "__custom__", label: "手动输入其他模型名…" },
    ],
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    showBaseUrl: false,
    showProxy: false,
  },
  deepseek: {
    label: "DeepSeek",
    keyLabel: "DeepSeek 密钥（若第 1 页或语音已填 DeepSeek 密钥可留空共用）",
    keyPlaceholder: "粘贴 DeepSeek 密钥（sk- 开头）…",
    models: [
      { id: "deepseek-flash", label: "deepseek-flash（推荐 · 快速省钱）" },
      { id: "deepseek-v4-pro", label: "deepseek-v4-pro（旗舰纯文本强理解）" },
      { id: "__custom__", label: "手动输入其他 DeepSeek 模型…" },
    ],
    baseUrl: "https://api.deepseek.com/v1",
    showBaseUrl: false,
    showProxy: false,
  },
  deepseek: {
    label: "DeepSeek",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyLabel: "去 DeepSeek 获取密钥 ↗",
    placeholder: "粘贴 DeepSeek 密钥（sk- 开头）",
    models: [
      { id: "deepseek-flash", label: "deepseek-flash（看图操控 · 超便宜，小图标定位略弱）" },
      { id: "__custom__", label: "手动输入其他模型名…" },
    ],
    baseUrl: "https://api.deepseek.com/v1",
    defaultAsr: "deepseek",
    defaultAsrName: "DeepSeek 语音",
    defaultHabitName: "DeepSeek deepseek-flash",
    note: "（看图小图标定位略弱，追求精准推荐阿里云百炼）",
    showBaseUrl: false,
    showProxy: false,
  },
  gemini: {
    label: "Google Gemini",
    keyLabel: "Gemini 密钥（若第 1 页已填 Gemini 密钥可留空共用）",
    keyPlaceholder: "粘贴 Google Gemini 密钥（AIza 开头）…",
    models: [
      { id: "gemini-3-flash-preview", label: "gemini-3-flash-preview（推荐 · 快且准）" },
      { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite（极速）" },
      { id: "__custom__", label: "手动输入其他 Gemini 模型…" },
    ],
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    showBaseUrl: false,
    showProxy: true,
  },
  custom: {
    label: "自定义服务",
    keyLabel: "② 密钥（API Key）",
    keyPlaceholder: "粘贴该服务的密钥…",
    models: [{ id: "__custom__", label: "点上方「获取可用模型」或直接手动输入…" }],
    baseUrl: "",
    showBaseUrl: true,
    showProxy: true,
  },
};

let activeVision = "bailian";
let activeAsr = "bailian";
let userTouchedCustomAsr = false;
const visionKeys = { bailian: "", deepseek: "", gemini: "", custom: "" };
const visionModels = { bailian: "qwen3.8-flash", deepseek: "deepseek-flash", gemini: "gemini-3-flash-preview", custom: "" };
const visionUrls = { custom: "" };
const fetchedVisionModels = { bailian: [], deepseek: [], gemini: [], custom: [] };
const asrKeys = { bailian: "", deepseek: "", gemini: "", openai_whisper: "" };

const MAX_APPS = 20;
let selectedApps = [];
let scannedApps = [];
let chipOrder = [];
const knownAppPaths = {};

let activeHabitPreset = "auto";
let habitsLoaded = false;
let habitModelDirty = false;
const habitKeys = { bailian: "", deepseek: "", gemini: "", custom: "" };
const habitModelsByPreset = {
  bailian: "qwen3.7-plus",
  deepseek: "deepseek-flash",
  gemini: "gemini-3-flash-preview",
  custom: "",
};
const habitBaseUrls = { custom: "" };
const habitProxies = { gemini: "", custom: "" };
const fetchedHabitModels = { bailian: [], deepseek: [], gemini: [], custom: [] };

function setHint(elId, msg, cls = "") {
  const el = $(elId);
  if (!el) return;
  el.textContent = msg;
  el.className = "hint " + cls;
}

function selectTab(name) {
  const valid = ["api", "prefs", "habits"].includes(name) ? name : "api";
  for (const btn of document.querySelectorAll("#tabNav .tab")) {
    btn.classList.toggle("active", btn.dataset.tab === valid);
  }
  for (const pane of document.querySelectorAll(".tab-pane")) {
    pane.hidden = pane.id !== "pane-" + valid;
  }
}
window.__selectWizardTab = selectTab;
for (const btn of document.querySelectorAll("#tabNav .tab")) {
  btn.onclick = () => selectTab(btn.dataset.tab);
}
selectTab(new URLSearchParams(location.search).get("tab") || "api");

// ---------- Helper: Populate model dropdown (curated + dynamically fetched + custom) ----------
function populateModelSelect(sel, customInput, curatedList, fetchedList, savedModel) {
  sel.innerHTML = "";
  const seen = new Set();
  const baseItems = curatedList.filter((m) => m.id !== "__custom__");
  for (const m of baseItems) {
    seen.add(m.id);
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.label;
    sel.appendChild(opt);
  }
  if (Array.isArray(fetchedList) && fetchedList.length) {
    const extras = fetchedList.filter((id) => !seen.has(id));
    if (extras.length) {
      const grp = document.createElement("optgroup");
      grp.label = `已拉取的可用模型（${extras.length} 个）`;
      for (const id of extras) {
        seen.add(id);
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = id;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }
  }
  const customMeta = curatedList.find((m) => m.id === "__custom__") || { id: "__custom__", label: "手动输入其他模型名…" };
  const customOpt = document.createElement("option");
  customOpt.value = "__custom__";
  customOpt.textContent = customMeta.label;
  sel.appendChild(customOpt);

  if (savedModel && seen.has(savedModel)) {
    sel.value = savedModel;
    customInput.hidden = true;
    customInput.value = "";
  } else if (savedModel || seen.size === 0) {
    sel.value = "__custom__";
    customInput.hidden = false;
    customInput.value = savedModel || "";
  } else {
    const firstId = baseItems[0]?.id || fetchedList?.[0] || "__custom__";
    sel.value = firstId;
    customInput.hidden = firstId !== "__custom__";
    customInput.value = "";
  }
}

// ---------- Tab 1: Vision & ASR ----------
function currentVisionModel() {
  const sel = $("visionModelSelect").value;
  if (sel === "__custom__") return $("visionModelCustom").value.trim();
  return sel;
}

function saveDraftVision() {
  visionKeys[activeVision] = $("visionApiKey").value.trim();
  visionModels[activeVision] = currentVisionModel();
  if (activeVision === "custom") {
    visionUrls.custom = $("visionBaseUrl").value.trim();
  }
}

function saveDraftAsr() {
  asrKeys[activeAsr] = $("asrApiKey").value.trim();
}

function effectiveProxyValue() {
  const vMeta = VISION_META[activeVision];
  if (vMeta.showProxy) return $("proxy").value.trim();
  const customAsr = $("customAsrToggle").checked;
  const aMeta = ASR_META[activeAsr] || ASR_META.bailian;
  if (customAsr && aMeta.showProxy) return $("asrProxy").value.trim();
  return "";
}

function updateReadyBar() {
  const vMeta = VISION_META[activeVision];
  const vModel = currentVisionModel() || vMeta.models[0]?.id || "未选模型";
  $("visionModelBadge").textContent = vModel === "__custom__" ? "未填模型" : vModel;

  const customAsr = $("customAsrToggle").checked;
  const asrName = customAsr ? (ASR_META[activeAsr]?.label || activeAsr) : vMeta.defaultAsrName;

  let habitName = vMeta.defaultHabitName;
  if (activeHabitPreset !== "auto") {
    const hMeta = HABIT_PRESET_META[activeHabitPreset];
    const hm = currentHabitModel() || hMeta?.models?.[0]?.id || "";
    habitName = hm && hm !== "__custom__" ? `${hMeta.label} ${hm}` : hMeta.label;
  }

  const THINKING_HINTS = {
    bailian: "当前百炼思考上限：极速 800 / 均衡 1500 / 深度 4000 tokens（上限非保底，简单任务不拖慢）",
    gemini: "当前 Gemini 档位：极速 minimal / 均衡 low / 深度 medium",
    deepseek: "DeepSeek 多轮工具调用受接口协议限制默认关闭思考，此项不生效",
    custom: "自定义服务为避免第三方中转报参数错，默认不强传思考参数",
  };
  const tHint = $("thinkingLevelHint");
  if (tHint) tHint.textContent = THINKING_HINTS[activeVision] || THINKING_HINTS.custom;
  const tSel = $("thinkingLevel");
  if (tSel) tSel.disabled = activeVision === "deepseek" || activeVision === "custom";

  const bar = $("autoReadyBar");
  if (activeVision === "custom" && !currentVisionModel()) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $("autoReadyText").textContent =
    `✅ 当前配置：看屏幕 ${vModel === "__custom__" ? "待填" : vModel}${vMeta.note || ""} · 语音识别 ${asrName} · 记习惯 ${habitName}`;
}

function syncAsrUi() {
  const customAsr = $("customAsrToggle").checked;
  $("independentAsrBox").hidden = !customAsr;
  const aMeta = ASR_META[activeAsr] || ASR_META.bailian;
  $("getAsrKeyLink").hidden = !customAsr || !aMeta.keyUrl;
  if (aMeta.keyUrl) $("getAsrKeyLink").textContent = aMeta.keyLabel;
  $("asrApiKey").placeholder = aMeta.placeholder;
  $("asrBaseUrlBox").hidden = !customAsr || !aMeta.showBaseUrl;
  const vMeta = VISION_META[activeVision];
  $("asrProxyBox").hidden = !customAsr || !aMeta.showProxy || vMeta.showProxy;
  updateReadyBar();
}

function applyVisionPreset(preset, { skipSaveDraft = false, userClick = false } = {}) {
  if (!skipSaveDraft) saveDraftVision();
  activeVision = VISION_META[preset] ? preset : "bailian";
  const meta = VISION_META[activeVision];

  for (const btn of document.querySelectorAll("#visionPresets .preset")) {
    btn.classList.toggle("active", btn.dataset.preset === activeVision);
  }
  $("getVisionKeyLink").textContent = meta.keyLabel;
  $("visionKeyLabel").textContent = activeVision === "custom" ? "② 密钥（API Key）" : "密钥（API Key）";
  $("visionApiKey").placeholder = meta.placeholder;
  $("visionApiKey").value = visionKeys[activeVision] || "";
  $("visionApiKey").type = "password";

  $("visionBaseUrlBox").hidden = !meta.showBaseUrl;
  $("visionBaseUrl").value = activeVision === "custom" ? visionUrls.custom || "" : meta.baseUrl;
  $("visionProxyBox").hidden = !meta.showProxy;

  populateModelSelect(
    $("visionModelSelect"),
    $("visionModelCustom"),
    meta.models,
    fetchedVisionModels[activeVision],
    visionModels[activeVision] || "",
  );

  if (userClick) {
    if (activeVision === "custom") {
      $("visionAdvancedDetails").open = true;
      if (!userTouchedCustomAsr) $("customAsrToggle").checked = true;
    } else if (!userTouchedCustomAsr) {
      $("customAsrToggle").checked = false;
    }
  }

  setHint("visionTestResult", "");
  setHint("visionModelFetchHint", "");
  syncAsrUi();
  updateHabitModelBadge();
}

function applyAsrMode(mode, { skipSaveDraft = false } = {}) {
  if (!skipSaveDraft) saveDraftAsr();
  activeAsr = ASR_META[mode] ? mode : "bailian";
  $("asrModeSelect").value = activeAsr;
  $("asrApiKey").value = asrKeys[activeAsr] || "";
  $("asrApiKey").type = "password";
  syncAsrUi();
}

function gatherVisionDraft() {
  saveDraftVision();
  saveDraftAsr();
  const vMeta = VISION_META[activeVision];
  return {
    preset: activeVision,
    apiKey: visionKeys[activeVision],
    model: currentVisionModel() || (vMeta.models[0].id === "__custom__" ? "" : vMeta.models[0].id),
    baseUrl: activeVision === "custom" ? $("visionBaseUrl").value.trim() : vMeta.baseUrl,
    proxy: effectiveProxyValue(),
    keysByPreset: { ...visionKeys },
    asrKeysByMode: { ...asrKeys },
  };
}

function gatherPayload() {
  saveDraftVision();
  saveDraftAsr();
  const vMeta = VISION_META[activeVision];
  const share = !$("customAsrToggle").checked;
  const effectiveAsrMode = share ? vMeta.defaultAsr : activeAsr;
  const effectiveAsrKey = share ? visionKeys[activeVision] : asrKeys[activeAsr];
  const effectiveBaseUrl =
    activeVision === "custom" ? $("visionBaseUrl").value.trim() : vMeta.baseUrl;
  const effectiveAsrBaseUrl =
    effectiveAsrMode === "openai_whisper"
      ? (share ? effectiveBaseUrl : $("asrBaseUrl").value.trim() || effectiveBaseUrl)
      : "";
  const words = $("wakeWords")
    .value.split(/[,，、;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    preset: activeVision,
    apiKey: visionKeys[activeVision],
    model: currentVisionModel() || (vMeta.models[0].id === "__custom__" ? "" : vMeta.models[0].id),
    baseUrl: effectiveBaseUrl,
    proxy: effectiveProxyValue(),
    thinkingLevel: $("thinkingLevel")?.value || "medium",
    shareVisionKey: share,
    asrMode: effectiveAsrMode,
    asrOverride: share ? "" : activeAsr,
    asrApiKey: effectiveAsrKey,
    asrBaseUrl: effectiveAsrBaseUrl,
    keysByPreset: { ...visionKeys },
    modelsByPreset: { ...visionModels },
    asrKeysByMode: { ...asrKeys },
    myApps: selectedApps.slice(0, MAX_APPS),
    appPaths: Object.fromEntries(
      selectedApps.filter((n) => knownAppPaths[n]).map((n) => [n, knownAppPaths[n]]),
    ),
    wakeWords: words.length ? words : ["大肥鱼", "你好大肥鱼"],
    autoStandby: $("autoStandby").checked,
    autoStart: $("autoStart").checked,
    ...(habitsLoaded && habitModelDirty ? { habitModelConfig: gatherHabitModelConfig() } : {}),
  };
}

for (const btn of document.querySelectorAll("#visionPresets .preset")) {
  btn.onclick = () => applyVisionPreset(btn.dataset.preset, { userClick: true });
}

$("visionModelSelect").onchange = () => {
  $("visionModelCustom").hidden = $("visionModelSelect").value !== "__custom__";
  if (!$("visionModelCustom").hidden) $("visionModelCustom").focus();
  updateReadyBar();
};
$("visionModelCustom").oninput = updateReadyBar;
$("customAsrToggle").onchange = () => {
  userTouchedCustomAsr = true;
  syncAsrUi();
};
$("proxy").oninput = () => { $("asrProxy").value = $("proxy").value; };
$("asrProxy").oninput = () => { $("proxy").value = $("asrProxy").value; };
$("asrModeSelect").onchange = () => applyAsrMode($("asrModeSelect").value);

$("toggleVisionEye").onclick = () => {
  const el = $("visionApiKey");
  el.type = el.type === "password" ? "text" : "password";
};
$("toggleAsrEye").onclick = () => {
  const el = $("asrApiKey");
  el.type = el.type === "password" ? "text" : "password";
};
$("getVisionKeyLink").onclick = (e) => {
  e.preventDefault();
  window.sky.invoke("wizardOpenUrl", VISION_META[activeVision].keyUrl);
};
$("getAsrKeyLink").onclick = (e) => {
  e.preventDefault();
  const url = ASR_META[activeAsr]?.keyUrl;
  if (url) window.sky.invoke("wizardOpenUrl", url);
};

// Dynamic fetch all models for Tab 1
$("fetchVisionModelsBtn").onclick = async () => {
  const targetPreset = activeVision;
  const draft = gatherVisionDraft();
  if (!draft.apiKey) {
    setHint("visionModelFetchHint", "❌ 请先在上方粘贴密钥（API Key）", "err");
    return;
  }
  if (targetPreset === "custom" && !draft.baseUrl) {
    setHint("visionModelFetchHint", "❌ 请先在上方填写服务地址", "err");
    return;
  }
  $("fetchVisionModelsBtn").disabled = true;
  setHint("visionModelFetchHint", "⏳ 正在拉取该账号可用的全部模型…");
  try {
    const res = await window.sky.invoke("wizardListModels", {
      preset: targetPreset,
      apiKey: draft.apiKey,
      baseUrl: draft.baseUrl,
      proxy: draft.proxy,
    });
    if (res?.ok && Array.isArray(res.models)) {
      fetchedVisionModels[targetPreset] = res.models;
      if (activeVision === targetPreset) {
        const keep = currentVisionModel() || res.models[0] || "";
        populateModelSelect(
          $("visionModelSelect"),
          $("visionModelCustom"),
          VISION_META[targetPreset].models,
          res.models,
          keep,
        );
        updateReadyBar();
        setHint("visionModelFetchHint", `✅ 已拉取 ${res.models.length} 个可用模型，请在下拉框直接选择`, "ok");
      }
    } else if (activeVision === targetPreset) {
      setHint("visionModelFetchHint", "❌ " + (res?.error || "拉取失败"), "err");
    }
  } catch (e) {
    if (activeVision === targetPreset) setHint("visionModelFetchHint", "❌ 拉取失败：" + e.message, "err");
  } finally {
    $("fetchVisionModelsBtn").disabled = false;
  }
};

// One-click test: checks BOTH Vision and ASR together
$("testAllBtn").onclick = async () => {
  const payload = gatherPayload();
  if (!payload.apiKey) {
    setHint("visionTestResult", "❌ 请先粘贴密钥（API Key）", "err");
    return;
  }
  if (payload.preset === "custom" && (!payload.baseUrl || !payload.model)) {
    $("visionAdvancedDetails").open = true;
    setHint("visionTestResult", "❌ 自定义服务请先填好服务地址和模型名（可点「获取全部模型」）", "err");
    return;
  }
  $("testAllBtn").disabled = true;
  setHint("visionTestResult", "⏳ 正在一键测试看屏幕与语音识别连接…");
  try {
    const vRes = await window.sky.invoke("wizardTest", { ...payload, testType: "vision" });
    if (!vRes?.ok) {
      setHint("visionTestResult", "❌ 看屏幕连接失败：" + (vRes?.error || "请检查密钥或网络"), "err");
      return;
    }
    if (!payload.asrApiKey) {
      setHint("visionTestResult", "✅ 看屏幕连通正常！（未填写单独语音密钥，暂未测语音）", "ok");
      return;
    }
    const aRes = await window.sky.invoke("wizardTest", { ...payload, testType: "asr" });
    if (aRes?.ok) {
      setHint("visionTestResult", `✅ 全部连通正常！${vRes.message || ""} · ${aRes.message || ""}`, "ok");
    } else {
      setHint(
        "visionTestResult",
        `⚠️ 看屏幕已通，但语音识别失败：${aRes?.error || "请展开高级设置检查语音密钥"}`,
        "err",
      );
    }
  } catch (e) {
    setHint("visionTestResult", "❌ 测试失败：" + e.message, "err");
  } finally {
    $("testAllBtn").disabled = false;
  }
};

// ---------- Tab 2: My Apps ----------
function renderAppChips() {
  const box = $("appChips");
  const prevScroll = box.scrollTop;
  box.innerHTML = "";
  const seen = new Set(chipOrder);
  for (const name of selectedApps) {
    if (!seen.has(name)) {
      seen.add(name);
      chipOrder.push(name);
    }
  }
  for (const item of scannedApps) {
    if (!seen.has(item.name)) {
      seen.add(item.name);
      chipOrder.push(item.name);
    }
  }
  if (!chipOrder.length) {
    const empty = document.createElement("span");
    empty.style.fontSize = "12px";
    empty.style.color = "#94a3b8";
    empty.textContent = "点击右上角「扫描本机软件」自动识别你电脑上的软件，或在下方手动添加";
    box.appendChild(empty);
  } else {
    for (const name of chipOrder) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSel = selectedApps.includes(name);
      btn.className = "chip" + (isSel ? " selected" : "");
      btn.textContent = (isSel ? "✓ " : "") + name;
      btn.onclick = () => {
        if (selectedApps.includes(name)) {
          selectedApps = selectedApps.filter((n) => n !== name);
          setHint("appsHint", "");
        } else {
          if (selectedApps.length >= MAX_APPS) {
            setHint("appsHint", `最多选 ${MAX_APPS} 个常用软件，避免词表过大影响听写速度`, "err");
            return;
          }
          selectedApps.push(name);
          setHint("appsHint", "");
        }
        renderAppChips();
      };
      box.appendChild(btn);
    }
  }
  box.scrollTop = prevScroll;
  $("appCount").textContent = `已选 ${selectedApps.length} / ${MAX_APPS}`;
}

async function runScanApps() {
  $("scanAppsBtn").disabled = true;
  setHint("appsHint", "⏳ 正在扫描桌面与开始菜单中的软件…");
  try {
    const res = await window.sky.invoke("wizardScanApps");
    const list = Array.isArray(res?.apps) ? res.apps : [];
    scannedApps = list;
    for (const item of list) {
      if (item?.name && item?.path) knownAppPaths[item.name] = item.path;
    }
    renderAppChips();
    setHint(
      "appsHint",
      list.length ? `✅ 已扫出本机 ${list.length} 个软件，点击标签即可勾选/取消` : "未扫到桌面或开始菜单软件，可直接手动输入",
      list.length ? "ok" : "",
    );
  } catch (e) {
    setHint("appsHint", "❌ 扫描失败：" + e.message, "err");
  } finally {
    $("scanAppsBtn").disabled = false;
  }
}

$("scanAppsBtn").onclick = () => runScanApps();

function addCustomApp() {
  const raw = $("customAppInput").value.trim();
  if (!raw) return;
  const parts = raw.split(/[,，、;；\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const name of parts) {
    if (selectedApps.includes(name)) continue;
    if (selectedApps.length >= MAX_APPS) {
      setHint("appsHint", `最多选 ${MAX_APPS} 个常用软件，避免词表过大影响听写速度`, "err");
      break;
    }
    selectedApps.push(name);
  }
  $("customAppInput").value = "";
  renderAppChips();
}
$("addAppBtn").onclick = addCustomApp;
$("customAppInput").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addCustomApp();
  }
};

// ---------- Tab 3: Habits ----------
function currentHabitModel() {
  if (activeHabitPreset === "auto") return "";
  const sel = $("habitModelSelect").value;
  if (sel === "__custom__") return $("habitModelCustom").value.trim();
  return sel;
}

function saveDraftHabitModel() {
  if (activeHabitPreset === "auto") return;
  habitKeys[activeHabitPreset] = $("habitApiKey").value.trim();
  habitModelsByPreset[activeHabitPreset] = currentHabitModel();
  if (activeHabitPreset === "custom") {
    habitBaseUrls.custom = $("habitBaseUrl").value.trim();
  }
  if (activeHabitPreset === "gemini" || activeHabitPreset === "custom") {
    habitProxies[activeHabitPreset] = $("habitProxy").value.trim();
  }
}

function updateHabitModelBadge() {
  const badge = $("habitModelSummary");
  if (!badge) return;
  if (activeHabitPreset === "auto") {
    const map = {
      bailian: "自动 · qwen3.7-plus",
      deepseek: "自动 · deepseek-flash",
      gemini: "自动 · gemini-3-flash",
      custom: "自动 · 跟随第 1 页",
    };
    badge.textContent = map[activeVision] || "默认自动";
  } else {
    const meta = HABIT_PRESET_META[activeHabitPreset] || HABIT_PRESET_META.auto;
    const m = currentHabitModel() || meta.models[0]?.id || "";
    badge.textContent = `${meta.label} · ${m === "__custom__" ? "待填模型" : m}`;
  }
  updateReadyBar();
}

function applyHabitPreset(preset, { skipSaveDraft = false } = {}) {
  if (!skipSaveDraft) saveDraftHabitModel();
  activeHabitPreset = HABIT_PRESET_META[preset] ? preset : "auto";
  $("habitPresetSelect").value = activeHabitPreset;
  const meta = HABIT_PRESET_META[activeHabitPreset];
  const isAuto = activeHabitPreset === "auto";
  $("habitCustomFields").hidden = isAuto;

  if (!isAuto) {
    $("habitBaseUrlBox").hidden = !meta.showBaseUrl;
    if (meta.showBaseUrl) $("habitBaseUrl").value = habitBaseUrls.custom || "";

    $("habitApiKeyLabel").textContent = meta.keyLabel || "密钥（API Key）";
    $("habitApiKey").placeholder = meta.keyPlaceholder || "粘贴密钥…";
    $("habitApiKey").value = habitKeys[activeHabitPreset] || "";
    $("habitApiKey").type = "password";

    $("habitProxyBox").hidden = !meta.showProxy;
    if (meta.showProxy) $("habitProxy").value = habitProxies[activeHabitPreset] || "";

    populateModelSelect(
      $("habitModelSelect"),
      $("habitModelCustom"),
      meta.models,
      fetchedHabitModels[activeHabitPreset],
      habitModelsByPreset[activeHabitPreset] || "",
    );
  }
  setHint("habitModelHint", "");
  updateHabitModelBadge();
}

function renderHabits(habits = []) {
  const box = $("habitList");
  box.innerHTML = "";
  $("habitCount").textContent = `已记 ${habits.length} / 10`;
  if (!habits.length) {
    const empty = document.createElement("span");
    empty.style.fontSize = "12px";
    empty.style.color = "#94a3b8";
    empty.textContent = "暂无记录。在上方写一句大白话（如「听歌就是打开QQ音乐然后放歌」）点【记住】即可";
    box.appendChild(empty);
    return;
  }
  for (const h of habits) {
    const row = document.createElement("div");
    row.className = "habit-row";
    const main = document.createElement("div");
    main.className = "habit-main";
    const tag = document.createElement("span");
    tag.className = "habit-tag" + (h.kind === "rule" ? " rule" : "");
    tag.textContent = h.kind === "shortcut" ? "快捷" : h.app ? `偏好·${h.app}` : "偏好";
    const src = document.createElement("span");
    src.className = "habit-src";
    src.textContent = h.source === "auto" ? "自动" : "手动";
    const txt = document.createElement("span");
    txt.textContent = h.kind === "shortcut" ? `「${h.trigger}」 → ${h.actionText}` : h.note;
    main.append(tag, src, txt);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "habit-del";
    del.title = "删除这条习惯";
    del.textContent = "×";
    del.onclick = async () => {
      const res = await window.sky.invoke("habitRemove", h.id);
      renderHabits(res?.habits || []);
    };
    row.append(main, del);
    box.appendChild(row);
  }
}

function gatherHabitModelConfig() {
  saveDraftHabitModel();
  if (activeHabitPreset === "auto") {
    return {
      habitPreset: "auto",
      habitModel: "",
      habitBaseUrl: "",
      habitApiKey: "",
      habitProxy: "",
      habitKeysByPreset: { ...habitKeys },
    };
  }
  const meta = HABIT_PRESET_META[activeHabitPreset];
  return {
    habitPreset: activeHabitPreset,
    habitModel: currentHabitModel(),
    habitBaseUrl: meta.showBaseUrl ? habitBaseUrls.custom || "" : meta.baseUrl || "",
    habitApiKey: habitKeys[activeHabitPreset] || "",
    habitProxy: meta.showProxy ? habitProxies[activeHabitPreset] || "" : "",
    habitKeysByPreset: { ...habitKeys },
  };
}

async function loadHabits() {
  try {
    const res = await window.sky.invoke("habitList");
    renderHabits(res?.habits || []);
    $("autoExtractHabits").checked = res?.autoExtract !== false;
    if (res?.habitKeysByPreset && typeof res.habitKeysByPreset === "object") {
      for (const k of Object.keys(habitKeys)) {
        if (typeof res.habitKeysByPreset[k] === "string") habitKeys[k] = res.habitKeysByPreset[k];
      }
    }
    let preset = res?.habitPreset || "";
    const hm = (res?.habitModel || "").trim();
    const hb = (res?.habitBaseUrl || "").trim();
    if (!preset) {
      if (hb.includes("deepseek.com")) preset = "deepseek";
      else if (hb.includes("generativelanguage.googleapis.com")) preset = "gemini";
      else if (hb) preset = "custom";
      else if (hm) preset = "bailian";
      else preset = "auto";
    }
    if (preset !== "auto") {
      if (hm) habitModelsByPreset[preset] = hm;
      if (res?.habitApiKey && !habitKeys[preset]) habitKeys[preset] = res.habitApiKey;
      if (hb && preset === "custom") habitBaseUrls.custom = hb;
    }
    if (res?.habitProxy && (preset === "gemini" || preset === "custom")) {
      habitProxies[preset] = res.habitProxy;
      $("habitProxy").value = res.habitProxy;
    }
    if (typeof res?.recentCount === "number") {
      const cur = typeof res?.sinceExtract === "number" ? res.sinceExtract : 0;
      setHint("extractHint", `本轮进度：已记 ${cur} / 5 条有效指令（累计 ${res.recentCount} 条，满 5 条自动总结，满 3 条可点右上角马上总结）`);
    }
    applyHabitPreset(preset, { skipSaveDraft: true });
    habitsLoaded = true;
    habitModelDirty = false;
  } catch {
    applyHabitPreset("auto", { skipSaveDraft: true });
  }
}

$("habitPresetSelect").onchange = () => {
  habitModelDirty = true;
  applyHabitPreset($("habitPresetSelect").value);
};
$("habitModelSelect").onchange = () => {
  habitModelDirty = true;
  $("habitModelCustom").hidden = $("habitModelSelect").value !== "__custom__";
  if (!$("habitModelCustom").hidden) $("habitModelCustom").focus();
  updateHabitModelBadge();
};
$("habitModelCustom").oninput = () => {
  habitModelDirty = true;
  updateHabitModelBadge();
};
$("habitApiKey").oninput = () => { habitModelDirty = true; };
$("habitBaseUrl").oninput = () => { habitModelDirty = true; };
$("habitProxy").oninput = () => { habitModelDirty = true; };

$("toggleHabitEye").onclick = () => {
  const el = $("habitApiKey");
  el.type = el.type === "password" ? "text" : "password";
};

$("fetchHabitModelsBtn").onclick = async () => {
  const targetPreset = activeHabitPreset;
  const cfg = gatherHabitModelConfig();
  const draft = gatherVisionDraft();
  $("fetchHabitModelsBtn").disabled = true;
  setHint("habitModelHint", "⏳ 正在拉取该平台的可用模型列表…");
  try {
    const res = await window.sky.invoke("wizardListModels", {
      preset: targetPreset,
      apiKey: cfg.habitApiKey,
      baseUrl: cfg.habitBaseUrl,
      proxy: cfg.habitProxy,
      visionDraft: draft,
    });
    if (res?.ok && Array.isArray(res.models)) {
      fetchedHabitModels[targetPreset] = res.models;
      if (activeHabitPreset === targetPreset) {
        const keep = currentHabitModel() || res.models[0] || "";
        populateModelSelect(
          $("habitModelSelect"),
          $("habitModelCustom"),
          HABIT_PRESET_META[targetPreset].models,
          res.models,
          keep,
        );
        habitModelDirty = true;
        updateHabitModelBadge();
        setHint("habitModelHint", `✅ 已拉取 ${res.models.length} 个可用模型，直接点选即可`, "ok");
      }
    } else if (activeHabitPreset === targetPreset) {
      setHint("habitModelHint", "❌ " + (res?.error || "拉取失败"), "err");
    }
  } catch (e) {
    if (activeHabitPreset === targetPreset) setHint("habitModelHint", "❌ 拉取失败：" + e.message, "err");
  } finally {
    $("fetchHabitModelsBtn").disabled = false;
  }
};

$("testHabitModelBtn").onclick = async () => {
  const cfg = { ...gatherHabitModelConfig(), visionDraft: gatherVisionDraft() };
  $("testHabitModelBtn").disabled = true;
  setHint("habitModelHint", "⏳ 正在测试总结模型连接…");
  try {
    const res = await window.sky.invoke("habitTest", cfg);
    if (res?.ok) setHint("habitModelHint", "✅ " + (res.message || "连通成功！"), "ok");
    else setHint("habitModelHint", "❌ " + (res?.error || "连接失败"), "err");
  } catch (e) {
    setHint("habitModelHint", "❌ 测试失败：" + e.message, "err");
  } finally {
    $("testHabitModelBtn").disabled = false;
  }
};

async function parseAndAddHabit() {
  const raw = $("customHabitInput").value.trim();
  if (!raw) return;
  $("parseHabitBtn").disabled = true;
  setHint("habitHint", "⏳ 正在理解并记住这条习惯…");
  try {
    const res = await window.sky.invoke("habitParse", {
      text: raw,
      modelConfig: gatherHabitModelConfig(),
      visionDraft: gatherVisionDraft(),
    });
    if (res?.ok) {
      $("customHabitInput").value = "";
      renderHabits(res.habits || []);
      const h = res.habit;
      const desc = h.kind === "shortcut" ? `「${h.trigger}」→ ${h.actionText}` : h.note;
      setHint("habitHint", `✅ 已记住（${res.model || "默认模型"}）：${desc}`, "ok");
    } else {
      setHint("habitHint", "❌ " + (res?.error || "未能理解，请换种清晰说法"), "err");
    }
  } catch (e) {
    setHint("habitHint", "❌ 记住失败：" + e.message, "err");
  } finally {
    $("parseHabitBtn").disabled = false;
  }
}

$("parseHabitBtn").onclick = parseAndAddHabit;
$("customHabitInput").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    parseAndAddHabit();
  }
};

$("autoExtractHabits").onchange = () => {
  window.sky.invoke("habitAutoToggle", $("autoExtractHabits").checked).catch(() => {});
  setHint(
    "extractHint",
    $("autoExtractHabits").checked
      ? "✅ 已开启自动总结（满 5 条有效指令后后台提炼，直接用第 1 页密钥）"
      : "已关闭自动总结（仍可在上方随时手动写习惯点【记住】）",
  );
};

$("extractHabitsBtn").onclick = async () => {
  $("extractHabitsBtn").disabled = true;
  setHint("extractHint", "⏳ 正在翻看近期指令总结重复习惯…");
  try {
    const res = await window.sky.invoke("habitExtract", {
      ...gatherHabitModelConfig(),
      visionDraft: gatherVisionDraft(),
    });
    if (res?.ok) {
      if (res.habits) renderHabits(res.habits);
      const cnt = (res.added || []).length;
      setHint(
        "extractHint",
        cnt ? `✅ 新总结出 ${cnt} 条常用习惯（${res.model || "默认模型"}）！` : res.message || "近期暂无明显重复习惯可总结",
        cnt ? "ok" : "",
      );
    } else {
      setHint("extractHint", "❌ " + (res?.error || "总结失败"), "err");
    }
  } catch (e) {
    setHint("extractHint", "❌ 总结失败：" + e.message, "err");
  } finally {
    $("extractHabitsBtn").disabled = false;
  }
};

// ---------- Unified Save & Close ----------
$("saveBtn").onclick = async () => {
  const payload = gatherPayload();
  if (!payload.apiKey) {
    selectTab("api");
    $("visionApiKey").focus();
    setHint("saveResult", "❌ 请先粘贴第 1 页的密钥（API Key）", "err");
    return;
  }
  if (payload.preset === "custom" && (!payload.baseUrl || !payload.model)) {
    selectTab("api");
    $("visionAdvancedDetails").open = true;
    setHint("saveResult", "❌ 自定义服务请填齐服务地址和模型名", "err");
    return;
  }
  if (!payload.shareVisionKey && !payload.asrApiKey) {
    selectTab("api");
    $("visionAdvancedDetails").open = true;
    $("asrApiKey").focus();
    setHint("saveResult", "❌ 请填写语音识别密钥，或取消勾选「单独使用另一个平台」", "err");
    return;
  }
  if (!payload.shareVisionKey && payload.asrMode === "openai_whisper" && !payload.asrBaseUrl) {
    selectTab("api");
    $("visionAdvancedDetails").open = true;
    $("asrBaseUrl").focus();
    setHint("saveResult", "❌ 自定义语音服务请填写语音服务地址", "err");
    return;
  }
  const hmc = payload.habitModelConfig;
  if (hmc && hmc.habitPreset === "custom" && (!hmc.habitModel || !hmc.habitBaseUrl || !hmc.habitApiKey)) {
    selectTab("habits");
    $("habitModelBox").open = true;
    setHint("saveResult", "❌ 习惯页的自定义服务需填齐服务地址、密钥和模型名", "err");
    return;
  }
  $("saveBtn").disabled = true;
  setHint("saveResult", "⏳ 正在保存并生效…");
  try {
    await window.sky.invoke("wizardSave", payload);
    habitModelDirty = false;
    setHint("saveResult", "✅ 已保存并生效", "ok");
    $("saveBtn").disabled = false;
  } catch (e) {
    setHint("saveResult", "❌ 保存失败：" + e.message, "err");
    $("saveBtn").disabled = false;
  }
};

$("cancelBtn").onclick = () => {
  window.sky.send("wizardClose");
};
if ($("copyQqGroupBtn")) {
  $("copyQqGroupBtn").onclick = async () => {
    const num = "1137546907";
    try {
      await navigator.clipboard.writeText(num);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = num;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    const btn = $("copyQqGroupBtn");
    const old = btn.textContent;
    btn.textContent = "✅ 已复制群号 1137546907";
    setTimeout(() => { btn.textContent = old; }, 2200);
  };
}

// ---------- Boot load ----------
window.sky
  .invoke("wizardLoad")
  .then((cfg) => {
    if (!cfg) {
      applyVisionPreset("bailian", { skipSaveDraft: true });
      applyAsrMode("bailian", { skipSaveDraft: true });
      runScanApps();
      loadHabits();
      return;
    }
    if (cfg.keysByPreset && typeof cfg.keysByPreset === "object") {
      for (const k of Object.keys(visionKeys)) {
        if (typeof cfg.keysByPreset[k] === "string") visionKeys[k] = cfg.keysByPreset[k];
      }
    }
    if (cfg.modelsByPreset && typeof cfg.modelsByPreset === "object") {
      for (const k of Object.keys(visionModels)) {
        if (typeof cfg.modelsByPreset[k] === "string") visionModels[k] = cfg.modelsByPreset[k];
      }
    }
    if (cfg.asrKeysByMode && typeof cfg.asrKeysByMode === "object") {
      for (const k of Object.keys(asrKeys)) {
        if (typeof cfg.asrKeysByMode[k] === "string") asrKeys[k] = cfg.asrKeysByMode[k];
      }
    }

    const p = VISION_META[cfg.preset] ? cfg.preset : "bailian";
    activeVision = p;
    if (cfg.apiKey && !visionKeys[p]) visionKeys[p] = cfg.apiKey;
    if (cfg.model) visionModels[p] = cfg.model;
    if (p === "custom" && cfg.baseUrl) visionUrls.custom = cfg.baseUrl;

    const share = cfg.shareVisionKey !== undefined ? !!cfg.shareVisionKey : !cfg.asrOverride && !cfg.asrApiKey;
    $("customAsrToggle").checked = !share;
    userTouchedCustomAsr = !share;
    const savedAsrMode = cfg.asrOverride || cfg.asrMode || VISION_META[p].defaultAsr;
    activeAsr = ASR_META[savedAsrMode] ? savedAsrMode : "bailian";
    if (!share && cfg.asrApiKey && !asrKeys[activeAsr]) asrKeys[activeAsr] = cfg.asrApiKey;

    const savedProxy = cfg.proxy || cfg.savedProxy || "";
    if (savedProxy) {
      $("proxy").value = savedProxy;
      $("asrProxy").value = savedProxy;
    }
    if (cfg.asrBaseUrl) $("asrBaseUrl").value = cfg.asrBaseUrl;
    if (Array.isArray(cfg.wakeWords) && cfg.wakeWords.length) {
      $("wakeWords").value = cfg.wakeWords.join(", ");
    }
    $("autoStandby").checked = cfg.autoStandby !== false;
    $("autoStart").checked = !!cfg.autoStart;
    if ($("thinkingLevel")) {
      $("thinkingLevel").value = ["low", "medium", "high"].includes(cfg.thinkingLevel)
        ? cfg.thinkingLevel
        : "medium";
    }

    if (Array.isArray(cfg.myApps)) {
      selectedApps = cfg.myApps.filter((s) => typeof s === "string" && s.trim()).slice(0, MAX_APPS);
    }
    if (cfg.appPaths && typeof cfg.appPaths === "object") {
      Object.assign(knownAppPaths, cfg.appPaths);
    }
    renderAppChips();
    runScanApps();
    loadHabits();

    applyVisionPreset(activeVision, { skipSaveDraft: true });
    applyAsrMode(activeAsr, { skipSaveDraft: true });
    if (activeVision === "custom") $("visionAdvancedDetails").open = true;
  })
  .catch(() => {
    applyVisionPreset("bailian", { skipSaveDraft: true });
    applyAsrMode("bailian", { skipSaveDraft: true });
    runScanApps();
    loadHabits();
  });
