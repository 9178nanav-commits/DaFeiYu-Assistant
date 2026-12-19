const {
  app,
  BrowserWindow,
  globalShortcut,
  dialog,
  Notification,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  shell,
  Menu,
  Tray,
} = require("electron");
// The request must survive failed session detection. Exit before registering
// provider handlers or loading saved auto-listen preferences on any fallback.
const waylandOnly = process.env.OPENSKY_WAYLAND_LOCAL === "1";
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
const { wayland } = driver;
if (waylandOnly && !wayland) {
  console.error(
    "OPENSKY_WAYLAND_LOCAL requires a niri or Sway Wayland session.",
  );
  return app.exit(1);
}

const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFile, spawn } = require("node:child_process");

const PORTABLE_ROOT = path.resolve(__dirname, "../../../../..");
const IS_PORTABLE = fs.existsSync(path.join(PORTABLE_ROOT, "helper_server.py"));
const PORTABLE_DATA = IS_PORTABLE ? path.join(PORTABLE_ROOT, "data") : "";
const PORTABLE_USER_DIR = IS_PORTABLE
  ? path.join(app.getPath("appData"), "DaFeiYu-Assistant")
  : "";
const PORTABLE_CONFIG_PATH = IS_PORTABLE ? path.join(PORTABLE_USER_DIR, "portable_config.json") : "";
const PORTABLE_WAKE_PATH = IS_PORTABLE ? path.join(PORTABLE_USER_DIR, "wake_words.txt") : path.join(__dirname, "../wake_words.txt");
const USER_SKINS_DIR = IS_PORTABLE ? path.join(PORTABLE_USER_DIR, "skins") : path.join(__dirname, "../pet-skins");
const ROOT_SKINS_DIR = IS_PORTABLE ? path.join(PORTABLE_ROOT, "skins") : "";
const STARTUP_LNK_PATH =
  process.platform === "win32"
    ? path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "大肥鱼语音助手.lnk")
    : "";
const PORTABLE_APP_LOG = IS_PORTABLE ? path.join(PORTABLE_DATA, "app.log") : "";
const ENV_PROFILE_PATH = IS_PORTABLE ? path.join(PORTABLE_USER_DIR, "env_profile.json") : "";
function redactSecrets(text) {
  return String(text || "")
    .replace(/\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]{8,}\b/g, "$1***REDACTED***")
    .replace(/\b(AIza[A-Za-z0-9_-]{6})[A-Za-z0-9_-]{8,}\b/g, "$1***REDACTED***")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, "$1***REDACTED***");
}
function logApp(level, ...parts) {
  if (!PORTABLE_APP_LOG) return;
  try {
    if (fs.existsSync(PORTABLE_APP_LOG) && fs.statSync(PORTABLE_APP_LOG).size > 2 * 1024 * 1024) {
      const buf = fs.readFileSync(PORTABLE_APP_LOG, "utf8");
      fs.writeFileSync(PORTABLE_APP_LOG, buf.slice(-1024 * 1024), "utf8");
    }
    const raw = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ");
    const line = `[${new Date().toISOString()}] [${level}] ${redactSecrets(raw)}\n`;
    fs.appendFileSync(PORTABLE_APP_LOG, line, "utf8");
  } catch {}
}
function captureEnvProfile() {
  if (!IS_PORTABLE) return null;
  try {
    const displays = screen.getAllDisplays().map((d) => ({
      id: d.id,
      primary: d.id === screen.getPrimaryDisplay().id,
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
    }));
    const commonChecks = [
      "edge", "chrome", "微信", "qq", "qq音乐", "网易云音乐", "抖音", "剪映", "飞书", "钉钉", "vscode", "wps",
    ];
    const detectedApps = [];
    for (const name of commonChecks) {
      try {
        if (findWindowsTarget(name)) detectedApps.push(name);
      } catch {}
    }
    const pcfg = loadPortableConfig() || {};
    const profile = {
      updatedAt: new Date().toISOString(),
      os: `${process.platform} ${os.release()} (${process.arch})`,
      displays,
      detectedApps,
      visionPreset: pcfg.preset || "bailian",
      visionModel: pcfg.model || "",
      asrMode: pcfg.asrMode || pcfg.preset || "bailian",
      shareVisionKey: pcfg.shareVisionKey !== false,
    };
    if (ENV_PROFILE_PATH) {
      fs.writeFileSync(ENV_PROFILE_PATH, JSON.stringify(profile, null, 2), "utf8");
    }
    return profile;
  } catch (e) {
    logApp("WARN", "captureEnvProfile failed:", e?.message || String(e));
    return null;
  }
}
function exportDiagnosticLog() {
  if (!IS_PORTABLE) return;
  try {
    const profile = captureEnvProfile() || {};
    const tailText = (fp, maxLines = 400) => {
      if (!fp || !fs.existsSync(fp)) return "(无日志文件)";
      const lines = fs.readFileSync(fp, "utf8").split(/\r?\n/);
      return redactSecrets(lines.slice(-maxLines).join("\n"));
    };
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
    const outPath = path.join(PORTABLE_DATA, `大肥鱼诊断日志_${stamp}.txt`);
    const content = [
      "=== 大肥鱼桌面语音助手 · 脱敏诊断日志 ===",
      "（本文件已自动清除所有 API Key，可放心发给开发者排查问题）",
      "",
      "--- 1. 本机环境与模型配置 ---",
      JSON.stringify(profile, null, 2),
      "",
      "--- 2. 主程序日志 (app.log 最近 400 行) ---",
      tailText(PORTABLE_APP_LOG, 400),
      "",
      "--- 3. 语音与视觉后台日志 (helper.log 最近 400 行) ---",
      tailText(path.join(PORTABLE_DATA, "helper.log"), 400),
      "",
    ].join("\r\n");
    fs.writeFileSync(outPath, content, "utf8");
    shell.showItemInFolder(outPath);
    status("已导出诊断日志，直接把选中的文件发给作者即可");
  } catch (e) {
    status("导出日志失败：" + (e?.message || String(e)));
  }
}
function isAutoStartEnabled() {
  if (IS_PORTABLE && STARTUP_LNK_PATH) return fs.existsSync(STARTUP_LNK_PATH);
  return false;
}
function setAutoStartEnabled(enabled) {
  if (!IS_PORTABLE || !STARTUP_LNK_PATH) return false;
  try {
    if (enabled) {
      fs.mkdirSync(path.dirname(STARTUP_LNK_PATH), { recursive: true });
      if (fs.existsSync(STARTUP_LNK_PATH)) {
        try { fs.unlinkSync(STARTUP_LNK_PATH); } catch {}
      }
      const ok = shell.writeShortcutLink(STARTUP_LNK_PATH, "create", {
        target: process.execPath,
        args: "--login",
        cwd: PORTABLE_ROOT,
        description: "大肥鱼桌面语音助手",
      });
      if (!ok || !fs.existsSync(STARTUP_LNK_PATH)) {
        logApp("WARN", "writeShortcutLink(create) returned false, trying WScript.Shell fallback");
        const esc = (s) => String(s || "").replace(/'/g, "''");
        const ps = `$ws=New-Object -ComObject WScript.Shell;$sc=$ws.CreateShortcut('${esc(STARTUP_LNK_PATH)}');$sc.TargetPath='${esc(process.execPath)}';$sc.Arguments='--login';$sc.WorkingDirectory='${esc(PORTABLE_ROOT)}';$sc.Description='大肥鱼桌面语音助手';$sc.Save()`;
        require("node:child_process").execFileSync(
          "powershell.exe",
          ["-NoProfile", "-WindowStyle", "Hidden", "-Command", ps],
          { windowsHide: true, timeout: 6000 },
        );
      }
      return isAutoStartEnabled();
    }
    if (fs.existsSync(STARTUP_LNK_PATH)) fs.unlinkSync(STARTUP_LNK_PATH);
    return false;
  } catch (e) {
    logApp("ERR", "setAutoStartEnabled failed:", e?.message || String(e));
    return isAutoStartEnabled();
  }
}
function savePortableMeta(patch) {
  if (!IS_PORTABLE) return;
  try {
    const cur = loadPortableConfig() || {};
    const next = { ...cur, ...patch };
    fs.writeFileSync(PORTABLE_CONFIG_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  } catch {}
}
if (IS_PORTABLE) {
  fs.mkdirSync(PORTABLE_DATA, { recursive: true });
  fs.mkdirSync(PORTABLE_USER_DIR, { recursive: true });
  fs.mkdirSync(USER_SKINS_DIR, { recursive: true });
  if (ROOT_SKINS_DIR) fs.mkdirSync(ROOT_SKINS_DIR, { recursive: true });
  // One-time migration from legacy in-folder data/ so upgrades never lose user settings
  for (const fn of ["portable_config.json", "wake_words.txt", "usage_ledger.json"]) {
    const dst = path.join(PORTABLE_USER_DIR, fn);
    const src = path.join(PORTABLE_DATA, fn);
    if (!fs.existsSync(dst) && fs.existsSync(src)) {
      try {
        fs.copyFileSync(src, dst);
      } catch {}
    }
  }
  if (!fs.existsSync(PORTABLE_WAKE_PATH)) {
    try {
      fs.writeFileSync(PORTABLE_WAKE_PATH, "大肥鱼\r\n小爱\r\n你好大肥鱼\r\n", "utf8");
    } catch {}
  }
  app.setPath("userData", path.join(PORTABLE_DATA, "electron-userdata"));
  process.on("uncaughtException", (err) => logApp("ERR", "uncaughtException:", err?.stack || String(err)));
  process.on("unhandledRejection", (err) => logApp("ERR", "unhandledRejection:", err?.stack || String(err)));
}
let helperProc = null;
let wizardWin = null;
function loadPortableConfig() {
  if (!IS_PORTABLE || !fs.existsSync(PORTABLE_CONFIG_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(PORTABLE_CONFIG_PATH, "utf8"));
  } catch {
    return null;
  }
}
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}
async function startManagedHelper() {
  if (!IS_PORTABLE) return;
  const pyExe = path.join(PORTABLE_ROOT, "runtime", "python", "python.exe");
  const script = path.join(PORTABLE_ROOT, "helper_server.py");
  if (!fs.existsSync(pyExe) || !fs.existsSync(script)) return;
  const port = await findFreePort();
  process.env.OPENSKY_WHISPER_PORT = String(port);
  const logPath = path.join(PORTABLE_DATA, "helper.log");
  const logFd = fs.openSync(logPath, "a");
  helperProc = spawn(pyExe, [script, "--port", String(port), "--watch-stdin"], {
    cwd: PORTABLE_ROOT,
    windowsHide: true,
    stdio: ["pipe", logFd, logFd],
    env: {
      ...process.env,
      OPENSKY_DATA_DIR: PORTABLE_DATA,
      OPENSKY_USER_DIR: PORTABLE_USER_DIR,
      PYTHONIOENCODING: "utf-8",
    },
  });
  helperProc.on("exit", (code, sig) => {
    logApp("WARN", `helperProc exited code=${code} signal=${sig || ""}`);
    helperProc = null;
  });
}
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const { LocalCommands, folders, programs, validate } = require("./commands");
const Live = require("./realtime");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { DeepSeek, deepseekModels } = require("./deepseek");
const { ready, discover, localSetup } = require("./local-services");
const { Subscription, Server } = require("./codex");
const { OpenRouter, catalog } = require("./openrouter");
const {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  codexModels,
  liveModels,
  defaults,
} = require("./providers");
const { Updates } = require("./updates");
const { permissions, requestMicrophone } = require("./permissions");
const { compact, BarBounds } = require("./bar-bounds");
const { Visibility, watchActiveWindow } = require("./visibility");
const { Pointer, Unseen } = require("./pointer");
const { HabitStore } = require("./habits");
const { Guard, needsReview } = require("./controls/guard");
const { Numbers, numberCommand } = require("./controls/numbers");
const { platformAccess } = require("./controls/platform");
const { pointTarget } = require("./controls/map");
const {
  approve,
  patchMatches,
  reviewing,
  reviewCount,
} = require("./controls/review");
const { paste } = require("./paste");
const { portalDisplay, portalSource } = require("./gnome");
const { Login, LOGIN_FLAG } = require("./login");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
} = require("./input-guard");
const { language, translate } = require("./i18n");
let locale = "en";
const tr = (text, values) => translate(locale, text, values);
let visibility;
const provider = () =>
  config.provider || availableKey(config, providerEnv) || "chatgpt";
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      codexModels((await client.request("model/list")).data);
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
const localOnlyMessage = "Try scroll, screenshot, open or label.";
function setupHandler(name, fn) {
  if (!waylandOnly) ipcMain.handle(name, fn);
}
setupHandler("account", (_, login) => account(login));
const shortcuts = new LocalCommands();
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
// GNOME does the same through its desktop portal.
const compositor = Boolean(driver.hypr || driver.gnome);
if (compositor) app.commandLine.appendSwitch("ozone-platform", "x11");
// Electron selects Wayland or X11 before running this file. Let the GNOME
// relaunch pass the original environment to Opensky itself, once.
const relaunch =
  driver.gnome &&
  !process.argv.includes("--stop") &&
  !process.argv.some((arg) => arg.startsWith("--ozone-platform="));
const providerEnv = relaunch ? {} : takeProviderEnvironment(process.env);
const mac = process.platform === "darwin";
let bar,
  pet,
  overlay,
  tray,
  live,
  voice = false,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  clearMarks,
  stopActiveWatch;
let config = {},
  configPath,
  shortcut,
  barReady = false,
  startedAtLogin = false;
const ui = (name, data) => {
  if (bar && !bar.isDestroyed()) bar.webContents.send("ui", name, data);
  if (name === "petState" && pet && !pet.isDestroyed())
    pet.webContents.send("pet", { type: "state", state: data });
};
const status = (text) => {
  ui("status", text);
  if (pet && !pet.isDestroyed())
    pet.webContents.send("pet", { type: "status", text });
};
const primary = () => screen.getPrimaryDisplay();
// On GNOME the person picks which display to share.
const shared = () => {
  if (!driver.gnome) return primary();
  const display = portalDisplay(screen.getAllDisplays(), driver.portal.bounds);
  if (!display) throw Error("Can't verify the display selected in GNOME.");
  return display;
};
const apiKey = () => readKey(provider(), config, safeStorage, providerEnv);
const guard = new Guard({
  access: platformAccess(),
  bounds: () => {
    if (
      compositor ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    const display = primary();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux
      ? display.bounds
      : screen.dipToScreenRect(null, display.bounds);
  },
  showLabel: mark,
  read: () => media("frame"),
  approve: async (proposal) => {
    let keyboard = false;
    const allowed = await approve(proposal, tr, {
      locale,
      display: shared(),
      globalKeys: !driver.gnome,
      onShortcut: () => {
        keyboard = true;
      },
    });
    if (allowed && keyboard && driver.waitForApprovalRelease) {
      const origin = screen.getCursorScreenPoint();
      const window = driver.active();
      await driver.waitForApprovalRelease({
        signal: proposal.signal,
        interrupted: () =>
          bar.isDestroyed() ||
          bar.isFocused() ||
          !window ||
          driver.active() !== window ||
          movedDuringAction(
            config.pointerMode,
            origin,
            screen.getCursorScreenPoint(),
          ),
      });
    }
    // The click on Allow belongs to the review. Subsequent input still pauses.
    if (allowed && driver.gnome && !proposal.signal.aborted)
      await driver.reviewed();
    return allowed;
  },
  patchMatches,
});
const numbers = new Numbers({
  guard,
  size: () => primary().bounds,
  show: (points) => mark({ action: "numbers", points }),
  hide: clearOverlay,
  click: (step) => act([step]),
  expire: () => {
    if (!busy && !voice) globalShortcut.unregister("Escape");
    if (!busy) status(tr("Numbers hidden."));
  },
});
let numberedEpoch;
async function navigate(command) {
  shortcuts.reset();
  if (command === "show" && voice && !live?.speech?.recognize)
    return tr("Stop live sharing before showing numbers.");
  const token = (numberedEpoch = epoch);
  try {
    if (command === "show" || Number.isInteger(command)) visibility.park();
    return tr(await numbers.run(command));
  } finally {
    if (numberedEpoch === token) numberedEpoch = undefined;
  }
}
const permissionState = () =>
  permissions(
    process.platform,
    systemPreferences,
    driver.hypr,
    undefined,
    undefined,
    driver.gnome,
  );
const login = new Login({ app });
const updates = new Updates({
  tr,
  app,
  dialog,
  shell,
  Notification,
  busy: () => busy || voice,
  beforeRestart: () => stop(),
  progress: (text) => {
    tray?.setToolTip(text || (voice ? listeningTip() : "大肥鱼语音助手"));
    ui("updateProgress", text);
  },
});
setupHandler("checkUpdates", () => updates.check());
// Like update checks, pointer tolerance is available without a provider.
setupHandler("pointerMode", (_, mode) => {
  if (mode !== pointerMode(mode)) throw Error("Unknown pointer tolerance.");
  const next = { ...config, pointerMode: mode };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
setupHandler("startAtLogin", (_, enabled) => {
  if (typeof enabled !== "boolean") throw Error("Choose on or off.");
  login.set(enabled);
  return login.enabled();
});
setupHandler("automaticUpdates", (_, enabled) => {
  const next = { ...config, automaticUpdates: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  updates.schedule(next.automaticUpdates);
});
function settings() {
  if (waylandOnly)
    return {
      wayland: true,
      locale,
      language: languageCode(config.language),
      languages: languageCatalog(),
    };
  // A broken autostart path must not stop the rest of Settings from loading.
  const loginStatus = login.status();
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    automaticUpdates: !!config.automaticUpdates,
    provider: provider(),
    locale,
    fallbackProvider: availableKey(config, providerEnv) || "gemini",
    defaults,
    models: modelSettings(config, providerEnv),
    liveModels,
    credentials: credentials(config, providerEnv),
    customBaseUrl: config.customBaseUrl || "",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    shareControls: config.shareControls === true,
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    startAtLogin: loginStatus.enabled,
    startAtLoginAvailable: loginStatus.available,
    startAtLoginError: loginStatus.error,
    startedAtLogin,
    autoListen: !!config.autoListen,
    localVoice: !!config.localVoice,
    onboarded: !!config.onboarded,
    portable: IS_PORTABLE,
    platform: process.platform,
    hypr: !!driver.hypr,
    gnome: !!driver.gnome,
    permissions: permissionState(),
  };
}
setupHandler("gatewayModels", async (_, id) => {
  const list = {
    vercel: gatewayModels,
    deepseek: async () =>
      deepseekModels(readKey("deepseek", config, safeStorage, providerEnv)),
  }[id];
  const [models, speech] = await Promise.all([
    list ? list().catch(() => []) : [],
    ready("whisper").then(
      () => true,
      () => false,
    ),
  ]);
  return { models, speech };
});
let routerList;
setupHandler("routerModels", async () => {
  routerList = await catalog();
  return routerList;
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
setupHandler("permissions", async (_, action) => {
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  if (action === "input" && driver.gnome) await testSharing();
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  if (action === "mic" && mac)
    await requestMicrophone(systemPreferences, openMicrophone);
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/saadkamal/opensky/blob/main/docs/linux.md",
    );
  return permissionState();
});
setupHandler("testScreen", async () => {
  if (driver.gnome) await testSharing();
  else if (driver.hypr) await capture();
  else return false;
  return true;
});
const layout = new BarBounds();
let showingSettings = false;
function position(height) {
  const bounds = bar.getBounds();
  const next = layout.fit(screen, bounds, height, showingSettings);
  if (Object.keys(next).some((key) => next[key] !== bounds[key]))
    bar.setBounds(next);
}
let openPetInputFn = null;
let openWizardFn = null;
async function show() {
  if (IS_PORTABLE) {
    if (!loadPortableConfig()?.apiKey) openWizardFn?.();
    else openPetInputFn?.();
    return;
  }
  if (!bar || bar.isDestroyed()) return;
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) {
    if (waylandOnly) {
      if (busy) stop();
      const { signal } = guard;
      const target = await wayland.target(signal).catch((error) => ({ error }));
      if (signal.aborted || bar.isDestroyed()) return;
      previous = target;
    } else previous = driver.active?.();
  }
  bar.show();
  bar.focus();
  ui("focus");
  if (waylandOnly && previous?.error) status(tr(previous.error.message));
}
// The bar stays above other windows, so it would cover GNOME's dialog.
async function share() {
  if (!driver.gnome) return;
  const token = epoch;
  if (!driver.ready() && bar.isVisible()) {
    visibility.parked = true;
    bar.hide();
  }
  try {
    await driver.open();
  } finally {
    // After Stop, the bar may be hidden for the next request instead.
    if (token === epoch) visibility.restore();
  }
}
// Checking the permission isn't a reason to keep sharing.
async function testSharing() {
  const token = epoch;
  try {
    await share();
    await capture();
  } finally {
    if (token === epoch) {
      if (!busy && !voice) driver.close();
      show();
    }
  }
}
async function release() {
  await share();
  if (!bar || bar.isDestroyed()) return;
  if (!bar.isFocused()) {
    if (driver.gnome) await driver.release();
    return;
  }
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    if (driver.gnome) await driver.release();
    return;
  }
  bar.blur();
  if (previous) driver.focus?.(previous);
}
function watchEscape() {
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (wakeEnabled && voice) {
        cancel();
        enterWakeStandby();
        if (now - escapeTime < 1000) bar.hide();
      } else if (now - escapeTime < 1000) {
        stop();
        bar.hide();
      } else {
        stop();
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !voice && !numbers.active)
            globalShortcut.unregister("Escape");
        }, 1050);
        status(tr("Paused · Esc again to close"));
      }
      escapeTime = now;
    });
}
function clearOverlay() {
  clearTimeout(clearMarks);
  clearTimeout(pointerTimer);
  pointing = false;
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    overlay.webContents.send("clear");
  }
}
function cancel() {
  // Whisper interrupts at speech onset, before we know the next command.
  guard.reset(numbers.active);
  disarm();
  epoch++;
  ui("cancel");
  if (!numbers.active) clearOverlay();
}
function stop(message = "") {
  if (message) logApp("INFO", "stop:", message);
  numbers.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel();
  live?.close();
  live = null;
  // Ends GNOME's screen sharing. Only a new command or voice session opens it.
  try {
    driver.unpin?.();
  } catch {}
  driver.close?.();
  voice = busy = false;
  wakeEnabled = wakeStandby = false;
  clearWakeTimer();
  kwsChunks = [];
  ui("petState", "idle");
  visibility?.restore();
  tray?.setToolTip("大肥鱼语音助手");
  globalShortcut.unregister("Escape");
  ui("reset");
  status(message);
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? "大肥鱼语音助手 · 实时语音中"
    : "大肥鱼语音助手 · 聆听中";
}
function finish(message) {
  if (guard.unverified)
    message = tr("No visible change. Check the result before continuing.");
  if (message) logApp("FINISH", message);
  guard.reset(numbers.active);
  visibility?.restore();
  tray?.setToolTip(voice ? listeningTip() : "大肥鱼语音助手");
  disarm();
  busy = false;
  live?.speech?.reset?.();
  status(message);
  ui("busy", false);
  if (voice && wakeEnabled) {
    // Immediately return to wake-word standby (0ms open-mic tail) so freshly started
    // video/music audio (e.g. Douyin/QQ Music) can never leak in as a fake command.
    // The bottom badge switches to standby immediately; let the reply bubble stay readable without overwriting it.
    clearWakeTimer();
    wakeStandby = true;
    kwsChunks = [];
    live?.abortPendingAsr?.();
    if (!numbers.active) globalShortcut.unregister("Escape");
    helperPost("/kws/reset", {}).catch(() => {});
    ui("petState", "standby");
  } else if (voice) {
    ui("petState", "listening");
  } else {
    ui("petState", "idle");
  }
  if (!voice) {
    if (!numbers.active) globalShortcut.unregister("Escape");
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 90000);
  }
}
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  compositor ? driver.cursor() : screen.getCursorScreenPoint();
let monitor;
function disarm() {
  clearInterval(monitor);
  monitor = null;
}
function arm() {
  disarm();
  // Independent pointer mode: neither mouse movement nor typing (e.g. gaming QWER/WASD)
  // pauses DaFeiYu; users can always press Esc to interrupt immediately.
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function capture() {
  const output = await driver.monitor();
  const shot = await driver.screenshot(output.name);
  const img = driver.gnome
    ? nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : nativeImage.createFromBuffer(shot);
  if (img.isEmpty()) throw Error("No screen image from the desktop.");
  return img;
}
const virtualPointer = new Pointer({
  driver,
  cursor,
  toScreen: (p) => (mac || compositor ? p : screen.dipToScreenPoint(p)),
});
const habitStore = new HabitStore(
  IS_PORTABLE
    ? path.join(PORTABLE_USER_DIR, "habits.json")
    : path.join(__dirname, "../habits.json"),
);
let autoExtractBusy = false;
async function runAutoHabitExtract(manual = false, extraCfg = null) {
  if (autoExtractBusy) return { ok: false, error: "正在提炼中，请稍候" };
  autoExtractBusy = true;
  try {
    const recent = habitStore.recentEntries();
    if (recent.length < 3) {
      return { ok: true, added: [], message: `近期指令还不够多（当前 ${recent.length} 条，至少需要 3 条非简单指令）` };
    }
    const existing = habitStore.list().map((h) => (h.kind === "shortcut" ? `${h.trigger}->${h.actionText}` : h.note));
    const res = await helperPost("/habits/extract", {
      commands: recent,
      existing,
      ...habitStore.modelConfig(),
      ...(extraCfg && typeof extraCfg === "object" ? extraCfg : {}),
    }, 35000);
    if (!res?.ok) return { ok: false, error: res?.error || "提炼失败" };
    habitStore.resetExtractCounter();
    const added = [];
    for (const item of res.habits || []) {
      const saved = habitStore.add({ ...item, source: "auto" });
      if (saved) added.push(saved);
    }
    if (added.length) {
      const summary = added.map((h) => (h.kind === "shortcut" ? `${h.trigger}→${h.actionText}` : h.note)).join("；");
      logApp("HABIT", "auto extracted:", summary);
      if (!manual) status(`🐟 已自动记住新习惯：${summary}`);
    }
    return { ok: true, added, habits: habitStore.list(), model: res.model || "" };
  } catch (e) {
    logApp("WARN", "habit extract failed:", e?.message || String(e));
    return { ok: false, error: e?.message || String(e) };
  } finally {
    autoExtractBusy = false;
  }
}
async function interceptHabit(rawInput) {
  const text = String(rawInput || "").trim();
  if (!text) return null;
  // Never intercept or rewrite natural-language commands before the model;
  // habits & aliases are injected as context into the LLM and resolved at tool execution time.
  if (habitStore.recordCommand(text)) {
    setTimeout(() => runAutoHabitExtract(false).catch(() => {}), 1500);
  }
  return null;
}

let pointing = false;
let pointerTimer = null;
let unseen = null;
function showPointer({ x, y, slow = false }) {
  if (!overlay || overlay.isDestroyed()) return;
  clearTimeout(pointerTimer);
  clearTimeout(clearMarks);
  pointing = true;
  if (!overlay.isVisible()) overlay.setBounds(shared().bounds);
  overlay.showInactive();
  overlay.webContents.send("mark", { action: "pointer", x, y, slow });
  pointerTimer = setTimeout(clearOverlay, 4500);
}
function tapPointer() {
  if (!overlay || overlay.isDestroyed() || !pointing) return;
  overlay.webContents.send("mark", { action: "tap" });
}
const media = (kind, arg) =>
  unseen && kind !== "record"
    ? unseen.read(() => takeMedia(kind, arg))
    : takeMedia(kind, arg);
async function takeMedia(kind, arg) {
  if (driver.gnome && kind === "record") shared();
  if (compositor && kind !== "record") {
    let img = await capture();
    const { width, height } = img.getSize();
    if (kind === "crop") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", { id, kind, arg, fresh: driver.gnome && kind === "record" });
  });
}
function mark(s) {
  if (!overlay || overlay.isDestroyed()) return;
  if (!overlay.isVisible()) overlay.setBounds(shared().bounds);
  overlay.showInactive();
  overlay.webContents.send("mark", s);
  clearTimeout(clearMarks);
  if (s.action !== "numbers") clearMarks = setTimeout(clearOverlay, 7000);
}
function findWindowsTarget(query) {
  const fs = require("node:fs");
  const path = require("node:path");
  const aliasMap = {
    wechat: "微信",
    weixin: "微信",
    quark: "夸克",
    dingtalk: "钉钉",
    edge: "microsoft edge",
    edge浏览器: "microsoft edge",
    二g: "microsoft edge",
    "2g": "microsoft edge",
    二g浏览器: "microsoft edge",
    "2g浏览器": "microsoft edge",
    微软浏览器: "microsoft edge",
    浏览器: "microsoft edge",
    chrome: "google chrome",
    chrome浏览器: "google chrome",
    谷歌: "google chrome",
    谷歌浏览器: "google chrome",
    kugou: "酷狗音乐",
    jianying: "剪映专业版",
    baidu: "百度网盘",
    thunder: "迅雷",
    xunlei: "迅雷",
    telegram: "telegram",
    tg: "telegram",
    clash: "flclash",
  };
  const norm = (s) =>
    s
      .toLowerCase()
      .replace(/\.(lnk|exe|url|app)$/i, "")
      .replace(/\s*-\s*快捷方式$/i, "")
      .replace(/[\s_-]+/g, "");
  const raw = query.trim();
  const q1 = norm(raw);
  const q2 = aliasMap[q1] ? norm(aliasMap[q1]) : q1;
  // 0. Check user-selected appPaths first (instant 0-API launch)
  const savedPaths = loadPortableConfig()?.appPaths;
  if (savedPaths && typeof savedPaths === "object") {
    for (const [label, targetPath] of Object.entries(savedPaths)) {
      const nl = norm(label);
      if ((nl === q1 || nl === q2) && targetPath && fs.existsSync(targetPath)) {
        return targetPath;
      }
    }
    for (const [label, targetPath] of Object.entries(savedPaths)) {
      const nl = norm(label);
      if ((nl.includes(q1) || q1.includes(nl)) && nl.length >= 2 && targetPath && fs.existsSync(targetPath)) {
        return targetPath;
      }
    }
  }
  const roots = [
    path.join(process.env.USERPROFILE || "", "Desktop"),
    "C:\\Users\\Public\\Desktop",
    path.join(
      process.env.APPDATA || "",
      "Microsoft\\Windows\\Start Menu\\Programs",
    ),
    "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",
  ].filter((d) => d && fs.existsSync(d));

  const entries = [];
  const walk = (dir, depth = 0) => {
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const full = path.join(dir, it.name);
      entries.push({ name: it.name, full, isDir: it.isDirectory(), depth });
      if (it.isDirectory() && depth < 2 && /Start Menu/i.test(dir)) {
        walk(full, depth + 1);
      }
    }
  };
  for (const r of roots) walk(r, 0);

  // 1. Exact normalized match
  let hit = entries.find((e) => {
    const n = norm(e.name);
    return n === q1 || n === q2;
  });
  // 2. Starts-with match (prefer shorter name, e.g. QQ over QQ音乐)
  if (!hit) {
    const starts = entries
      .filter((e) => {
        const n = norm(e.name);
        return n.startsWith(q1) || n.startsWith(q2);
      })
      .sort((a, b) => a.name.length - b.name.length);
    hit = starts[0];
  }
  // 3. Substring match (prefer shorter name)
  if (!hit) {
    const inc = entries
      .filter((e) => {
        const n = norm(e.name);
        return n.includes(q1) || n.includes(q2);
      })
      .sort((a, b) => a.name.length - b.name.length);
    hit = inc[0];
  }
  return hit?.full || "";
}
function scanInstalledApps() {
  const roots = [
    { dir: path.join(process.env.USERPROFILE || "", "Desktop"), prio: 1 },
    { dir: "C:\\Users\\Public\\Desktop", prio: 1 },
    { dir: path.join(process.env.APPDATA || "", "Microsoft\\Windows\\Start Menu\\Programs"), prio: 2 },
    { dir: "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", prio: 3 },
  ].filter((r) => r.dir && fs.existsSync(r.dir));

  const ignoreRe =
    /uninstall|卸载|更新|update|repair|修复|setup|install|readme|help|帮助|文档|manual|website|官网|主页|license|许可|cmd|powershell|command prompt|终端|控制面板|管理工具|administrative|narrator|讲述人|放大镜|magnifier|屏幕键盘|voice access|windows speech|反馈|feedback|诊断|diagnostic|recovery|恢复|onedrive|backup|备份|idle|python \d|pip|sdk|debug|driver|驱动/i;

  const byNorm = new Map();
  const cleanName = (fn) =>
    fn
      .replace(/\.(lnk|exe|url)$/i, "")
      .replace(/\s*-\s*快捷方式$/i, "")
      .replace(/\s*\(64-bit\)|\s*\(32-bit\)|\s*x64/gi, "")
      .trim();

  const walk = (dir, prio, depth = 0) => {
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (it.isDirectory()) {
        if (depth < 2 && /Start Menu/i.test(dir) && !/startup|启动|accessibility|辅助功能|administrative|管理工具|windows system|system tools/i.test(it.name)) {
          walk(full, prio, depth + 1);
        }
        continue;
      }
      if (!/\.(lnk|exe|url)$/i.test(it.name)) continue;
      const name = cleanName(it.name);
      if (!name || name.length > 26 || ignoreRe.test(name)) continue;
      const key = name.toLowerCase().replace(/[\s_-]+/g, "");
      if (!key) continue;
      if (!byNorm.has(key) || byNorm.get(key).prio > prio) {
        byNorm.set(key, { name, path: full, prio });
      }
    }
  };
  for (const r of roots) walk(r.dir, r.prio, 0);
  const apps = [...byNorm.values()]
    .sort((a, b) => a.prio - b.prio || a.name.length - b.name.length || a.name.localeCompare(b.name, "zh-Hans"))
    .slice(0, 64)
    .map(({ name, path: p }) => ({ name, path: p }));
  return { ok: true, apps };
}
async function openProgram(name) {
  const resolved = habitStore.resolveAlias(name);
  if (resolved && resolved !== name) {
    logApp("HABIT", `alias resolved for open: ${name} -> ${resolved}`);
    name = resolved;
  }
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  if (linux) return driver.launch(name);
  // On Windows, if the target app already has an open/minimized window, restore & focus it
  // instead of spawning a duplicate window (e.g. "打开浏览器" should restore minimized Edge/Chrome).
  if (process.platform === "win32") {
    try {
      const wres = await helperPost("/windows", { action: "focus", query: name }, 3000);
      if (wres?.ok) return;
    } catch {}
  }
  if (!Object.hasOwn(programs, name)) {
    const found = findWindowsTarget(name);
    if (!found) {
      const apps = loadPortableConfig()?.myApps;
      const hint =
        Array.isArray(apps) && apps.length
          ? `（已选常用软件：${apps.slice(0, 20).join("、")}；可尝试英文原名或直接点击屏幕上图标）`
          : "";
      throw Error("找不到应用或文件: " + name + hint);
    }
    const error = await shell.openPath(found);
    if (error) throw Error("打开失败: " + error);
    return;
  }
  const target = programs[name][mac ? 0 : 1];
  if (mac) await promisify(execFile)("/usr/bin/open", ["-a", target]);
  else if (target.endsWith(".exe")) {
    try {
      await new Promise((resolve, reject) => {
        const child = require("node:child_process").spawn(target, [], {
          detached: true,
          stdio: "ignore",
        });
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      });
    } catch {
      const found = findWindowsTarget(name);
      if (!found) throw Error("找不到程序: " + name);
      const error = await shell.openPath(found);
      if (error) throw Error("打开失败: " + error);
    }
  } else await shell.openExternal(target);
}
let executing;
let pendingZoom = null;
let lastClickInfo = null;
let wakeEnabled = false;
let wakeStandby = false;
let wakeSleepTimer = null;
let kwsChunks = [];
let kwsBusy = false;
let currentVoiceRate = 24000;
let primaryWakeWord = "贾维斯";

function refreshWakeWord(words) {
  const first = Array.isArray(words) && words[0] ? String(words[0]).trim() : "";
  if (first && first !== primaryWakeWord) {
    primaryWakeWord = first;
    if (pet && !pet.isDestroyed())
      pet.webContents.send("pet", { type: "wakeWord", word: primaryWakeWord });
    if (wakeStandby && voice) status(`待机中 · 喊「${primaryWakeWord}」唤醒`);
  }
}

function clearWakeTimer() {
  clearTimeout(wakeSleepTimer);
  wakeSleepTimer = null;
}
function enterWakeStandby() {
  if (!voice || !wakeEnabled) return;
  clearWakeTimer();
  wakeStandby = true;
  kwsChunks = [];
  live?.abortPendingAsr?.();
  if (!busy && !numbers.active) globalShortcut.unregister("Escape");
  helperPost("/kws/reset", {}).catch(() => {});
  ui("petState", "standby");
  status(`待机中 · 喊「${primaryWakeWord}」唤醒`);
}
function armWakeSleep(ms = 10000) {
  clearWakeTimer();
  if (!wakeEnabled || !voice) return;
  wakeSleepTimer = setTimeout(() => {
    if (voice && wakeEnabled && !busy) enterWakeStandby();
  }, ms);
}
async function flushKws() {
  if (kwsBusy || !wakeStandby || !voice || !kwsChunks.length) return;
  kwsBusy = true;
  try {
    while (wakeStandby && voice && kwsChunks.length) {
      const merged = Buffer.concat(kwsChunks);
      kwsChunks = [];
      const port = process.env.OPENSKY_WHISPER_PORT || "8178";
      const res = await fetch(`http://127.0.0.1:${port}/kws`, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Sample-Rate": String(currentVoiceRate || 24000),
        },
        body: merged,
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) break;
      const data = await res.json();
      if (data?.words) refreshWakeWord(data.words);
      if (data?.detected && wakeStandby && voice) {
        wakeStandby = false;
        kwsChunks = [];
        live?.speech?.reset?.();
        if (pet && !pet.isDestroyed() && !pet.isVisible()) pet.showInactive();
        watchEscape();
        ui("chime");
        ui("petState", "listening");
        status("已唤醒(" + (data.keyword || primaryWakeWord) + ") · 请说指令…");
        armWakeSleep(10000);
        break;
      }
    }
  } catch {
  } finally {
    kwsBusy = false;
  }
}
async function helperPost(route, payload, timeoutMs = 15000) {
  const port = process.env.OPENSKY_WHISPER_PORT || "8178";
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw Error(`Helper ${route} returned ${res.status}`);
  return res.json();
}
async function showBalance() {
  const port = process.env.OPENSKY_WHISPER_PORT || "8178";
  const prov = encodeURIComponent(provider() || "");
  const res = await fetch(`http://127.0.0.1:${port}/balance?provider=${prov}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw Error("查询余额失败");
  const data = await res.json();
  const anim =
    data.level === "rich"
      ? "balance_rich"
      : data.level === "low"
        ? "balance_low"
        : "balance_ok";
  if (pet && !pet.isDestroyed()) {
    if (!pet.isVisible()) pet.showInactive();
    pet.webContents.send("pet", {
      type: "balance",
      anim,
      text: data.summary,
    });
  }
  status(data.summary);
  return data.summary;
}
async function act(steps, localOnly = false) {
  validate(steps);
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  if (pet && !pet.isDestroyed()) {
    pet.setIgnoreMouseEvents(true);
    pet.setOpacity(0.25);
  }
  try {
    return await execute(steps, localOnly);
  } finally {
    if (executing === token) executing = undefined;
    if (pet && !pet.isDestroyed()) {
      pet.setIgnoreMouseEvents(false);
      pet.setOpacity(1);
    }
  }
}
async function execute(steps, localOnly) {
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const { signal } = guard;
  const bounds = compositor ? await driver.monitor() : primary().bounds;
  const mode = pointerMode(config.pointerMode);
  let last = await cursor(),
    result = "";
  const check = async (reviewed = false) => {
    if (token !== epoch) throw Error("Cancelled");
    const current = await cursor();
    if (reviewed) last = current;
    if (token !== epoch) throw Error("Cancelled");
    // Independent pointer: only explicit Esc interrupts; do not abort on normal typing/gaming keys.
    return current;
  };
  for (const [index, step] of steps.entries()) {
    let s = step;
    let a = s.action;
    if (token !== epoch) throw Error("Cancelled");
    if (
      (a === "click" || a === "double_click" || a === "right_click") &&
      s.x == null &&
      s.y == null &&
      typeof s.text === "string" &&
      s.text.trim()
    ) {
      const q = s.text.trim().toLowerCase();
      let matched = null;
      try {
        const items =
          index === 0 && guard.observation?.map
            ? await guard.observation.map
            : await guard.map();
        const exact = items.filter((c) => c.name.toLowerCase() === q);
        const partial = exact.length
          ? exact
          : items.filter((c) => c.name.toLowerCase().includes(q));
        if (partial.length) {
          matched = /关闭|close/i.test(q) ? partial.at(-1) : partial[0];
        }
      } catch {}
      if (token !== epoch) throw Error("Cancelled");
      if (matched) {
        s = { ...s, x: matched.x, y: matched.y };
      } else {
        a = a === "double_click" ? "double_click_text" : "click_text";
        s = { ...s, action: a };
      }
    }
    if (a === "click_text" || a === "double_click_text") {
      status(tr("Locating text…"));
      const runOcr = () =>
        helperPost("/ocr", {
          query: s.text,
          x: s.x,
          y: s.y,
        });
      const ocr = unseen ? await unseen.read(runOcr) : await runOcr();
      if (token !== epoch) throw Error("Cancelled");
      if (!ocr.found) {
        if (s.x != null && s.y != null) {
          a = a === "double_click_text" ? "double_click" : "click";
          s = { ...s, action: a };
        } else {
          result = [
            result,
            `OCR did not find "${s.text}" on screen. Check the text or use zoom.`,
          ]
            .filter(Boolean)
            .join(" ");
          continue;
        }
      } else {
        a = a === "double_click_text" ? "double_click" : "click";
        s = { ...s, action: a, x: ocr.x, y: ocr.y };
        result = [result, `OCR matched "${ocr.text}" at (${ocr.x},${ocr.y}).`]
          .filter(Boolean)
          .join(" ");
      }
    }
    const pointerInput = a.includes("click") || a === "scroll";
    let observed;
    if (
      ![
        "label",
        "line",
        "box",
        "open",
        "close_window",
        "focus_window",
        "maximize_window",
        "minimize_window",
        "volume",
        "check_balance",
        "zoom",
        "record",
      ].includes(a)
    )
      observed = await check();
    status(tr(a.replaceAll("_", " ") + "…"));
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the primary display.");
      s = { ...s, x, y };
    }
    const before = localOnly ? {} : await guard.before(s, check);
    if (token !== epoch) throw Error("Cancelled");
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      const feedback = await guard.after(s, index < steps.length - 1);
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (before.pressed) {
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      continue;
    }
    if (a === "copy_region") {
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "Opensky-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      result = localOnly
        ? tr("Saved {file}", { file })
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "open") {
      await openProgram(s.text);
      if (!localOnly) await delay(1000);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (
      [
        "close_window",
        "kill_app",
        "focus_window",
        "maximize_window",
        "minimize_window",
      ].includes(a)
    ) {
      const actionMap = {
        close_window: "close",
        kill_app: "kill",
        focus_window: "focus",
        maximize_window: "maximize",
        minimize_window: "minimize",
      };
      const resolvedQuery = habitStore.resolveAlias(s.text);
      const wres = await helperPost("/windows", {
        action: actionMap[a],
        query: resolvedQuery,
      });
      if (!wres.ok) throw Error(wres.error || "Window action failed");
      result = [result, wres.message].filter(Boolean).join(" ");
      if (!localOnly) await delay(a === "kill_app" ? 500 : 150);
      continue;
    }
    if (a === "volume") {
      const vres = await helperPost("/volume", { mode: s.text, steps: 5 });
      result = [result, vres.message || "Done"].filter(Boolean).join(" ");
      continue;
    }
    if (a === "check_balance") {
      const msg = await showBalance();
      result = [result, msg].filter(Boolean).join(" ");
      continue;
    }
    if (a === "find_files") {
      status(`正在搜索本机文件：${s.text}…`);
      const fres = await helperPost("/files/find", { query: s.text, limit: 8 }, 8000);
      if (!fres?.ok) throw Error(fres?.error || "文件搜索失败");
      const list = Array.isArray(fres.files) ? fres.files : [];
      const summary = list.length
        ? "Found local files (sorted by relevance & newest first):\n" +
          list
            .map((f, idx) => `${idx + 1}. ${f.name} (${f.size_mb} MB, ${f.modified}) -> ${f.path}`)
            .join("\n")
        : `No local files matched "${s.text}". Try shorter or different keywords.`;
      result = [result, summary].filter(Boolean).join("\n");
      continue;
    }
    if (a === "copy_file") {
      status("正在将文件复制到剪贴板…");
      const cres = await helperPost("/files/copy", { path: s.text }, 8000);
      if (!cres?.ok) throw Error(cres?.error || "复制文件失败");
      result = [
        result,
        `File copied to Windows clipboard as a real file attachment: ${cres.name}. Focus the target chat/app input box and press ctrl+v to paste and send it.`,
      ]
        .filter(Boolean)
        .join(" ");
      continue;
    }
    if (a === "zoom") {
      const runZoom = () => helperPost("/zoom", { x: s.x, y: s.y, size: 480 });
      const zres = unseen ? await unseen.read(runZoom) : await runZoom();
      pendingZoom = zres.image;
      const r = zres.rect;
      result = [
        result,
        `Zoomed 1:1 close-up ready (global x:${r.x0}..${r.x1}, y:${r.y0}..${r.y1}). Read exact global x,y from the red grid on the next image to click.`,
      ]
        .filter(Boolean)
        .join(" ");
      break;
    }
    if (a === "wait") {
      // Trailing wait after clicks/typing only needs a short settle cap; standalone wait honors requested seconds.
      const standalone = steps.length === 1;
      const reqMs = Math.round((Number(s.seconds) || (standalone ? 2 : 0.5)) * 1000);
      const waitMs = standalone
        ? Math.max(500, Math.min(5000, reqMs))
        : Math.max(300, Math.min(600, reqMs));
      await delay(waitMs);
      continue;
    }
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error("Allow Accessibility in Settings to control apps.");
    const targetPoint =
      s.x != null
        ? {
            x:
              bounds.x +
              Math.min(bounds.width - 1, Math.round((s.x * bounds.width) / 1000)),
            y:
              bounds.y +
              Math.min(bounds.height - 1, Math.round((s.y * bounds.height) / 1000)),
          }
        : null;
    if (a === "move" && targetPoint) {
      showPointer({ x: s.x, y: s.y, slow: !!config.slow });
      await virtualPointer.free(check);
      await driver.move(mac || compositor ? targetPoint : screen.dipToScreenPoint(targetPoint));
      last = targetPoint;
    } else if (a.includes("click")) {
      const clickAt = targetPoint || (await cursor());
      if (s.x != null) {
        showPointer({ x: s.x, y: s.y, slow: !!config.slow });
        await delay(config.slow ? 240 : 50);
      }
      if (!localOnly) {
        await guard.recheck(before, s);
      }
      tapPointer();
      await virtualPointer.borrow(clickAt, check, async (place) => {
        await driver.click(
          place,
          a === "right_click" ? "right" : "left",
          a === "double_click" ? 2 : 1,
        );
      });
      last = clickAt;
    } else if (a === "scroll") {
      if (targetPoint) {
        showPointer({ x: s.x, y: s.y, slow: false });
        await virtualPointer.borrow(targetPoint, check, async () => {
          await driver.scroll(s.dy);
        });
        last = targetPoint;
      } else {
        await check();
        await driver.scroll(s.dy);
      }
    }
    if (a === "press") {
      // Otherwise our global stop shortcut intercepts Escape before it
      // reaches the active app (e.g. leaving a text box in Excalidraw).
      const sendEscape =
        s.text.trim().toLowerCase() === "escape" &&
        globalShortcut.isRegistered("Escape");
      if (sendEscape) globalShortcut.unregister("Escape");
      try {
        await driver.press(s.text);
      } finally {
        if (sendEscape && token === epoch && (busy || voice)) watchEscape();
      }
    }
    if (a === "type" && driver.gnome && !(await driver.typable(s.text)))
      // Terminals paste from the selection, other apps from the clipboard.
      await paste(s.text, {
        places: [clipboard, clipboard.selection],
        ClipboardItem,
        signal,
        beforeSend: async () => {
          await delay(60);
          await check();
        },
        send: async () => {
          await driver.paste();
          await delay(250);
        },
      });
    else if (a === "type") {
      for (const chunk of linux && !driver.gnome
        ? [s.text]
        : s.text.match(/.{1,60}/gsu)) {
        await check();
        await driver.type(chunk);
        await delay(12);
      }
    }
    if (!localOnly) await delay(config.slow ? 450 : 120);
    await verify();
    if (
      !localOnly &&
      guard.unverified &&
      a.includes("click") &&
      s.x != null &&
      s.y != null
    ) {
      try {
        const runAutoZoom = () =>
          helperPost("/zoom", {
            x: s.x,
            y: s.y,
            size: 480,
            mark_x: s.x,
            mark_y: s.y,
          });
        const zres = unseen ? await unseen.read(runAutoZoom) : await runAutoZoom();
        pendingZoom = zres.image;
        guard.retry = null;
        const zr = zres.rect;
        result = [
          result,
          `Auto-zoomed 1:1 close-up around your missed click (${Math.round(s.x)},${Math.round(s.y)}) is shown next with a RED CROSSHAIR (LAST) marking where your click landed (global x:${zr.x0}..${zr.x1}, y:${zr.y0}..${zr.y1}). Use the yellow grid labels to hit the exact target or use click_text.`,
        ]
          .filter(Boolean)
          .join(" ");
        break;
      } catch {}
    }
    if (guard.unverified) break;
  }
  return result;
}
function configured() {
  return Boolean(config.provider || availableKey(config, providerEnv));
}
function connect() {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (mode === "vercel" && !key)
    throw Error(tr("Add your Vercel AI Gateway API key in Settings."));
  if (mode === "deepseek" && !key)
    throw Error(tr("Add your DeepSeek API key in Settings."));
  if (mode === "openrouter" && !key)
    throw Error(tr("Add your OpenRouter API key in Settings."));
  if (mode === "api" && !key)
    throw Error(
      tr("Add an OpenAI API key in Settings for voice and screen requests."),
    );
  const Client = {
    chatgpt: Subscription,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: OpenRouter,
    vercel: Vercel,
    deepseek: DeepSeek,
    custom: CustomGateway,
  }[mode];
  let settled;
  function prepare() {
    if (visibility.park()) {
      tray.setToolTip(voice ? listeningTip() : "大肥鱼语音助手 · 执行中");
      settled = delay(55);
    }
  }
  return (live = new Client(key, {
    prepare,
    provider: mode,
    model: modelSettings(config, providerEnv)[mode],
    thinkingLevel: config.thinkingLevel || "medium",
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    speed: config.speed,
    selected: (model) => ui("model", model),
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [languageInstructions(config.language), config.preferences]
      .filter(Boolean)
      .join("\n"),
    cancel,
    shortcuts,
    observe: (frame, share = true) =>
      guard.observe(frame, share && config.shareControls === true),
    point: (text) => guard.point(text, config.language),
    numbers: (text) => {
      const command = numberCommand(text, numbers.active);
      if (command !== undefined) return navigate(command);
      numbers.clear();
    },
    act: (steps, localOnly) =>
      act(steps, !!localOnly && !steps.some((s) => needsReview(s))),
    done: finish,
    log: (tag, msg) => logApp(tag, msg),
    interceptHabit,
    habitsPrompt: (userText) => {
      const parts = [];
      const apps = loadPortableConfig()?.myApps;
      if (Array.isArray(apps) && apps.length) {
        parts.push(
          "User's common installed apps (for nicknames/translations, pass the exact app name to open/focus_window): " +
            apps.slice(0, 20).join(", "),
        );
      }
      const h = habitStore.relevantPrompt(userText);
      if (h) parts.push(h);
      return parts.join("\n");
    },
    isStandby: () => wakeEnabled && wakeStandby,
    preview: () => visibility?.restore(),
    error: (message) => {
      stop(message);
      if (
        mode === "chatgpt" &&
        /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
          message,
        )
      )
        ui("reconnect");
    },
    status: (text) => {
      if (text === "Listening…") {
        armWakeSleep(12000);
        ui("petState", "listening");
        status(text);
        return;
      }
      if (text === "Transcribing locally…") ui("chimeDone");
      busy = true;
      clearWakeTimer();
      ui("busy", true);
      ui("petState", "thinking");
      watchEscape();
      status(text);
    },
    frame: async (background = false) => {
      if (pendingZoom) {
        const z = pendingZoom;
        pendingZoom = null;
        return z;
      }
      const token = epoch;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) prepare();
      await settled;
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      const petWasShown = pet && !pet.isDestroyed() && pet.isVisible();
      if (petWasShown && background !== true) pet.setOpacity(0.15);
      const frame =
        (background !== true && guard.takeFrame()) || (await media("frame"));
      if (petWasShown && background !== true && executing !== epoch)
        pet.setOpacity(1);
      return token === epoch && count === reviewCount() && !reviewing()
        ? frame
        : "";
    },
    arm,
  }));
}
ipcMain.handle("settings", settings);
setupHandler("localModels", (_, id) => discover(id));
setupHandler("localSetup", () => localSetup());
setupHandler("localGuide", () =>
  shell.openExternal(
    "https://github.com/saadkamal/opensky/blob/main/docs/local.md",
  ),
);
setupHandler("getKey", (_, id) => {
  if (id === "vercel")
    return shell.openExternal(
      "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
    );
  if (id === "deepseek")
    return shell.openExternal("https://platform.deepseek.com/api_keys");
  if (id === "gemini")
    return shell.openExternal("https://aistudio.google.com/apikey");
  if (id === "routerlive" || id === "openrouter")
    return shell.openExternal("https://openrouter.ai/settings/keys");
  if (id === "api")
    return shell.openExternal("https://platform.openai.com/api-keys");
});
setupHandler("save", (_, prefs) => {
  const next = saveConfig(config, prefs, safeStorage, providerEnv);
  if (prefs.provider === "openrouter") {
    const entry = routerList?.find((m) => m.id === prefs.model);
    next.routerAudio = entry?.audio ?? prefs.model === defaults.openrouter;
    if (!next.routerAudio) next.autoListen = false;
  }
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  stop();
  return settings();
});
ipcMain.on("resize", (event, height, settings) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(height) ||
    typeof settings !== "boolean"
  )
    return;
  showingSettings = settings;
  position(height);
});
ipcMain.on("stop", (_, message) => stop(typeof message === "string" ? message : ""));
ipcMain.on("hide", () => {
  if (!wakeEnabled) stop();
  if (!bar.isDestroyed()) bar.hide();
});
ipcMain.on("audio", (_, bytes) => {
  if (!voice || reviewing()) return;
  if (wakeStandby) {
    kwsChunks.push(Buffer.from(bytes));
    if (kwsChunks.length >= 10) {
      flushKws();
    }
    return;
  }
  if (busy) return;
  live?.audio(bytes);
});
ipcMain.handle("voice", async (_, automatic = false, standbyMode = false, keepWake = false) => {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  const requested = epoch;
  if (
    (["studio", "ollama", "vercel", "deepseek", "custom"].includes(
      provider(),
    ) ||
      (provider() === "chatgpt" && config.localVoice)) &&
    !whisperLanguage(config.language)
  )
    throw Error(
      "Whisper cannot transcribe this language. Use text or change your connection or language.",
    );
  if (provider() === "api" && !apiKey())
    throw Error("Add an OpenAI API key in Settings first.");
  if (mac)
    await requestMicrophone(
      systemPreferences,
      automatic ? null : openMicrophone,
    );
  if (requested !== epoch) return;
  let client;
  try {
    client = connect();
  } catch (e) {
    if (provider() === "chatgpt") ui("reconnect");
    throw e;
  }
  if (requested !== epoch) return;
  if (!client.speech?.recognize) numbers.clear();
  if (client.voiceReady) {
    watchEscape();
    ui("busy", true);
    status(
      provider() === "chatgpt" && !config.localVoice
        ? tr("Connecting to ChatGPT…")
        : liveModels[provider()]
          ? tr("Connecting to Gemini Live…")
          : provider() === "openrouter"
            ? tr("Preparing OpenRouter…")
            : provider() === "minicpm"
              ? tr("Loading MiniCPM Live…")
              : tr("Checking local Whisper…"),
    );
    await client.voiceReady();
  }
  if (requested !== epoch) return;
  try {
    await release();
  } catch (e) {
    // Stop closes the GNOME session that release() was waiting for.
    if (requested === epoch) throw e;
  }
  if (requested !== epoch) return;
  voice = true;
  currentVoiceRate = client.rate || 24000;
  wakeEnabled = !!standbyMode || !!keepWake;
  wakeStandby = !!standbyMode;
  clearWakeTimer();
  kwsChunks = [];
  ui("busy", false);
  tray.setToolTip(listeningTip());
  watchEscape();
  if (standbyMode) {
    globalShortcut.unregister("Escape");
    helperPost("/kws/reset", {}).catch(() => {});
    fetch(`http://127.0.0.1:${process.env.OPENSKY_WHISPER_PORT || "8178"}/wakewords`)
      .then((r) => r.json())
      .then((d) => d?.words && refreshWakeWord(d.words))
      .catch(() => {});
    ui("petState", "standby");
    status(`待机中 · 喊「${primaryWakeWord}」唤醒`);
  } else {
    ui("petState", "listening");
    status(tr("Listening…"));
    if (wakeEnabled) armWakeSleep(12000);
  }
  return { capture: !compositor, rate: client.rate || 24000 };
});
// Prepare the local CLI during typing. No microphone, frames or prompt are sent.
ipcMain.on("warm", () => {
  if (
    waylandOnly ||
    !configured() ||
    provider() !== "chatgpt" ||
    live ||
    busy ||
    voice
  )
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
        if (
          /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
            message,
          )
        )
          ui("reconnect");
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch (e) {
    if (/Codex CLI/.test(e.message)) ui("reconnect");
  }
});
// Only direct bar submissions can run these commands. Never fall through
// to model requests, numbered controls or the normal desktop driver.
async function waylandCommand(event, input) {
  if (!bar?.isFocused() || event.sender !== bar.webContents) return;
  const step = shortcuts.match(input, config.language);
  if (!["scroll", "copy_region", "open", "label"].includes(step?.action))
    return status(tr(localOnlyMessage));
  cancel();
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    validate([step]);
    if (step.action === "open" || step.action === "label") {
      bar.hide();
      if (step.action === "open") await openProgram(step.text);
      else mark(step);
    } else {
      if (previous?.error) throw previous.error;
      if (!previous) throw Error("Focus a window before opening Opensky.");
      await wayland.send(step, previous, guard.signal, () => {
        if (!bar.isFocused() || !previous)
          throw Error("Paused · The target changed. Ask again.");
        bar.hide();
      });
    }
    if (token !== epoch) return;
    shortcuts.completed(step);
    finish(tr(step.action === "copy_region" ? "Screenshot copied" : "Done"));
  } catch (e) {
    if (token === epoch) stop(tr(e.message));
  }
}
async function runTextCommand(input, event = null) {
  let clean = String(input || "").trim();
  if (!clean) return;
  if (waylandOnly && event) return waylandCommand(event, clean);
  if (/^(查一下?|查看|看看)?(余额|花费|今天花了多少|账单|剩余额度)/.test(clean)) {
    showBalance().catch((e) => status(e.message));
    return;
  }
  const hres = await interceptHabit(clean);
  if (hres?.handled) {
    finish(hres.message || "已完成");
    return;
  }
  if (hres?.rewrite) clean = hres.rewrite;
  const command = numberCommand(clean, numbers.active);
  if (command === undefined) numbers.clear();
  const step =
    command === undefined
      ? shortcuts.match(clean, config.language)
      : { action: "numbers", command };
  const target = !step && pointTarget(clean, config.language);
  if (!step && !configured() && !target) {
    if (IS_PORTABLE) openWizardFn?.();
    else ui("setup", clean);
    return;
  }
  if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    if (command === undefined || !compositor) await release();
    if (token !== epoch) return;

    let localDone = false;
    if (step) {
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      try {
        const result =
          step.action === "numbers"
            ? await navigate(step.command)
            : await act([step], true);
        if (token === epoch) {
          shortcuts.completed(step);
          finish(result || tr("Done"));
        }
        localDone = true;
      } catch (localErr) {
        if (
          ![
            "open",
            "close_window",
            "focus_window",
            "maximize_window",
            "minimize_window",
          ].includes(step.action) ||
          !configured() ||
          token !== epoch
        ) {
          throw localErr;
        }
        logApp("INFO", `local ${step.action} fallback to LLM: ${localErr?.message || localErr}`);
      }
    }
    if (!localDone) {
      if (target) {
        arm();
        status(tr("Looking…"));
      }
      if (await guard.point(clean, config.language)) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      if (!configured()) {
        finish(tr("Couldn’t match a control in the active window."));
        if (IS_PORTABLE) openWizardFn?.();
        else ui("setup", clean);
        return;
      }
      const client = connect();
      const request = client.ask(clean);
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) client.fail(e.message);
      });
    }
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
}
ipcMain.on("command", async (event, input) => {
  await runTextCommand(input, event);
});
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  numbers.clear();
  guard.reset();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  updates.schedule(false);
  try {
    driver.unpin?.();
  } catch {}
  driver.close?.();
  live?.close();
  live = null;
  auth?.close();
  auth = null;
  if (helperProc) {
    try {
      helperProc.stdin?.end();
      helperProc.kill();
    } catch {}
    helperProc = null;
  }
}
if (relaunch) {
  app.relaunch({
    // An AppImage unmounts its own executable when it exits.
    execPath: process.env.APPIMAGE || process.execPath,
    args: [...process.argv.slice(1), "--ozone-platform=x11"],
  });
  app.exit();
} else if (
  !app.requestSingleInstanceLock({ waylandOnly }) ||
  process.argv.includes("--stop")
)
  app.quit();
else
  app.whenReady().then(async () => {
    await startManagedHelper();
    startedAtLogin = login.launchedAtLogin();
    locale = language(app.getPreferredSystemLanguages()[0] || app.getLocale());
    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (driver.gnome) {
      const file = path.join(app.getPath("userData"), "gnome-session");
      driver.portal.token = {
        load: () => {
          try {
            return fs.readFileSync(file, "utf8");
          } catch {
            return null;
          }
        },
        save: (token) => fs.writeFileSync(file, token, { mode: 0o600 }),
      };
      // GNOME has its own stop button. Stop listening too, not just sharing.
      driver.portal.ended = (message) => {
        if (busy || voice) stop(message);
      };
    }
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object")
          config = waylandOnly ? { language: saved.language } : saved;
      } catch {
        console.warn("Could not read preferences. Using defaults.");
      }
    }
    const applyPortableConfig = (pcfg) => {
      if (!pcfg || !pcfg.apiKey) return;
      config.models = { ...(config.models || {}) };
      if (pcfg.preset === "deepseek") {
        providerEnv.DEEPSEEK_API_KEY = pcfg.apiKey;
        config.provider = "deepseek";
        config.models.deepseek = pcfg.model || "deepseek-flash";
      } else {
        const base = (pcfg.baseUrl || "https://dashscope.aliyuncs.com/compatible-mode/v1").trim();
        providerEnv.OPENSKY_CUSTOM_API_KEY = pcfg.apiKey;
        providerEnv.OPENSKY_CUSTOM_BASE_URL = base;
        config.provider = "custom";
        config.customBaseUrl = base;
        config.models.custom = pcfg.model || "qwen3.8-flash";
      }
      if (pcfg.proxy) {
        process.env.HTTP_PROXY = pcfg.proxy;
        process.env.HTTPS_PROXY = pcfg.proxy;
      } else {
        delete process.env.HTTP_PROXY;
        delete process.env.HTTPS_PROXY;
      }
      config.onboarded = true;
      config.language = "zh-Hans";
      config.slow = true;
      config.shareControls = true;
      config.pointerMode = "controller";
      config.autoStandby = pcfg.autoStandby !== false;
      config.thinkingLevel = ["low", "medium", "high"].includes(pcfg.thinkingLevel)
        ? pcfg.thinkingLevel
        : "medium";
      if (pcfg.petSize) config.petSize = Number(pcfg.petSize) || 260;
      else if (!config.petSize) config.petSize = 260;
      if (pcfg.petSkin) config.petSkin = pcfg.petSkin;
      try {
        fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      } catch {}
    };
    const initialPortable = loadPortableConfig();
    if (initialPortable?.apiKey) applyPortableConfig(initialPortable);
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (waylandOnly || req.frame !== bar.webContents.mainFrame)
          return callback({});
        const token = epoch;
        const selected = driver.gnome && driver.portal.bounds;
        if (driver.gnome && !selected) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          if (token !== epoch) return callback({});
          if (driver.gnome) {
            const source =
              selected === driver.portal.bounds &&
              portalSource(sources, screen.getAllDisplays(), selected);
            return callback(source ? { video: source } : {});
          }
          const prim = primary();
          const allDisplays = screen.getAllDisplays();
          const primIdx = allDisplays.findIndex((d) => d.id === prim.id);
          let video = sources.find((s) => s.display_id === String(prim.id));
          if (!video && primIdx >= 0 && sources.length === allDisplays.length) {
            video = sources[primIdx];
          }
          if (!video) {
            video =
              sources.find((s) => /screen\s*1|屏幕\s*1|entire/i.test(s.name || "")) ||
              sources[0] ||
              null;
            logApp("INFO", "display fallback:", {
              primaryId: prim.id,
              primaryIdx: primIdx,
              sources: sources.map((s) => ({ id: s.id, display_id: s.display_id, name: s.name })),
              picked: video?.name || null,
            });
          }
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    // GNOME forgets skipTaskbar when a window hides, then announces that it
    // “is ready” each time it returns. A toolbar never gets that notification.
    const type = driver.gnome ? { type: "toolbar" } : {};
    overlay = windowFor("overlay", {
      focusable: false,
      ...type,
      ...primary().bounds,
    });
    overlay.setIgnoreMouseEvents(true);
    if (process.platform === "win32") {
      try {
        overlay.setContentProtection(true);
        const needed = !driver.leftOut?.(overlay.getNativeWindowHandle());
        if (needed) overlay.setContentProtection(false);
        const isOverlayShowing = () =>
          pointing || (overlay && !overlay.isDestroyed() && overlay.isVisible());
        unseen = new Unseen({ win: overlay, needed, showing: isOverlayShowing });
      } catch {
        const isOverlayShowing = () =>
          pointing || (overlay && !overlay.isDestroyed() && overlay.isVisible());
        unseen = new Unseen({ win: overlay, needed: true, showing: isOverlayShowing });
      }
    }
    bar = windowFor("bar", {
      ...compact,
      ...(mac ? { type: "panel" } : type),
    });
    if (IS_PORTABLE) {
      bar.show = () => {};
      bar.showInactive = () => {};
      bar.hide();
      bar.webContents.on("console-message", (_, level, msg, line, src) => {
        if (level >= 2) logApp("BAR_ERR", `${msg} (${path.basename(src || "")}:${line})`);
      });
    }
    const wa = primary().workArea;
    let petSize = Number(config.petSize) || 240;
    let petInputOpen = false;
    let petMenuOpen = false;
    const petBoundsFor = (sz, anchorRightBottom = false) => {
      const w = Math.max(sz + 44, 296);
      const h = sz + 116;
      if (!anchorRightBottom && pet && !pet.isDestroyed()) {
        const cur = pet.getBounds();
        return {
          x: Math.round(cur.x + cur.width - w),
          y: Math.round(cur.y + cur.height - h),
          width: w,
          height: h,
        };
      }
      return {
        x: wa.x + wa.width - w - 16,
        y: wa.y + wa.height - h - 10,
        width: w,
        height: h,
      };
    };
    const applyPetSize = (sz) => {
      petSize = sz;
      config.petSize = sz;
      savePortableMeta({ petSize: sz });
      try {
        fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      } catch {}
      if (pet && !pet.isDestroyed()) {
        pet.setBounds(petBoundsFor(sz, false));
        pet.webContents.send("pet", { type: "size", size: sz });
      }
    };
    const SKIN_EXTS = [".webm", ".mp4", ".gif", ".webp", ".png", ".jpg", ".jpeg"];
    const STATE_FILE_MAP = {
      idle: ["sleep", "idle"],
      standby: ["idle", "standby"],
      wake: ["wake"],
      listening: ["listen", "listening"],
      thinking: ["think", "thinking"],
      working: ["work", "working"],
      done: ["done"],
      drag: ["drag"],
      balance_rich: ["balance_rich"],
      balance_ok: ["balance_ok"],
      balance_low: ["balance_low"],
    };
    const buildFolderSkin = (id, name, dirPath) => {
      let files = [];
      try {
        files = fs.readdirSync(dirPath).filter((f) => SKIN_EXTS.includes(path.extname(f).toLowerCase()));
      } catch {
        return null;
      }
      if (!files.length) return null;
      const byBase = new Map();
      for (const f of files) {
        const base = path.basename(f, path.extname(f)).toLowerCase();
        if (!byBase.has(base)) byBase.set(base, pathToFileURL(path.join(dirPath, f)).href);
      }
      const fallback = byBase.get("idle") || byBase.get("standby") || byBase.get("sleep") || pathToFileURL(path.join(dirPath, files[0])).href;
      const states = {};
      for (const [st, names] of Object.entries(STATE_FILE_MAP)) {
        let hit = null;
        for (const n of names) {
          if (byBase.has(n)) {
            hit = byBase.get(n);
            break;
          }
        }
        states[st] = hit || fallback;
      }
      const idleFun = files
        .filter((f) => /^idle_/i.test(f))
        .map((f) => pathToFileURL(path.join(dirPath, f)).href);
      return { id, name, states, idleFun };
    };
    const buildSingleFileSkin = (id, name, filePath) => {
      const url = pathToFileURL(filePath).href;
      const states = {};
      for (const st of Object.keys(STATE_FILE_MAP)) states[st] = url;
      return { id, name, states, idleFun: [] };
    };
    const discoverPetSkins = () => {
      const list = [];
      const seen = new Set();
      const builtinDir = path.join(__dirname, "../pet-skins/dafeiyu");
      const builtin = buildFolderSkin("builtin:dafeiyu", "大肥鱼（内置）", builtinDir);
      if (builtin) {
        list.push(builtin);
        seen.add(builtin.id);
      }
      const scanDir = (rootDir, prefix) => {
        if (!rootDir || !fs.existsSync(rootDir)) return;
        let entries = [];
        try {
          entries = fs.readdirSync(rootDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          if (ent.name.startsWith(".")) continue;
          const full = path.join(rootDir, ent.name);
          if (ent.isDirectory()) {
            const id = `${prefix}:dir:${ent.name}`;
            if (seen.has(id)) continue;
            const sk = buildFolderSkin(id, ent.name, full);
            if (sk) {
              list.push(sk);
              seen.add(id);
            }
          } else if (ent.isFile() && SKIN_EXTS.includes(path.extname(ent.name).toLowerCase())) {
            const id = `${prefix}:file:${ent.name}`;
            if (seen.has(id)) continue;
            const name = path.basename(ent.name, path.extname(ent.name));
            list.push(buildSingleFileSkin(id, name, full));
            seen.add(id);
          }
        }
      };
      scanDir(USER_SKINS_DIR, "user");
      if (ROOT_SKINS_DIR && ROOT_SKINS_DIR !== USER_SKINS_DIR) scanDir(ROOT_SKINS_DIR, "root");
      return list;
    };
    const resolveActiveSkin = () => {
      const skins = discoverPetSkins();
      const targetId = config.petSkin || loadPortableConfig()?.petSkin || "builtin:dafeiyu";
      return skins.find((s) => s.id === targetId) || skins[0] || null;
    };
    const selectPetSkin = (skinId, toast = "") => {
      const skins = discoverPetSkins();
      const picked = skins.find((s) => s.id === skinId) || skins[0];
      if (!picked) return;
      config.petSkin = picked.id;
      savePortableMeta({ petSkin: picked.id });
      try {
        fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      } catch {}
      if (pet && !pet.isDestroyed()) {
        pet.webContents.send("pet", {
          type: "skin",
          skin: picked,
          toast: toast || `已切换形象：${picked.name}`,
        });
      }
    };
    const importPetSkinFile = async () => {
      const res = await dialog.showOpenDialog({
        title: "选择桌宠形象（图片 / GIF / 透明 WebM）",
        properties: ["openFile"],
        filters: [
          { name: "桌宠素材 (PNG/GIF/WebP/WebM/MP4)", extensions: ["png", "gif", "webp", "webm", "mp4", "jpg", "jpeg"] },
        ],
      });
      if (res.canceled || !res.filePaths?.[0]) return;
      const src = res.filePaths[0];
      const base = path.basename(src);
      fs.mkdirSync(USER_SKINS_DIR, { recursive: true });
      const dst = path.join(USER_SKINS_DIR, base);
      fs.copyFileSync(src, dst);
      selectPetSkin(`user:file:${base}`, `已导入并切换：${path.basename(base, path.extname(base))}`);
    };
    const importPetSkinFolder = async () => {
      const res = await dialog.showOpenDialog({
        title: "选择多状态桌宠角色文件夹（含 idle/listen/work 等素材）",
        properties: ["openDirectory"],
      });
      if (res.canceled || !res.filePaths?.[0]) return;
      const srcDir = res.filePaths[0];
      const folderName = path.basename(srcDir);
      const dstDir = path.join(USER_SKINS_DIR, folderName);
      fs.mkdirSync(USER_SKINS_DIR, { recursive: true });
      fs.cpSync(srcDir, dstDir, { recursive: true, force: true });
      selectPetSkin(`user:dir:${folderName}`, `已导入角色包：${folderName}`);
    };
    pet = windowFor("pet", {
      ...petBoundsFor(petSize, true),
      focusable: false,
      ...(mac ? { type: "panel" } : type),
    });
    const closePetInput = (restoreFocus = true) => {
      if (!petInputOpen) return;
      petInputOpen = false;
      if (pet && !pet.isDestroyed()) {
        pet.webContents.send("pet", { type: "input", open: false });
        pet.blur();
        pet.setFocusable(false);
      }
      if (restoreFocus && previous) {
        try {
          driver.focus?.(previous);
        } catch {}
      }
    };
    const openPetInput = () => {
      if (!pet || pet.isDestroyed()) return;
      if (IS_PORTABLE && !loadPortableConfig()?.apiKey) {
        openWizard();
        return;
      }
      if (!petInputOpen) previous = driver.active?.();
      petInputOpen = true;
      if (!pet.isVisible()) pet.showInactive();
      pet.setFocusable(true);
      pet.focus();
      pet.webContents.send("pet", { type: "input", open: true });
    };
    const togglePetInput = () => {
      if (petInputOpen) closePetInput(true);
      else openPetInput();
    };
    openPetInputFn = openPetInput;
    pet.on("blur", () => {
      if (petInputOpen && !petMenuOpen) closePetInput(false);
    });
    pet.webContents.on("did-finish-load", () => {
      pet.webContents.send("pet", { type: "size", size: petSize });
      pet.webContents.send("pet", { type: "wakeWord", word: primaryWakeWord });
      const sk = resolveActiveSkin();
      if (sk) pet.webContents.send("pet", { type: "skin", skin: sk });
    });
    if (IS_PORTABLE) {
      pet.webContents.on("console-message", (_, level, msg, line, src) => {
        if (level >= 2) logApp("PET_ERR", `${msg} (${path.basename(src || "")}:${line})`);
      });
    }
    ipcMain.handle("petSkin", () => resolveActiveSkin());
    ipcMain.on("petSubmit", (_, text) => {
      closePetInput(true);
      setTimeout(() => {
        runTextCommand(text);
      }, 60);
    });
    ipcMain.on("petInputClose", () => closePetInput(true));
    ipcMain.on("petMove", (_, dx, dy) => {
      if (!pet || pet.isDestroyed()) return;
      const b = pet.getBounds();
      pet.setBounds({
        x: Math.round(b.x + dx),
        y: Math.round(b.y + dy),
        width: b.width,
        height: b.height,
      });
    });
    const wakeNow = () => {
      if (!voice || !wakeEnabled) return;
      wakeStandby = false;
      kwsChunks = [];
      live?.speech?.reset?.();
      if (pet && !pet.isDestroyed() && !pet.isVisible()) pet.showInactive();
      watchEscape();
      ui("chime");
      ui("petState", "listening");
      status("我在听 · 请说指令…");
      armWakeSleep(12000);
    };
    const toggleDirectVoice = () => {
      if (voice && wakeEnabled) {
        if (wakeStandby) wakeNow();
        else {
          cancel();
          enterWakeStandby();
        }
      } else if (voice) {
        stop("已临时闭麦");
      } else {
        const keepWake = config.autoStandby !== false;
        bar.webContents.executeJavaScript(`window.__toggleVoice?.(false, ${keepWake})`, true);
      }
    };
    const toggleWakeVoice = () => {
      if (voice && wakeEnabled) {
        stop("已临时闭麦（按 Alt+W 恢复待机）");
      } else {
        if (voice) stop();
        bar.webContents.executeJavaScript("window.__toggleVoice?.(true, true)", true);
      }
    };
    const toggleAutoStandby = () => {
      config.autoStandby = config.autoStandby === false ? true : false;
      savePortableMeta({ autoStandby: config.autoStandby });
      try {
        fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      } catch {}
    };
    let autoStandbyRunning = false;
    const autoStartStandby = async () => {
      if (autoStandbyRunning || !config.onboarded || config.autoStandby === false) return;
      autoStandbyRunning = true;
      try {
        const port = process.env.OPENSKY_WHISPER_PORT || "8178";
        for (let i = 0; i < 80; i++) {
          if (voice || !bar || bar.isDestroyed()) return;
          try {
            const [prefsOk, helperRes] = await Promise.all([
              bar.webContents.executeJavaScript("typeof prefs !== 'undefined' && !!prefs?.onboarded"),
              fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })
                .then((r) => r.ok)
                .catch(() => false),
            ]);
            if (prefsOk && helperRes) {
              if (!voice && config.autoStandby !== false) {
                logApp("INFO", "autoStartStandby entering standby on port", port);
                bar.webContents.executeJavaScript("window.__toggleVoice?.(true, true)", true);
              }
              return;
            }
          } catch {}
          await delay(300);
        }
        logApp("WARN", "autoStartStandby timed out waiting for helper/prefs");
      } finally {
        autoStandbyRunning = false;
      }
    };
    const togglePetVisible = () => {
      if (!pet || pet.isDestroyed()) return;
      if (pet.isVisible()) pet.hide();
      else pet.showInactive();
    };
    const openWizard = (tab = "api") => {
      const targetTab = typeof tab === "string" ? tab : "api";
      if (wizardWin && !wizardWin.isDestroyed()) {
        wizardWin.show();
        wizardWin.focus();
        wizardWin.webContents.executeJavaScript(`window.__selectWizardTab?.(${JSON.stringify(targetTab)})`, true).catch(() => {});
        return;
      }
      wizardWin = new BrowserWindow({
        width: 610,
        height: 670,
        minWidth: 520,
        minHeight: 540,
        resizable: true,
        title: "大肥鱼语音助手 · 设置与配置",
        autoHideMenuBar: true,
        backgroundColor: "#0f172a",
        webPreferences: {
          preload: path.join(__dirname, "preload.js"),
          sandbox: true,
          contextIsolation: true,
        },
      });
      wizardWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      wizardWin.loadFile(path.join(__dirname, "wizard.html"), { query: { tab: targetTab } });
      if (IS_PORTABLE) {
        wizardWin.webContents.on("console-message", (_, level, msg, line, src) => {
          if (level >= 2) logApp("WIZ_ERR", `${msg} (${path.basename(src || "")}:${line})`);
        });
      }
      wizardWin.on("closed", () => {
        wizardWin = null;
      });
    };
    openWizardFn = openWizard;
    ipcMain.handle("wizardLoad", () => {
      const pcfg = loadPortableConfig() || {};
      let words = ["大肥鱼", "小爱"];
      if (fs.existsSync(PORTABLE_WAKE_PATH)) {
        const list = fs
          .readFileSync(PORTABLE_WAKE_PATH, "utf8")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith("#"));
        if (list.length) words = list;
      }
      return { ...pcfg, wakeWords: words, autoStart: isAutoStartEnabled() };
    });
    ipcMain.handle("wizardOpenUrl", (_, url) => {
      if (typeof url === "string" && /^https:\/\//i.test(url)) {
        return shell.openExternal(url);
      }
    });
    ipcMain.handle("wizardScanApps", () => scanInstalledApps());
    ipcMain.handle("habitList", () => ({
      habits: habitStore.list(),
      autoExtract: habitStore.data.autoExtract !== false,
      recentCount: habitStore.data.recent.length,
      sinceExtract: habitStore.data.sinceExtract || 0,
      ...habitStore.modelConfig(),
    }));
    ipcMain.handle("habitAdd", (_, item) => {
      const saved = habitStore.add({ ...item, source: "manual" });
      return { ok: !!saved, habit: saved, habits: habitStore.list() };
    });
    const waitHelperReady = async () => {
      const port = process.env.OPENSKY_WHISPER_PORT || "8178";
      for (let i = 0; i < 20; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
          if (r.ok) return;
        } catch {}
        await delay(300);
      }
    };
    ipcMain.handle("habitParse", async (_, payload) => {
      const text = String(payload?.text || "").trim();
      if (!text) return { ok: false, error: "请先输入一句话描述" };
      await waitHelperReady();
      const res = await helperPost("/habits/parse", {
        text,
        ...habitStore.modelConfig(),
        ...(payload?.modelConfig || {}),
        ...(payload?.visionDraft ? { visionDraft: payload.visionDraft } : {}),
      }, 35000);
      if (!res?.ok || !res.habit) return { ok: false, error: res?.error || "解析失败" };
      const saved = habitStore.add({ ...res.habit, source: "manual" });
      if (!saved) return { ok: false, error: habitStore.lastError || "未能提取出有效习惯，请换种清晰表述" };
      logApp("HABIT", "parsed & saved:", JSON.stringify(saved));
      return { ok: true, habit: saved, habits: habitStore.list(), model: res.model || "" };
    });
    ipcMain.handle("habitSaveModel", (_, cfg) => {
      habitStore.setModelConfig(cfg || {});
      return { ok: true, ...habitStore.modelConfig() };
    });
    ipcMain.handle("habitTest", async (_, cfg) => {
      await waitHelperReady();
      return helperPost("/habits/test", {
        ...habitStore.modelConfig(),
        ...(cfg || {}),
      }, 35000);
    });
    ipcMain.handle("habitRemove", (_, id) => {
      habitStore.remove(id);
      return { ok: true, habits: habitStore.list() };
    });
    ipcMain.handle("habitClear", () => {
      habitStore.clearAll();
      return { ok: true, habits: [] };
    });
    ipcMain.handle("habitExtract", async (_, extraCfg) => {
      await waitHelperReady();
      return runAutoHabitExtract(true, extraCfg);
    });
    ipcMain.handle("habitAutoToggle", (_, enabled) => {
      habitStore.setAutoExtract(!!enabled);
      return { ok: true, autoExtract: habitStore.data.autoExtract };
    });
    ipcMain.handle("wizardTest", async (_, payload) => {
      await waitHelperReady();
      return helperPost("/test-config", payload, 20000);
    });
    ipcMain.handle("wizardListModels", async (_, payload) => {
      await waitHelperReady();
      return helperPost("/list-models", payload, 15000);
    });
    ipcMain.handle("wizardSave", async (_, payload) => {
      const words = Array.isArray(payload.wakeWords) && payload.wakeWords.length
        ? payload.wakeWords
        : ["大肥鱼", "你好大肥鱼"];
      if (IS_PORTABLE) {
        const prevCfg = loadPortableConfig() || {};
        fs.writeFileSync(
          PORTABLE_CONFIG_PATH,
          JSON.stringify(
            {
              ...prevCfg,
              preset: payload.preset,
              apiKey: payload.apiKey,
              model: payload.model,
              baseUrl: payload.baseUrl,
              proxy: payload.proxy || "",
              savedProxy: payload.proxy || prevCfg.savedProxy || prevCfg.proxy || "",
              shareVisionKey: payload.shareVisionKey !== false,
              asrMode: payload.asrMode || payload.preset,
              asrOverride: payload.asrOverride || "",
              asrApiKey: payload.asrApiKey || "",
              asrBaseUrl: payload.asrBaseUrl || "",
              keysByPreset: payload.keysByPreset || prevCfg.keysByPreset || {},
              modelsByPreset: payload.modelsByPreset || prevCfg.modelsByPreset || {},
              asrKeysByMode: payload.asrKeysByMode || prevCfg.asrKeysByMode || {},
              myApps: Array.isArray(payload.myApps) ? payload.myApps.slice(0, 20) : (prevCfg.myApps || []),
              appPaths: payload.appPaths && typeof payload.appPaths === "object" ? payload.appPaths : (prevCfg.appPaths || {}),
              autoStandby: payload.autoStandby !== false,
              thinkingLevel: ["low", "medium", "high"].includes(payload.thinkingLevel)
                ? payload.thinkingLevel
                : "medium",
            },
            null,
            2,
          ),
          { mode: 0o600 },
        );
        if (typeof payload.autoStart === "boolean") {
          setAutoStartEnabled(payload.autoStart);
          refreshTrayMenu();
        }
      }
      if (payload.habitModelConfig && typeof payload.habitModelConfig === "object") {
        habitStore.setModelConfig(payload.habitModelConfig);
      }
      fs.writeFileSync(PORTABLE_WAKE_PATH, words.join("\r\n") + "\r\n", "utf8");
      refreshWakeWord(words);
      helperPost("/wakewords", { words }).catch(() => {});
      applyPortableConfig(payload);
      stop();
      if (bar && !bar.isDestroyed()) {
        bar.webContents.executeJavaScript("window.loadSettings?.()", true).catch(() => {});
        bar.reload();
      }
      if (wizardWin && !wizardWin.isDestroyed()) wizardWin.close();
      if (pet && !pet.isDestroyed()) pet.showInactive();
      setTimeout(() => autoStartStandby(), 900);
      return { ok: true };
    });
    ipcMain.on("wizardClose", () => {
      if (wizardWin && !wizardWin.isDestroyed()) wizardWin.close();
      if (pet && !pet.isDestroyed()) pet.showInactive();
    });
    ipcMain.on("openWizard", () => {
      if (bar && !bar.isDestroyed() && bar.isVisible()) bar.hide();
      openWizard();
    });
    ipcMain.on("petAction", (_, action) => {
      if (action === "click") return toggleDirectVoice();
      if (action === "toggleInput" || action === "toggleBar") {
        togglePetInput();
        return;
      }
      if (action === "menu") {
        const allSkins = discoverPetSkins();
        const curSkinId = resolveActiveSkin()?.id || "builtin:dafeiyu";
        const skinItems = allSkins.map((sk) => ({
          label: sk.name,
          type: "radio",
          checked: sk.id === curSkinId,
          click: () => selectPetSkin(sk.id),
        }));
        const menu = Menu.buildFromTemplate([
          {
            label:
              voice && wakeEnabled
                ? "🔇 临时闭麦 / 释放麦克风 (Alt+W)"
                : "🎙️ 恢复语音待机 (Alt+W)",
            click: toggleWakeVoice,
          },
          {
            label:
              voice && wakeEnabled && wakeStandby
                ? "🗣️ 立即聆听（跳过唤醒词 · Alt+Q）"
                : voice && !wakeEnabled
                  ? "⏹ 关闭直接聆听 (Alt+Q)"
                  : "🗣️ 开启直接聆听 (Alt+Q)",
            click: toggleDirectVoice,
          },
          {
            label: petInputOpen
              ? "⌨️ 收起文字输入框 (Ctrl+Space)"
              : "⌨️ 文字输入指令 (Ctrl+Space)",
            click: togglePetInput,
          },
          {
            label: "💰 查余额与今日花费",
            click: () => showBalance().catch((e) => status(e.message)),
          },
          { type: "separator" },
          {
            label: "🎨 更换桌宠形象",
            submenu: [
              ...skinItems,
              { type: "separator" },
              { label: "➕ 导入单张图片 / GIF / 透明动画…", click: () => importPetSkinFile().catch((e) => status(e.message)) },
              { label: "📂 导入多状态角色文件夹…", click: () => importPetSkinFolder().catch((e) => status(e.message)) },
              { label: "📁 打开我的皮肤文件夹", click: () => shell.openPath(USER_SKINS_DIR) },
            ],
          },
          {
            label: "📏 调整桌宠大小",
            submenu: [
              { label: "小 (160px)", type: "radio", checked: petSize === 160, click: () => applyPetSize(160) },
              { label: "中 (220px)", type: "radio", checked: petSize === 220, click: () => applyPetSize(220) },
              { label: "大 · 推荐 2K 屏 (260px)", type: "radio", checked: petSize === 260, click: () => applyPetSize(260) },
              { label: "超大 (320px)", type: "radio", checked: petSize === 320, click: () => applyPetSize(320) },
            ],
          },
          {
            label: "⚙️ API 与模型配置",
            click: () => openWizard("api"),
          },
          {
            label: "💻 常用软件与唤醒偏好",
            click: () => openWizard("prefs"),
          },
          {
            label: "🧠 习惯记忆本（越用越懂你）",
            click: () => openWizard("habits"),
          },
          {
            label: "🛠️ 导出排错日志（脱敏，发给作者排查）",
            click: exportDiagnosticLog,
          },
          {
            label: "💬 QQ 交流群：1137546907（点击复制）",
            click: () => {
              clipboard.writeText("1137546907");
              status("已复制 QQ 交流群号：1137546907");
            },
          },
          { type: "separator" },
          {
            label: "启动时默认常驻待机",
            type: "checkbox",
            checked: config.autoStandby !== false,
            click: toggleAutoStandby,
          },
          {
            label: "开机自动启动",
            type: "checkbox",
            checked: isAutoStartEnabled(),
            click: (item) => {
              const want = !!item.checked;
              const ok = setAutoStartEnabled(want);
              refreshTrayMenu();
              status(
                want
                  ? ok
                    ? "已开启开机自启动"
                    : "开启开机自启动失败（请检查安全软件拦截）"
                  : "已关闭开机自启动",
              );
            },
          },
          { type: "separator" },
          {
            label: "👁️ 隐藏桌宠 (Alt+P 召回)",
            click: () => pet && !pet.isDestroyed() && pet.hide(),
          },
          { label: "❌ 退出大肥鱼助手", click: () => { logApp("EXIT", "quit via pet menu"); app.quit(); } },
        ]);
        petMenuOpen = true;
        if (pet && !pet.isDestroyed()) {
          pet.setFocusable(true);
          pet.focus();
        }
        menu.popup({
          window: pet,
          callback: () => {
            petMenuOpen = false;
            if (pet && !pet.isDestroyed() && !petInputOpen) {
              pet.blur();
              pet.setFocusable(false);
            }
          },
        });
      }
    });
    visibility = new Visibility(bar);
    if (waylandOnly)
      bar.on("blur", () => {
        previous = undefined;
      });
    bar.setBounds(layout.place(primary().workArea, null, compact.height));
    if (process.platform === "win32")
      stopActiveWatch = watchActiveWindow(bar, () => {
        previous = driver.active();
      });
    const toggle = () => {
      if (IS_PORTABLE) {
        togglePetInput();
        return;
      }
      if (bar.isFocused()) {
        if (!wakeEnabled) stop();
        bar.hide();
      } else show();
    };
    // XWayland only sees keys while one of its own windows has focus, so a
    // shortcut registered here would look set up and then do nothing.
    shortcut =
      driver.gnome || waylandOnly
        ? tr("Tray only")
        : globalShortcut.register("Control+Space", toggle)
          ? "Ctrl + Space"
          : globalShortcut.register("Alt+Space", toggle)
            ? "Alt + Space"
            : tr("Tray only");
    globalShortcut.register("Alt+Q", toggleDirectVoice);
    globalShortcut.register("Alt+W", toggleWakeVoice);
    globalShortcut.register("Alt+P", togglePetVisible);
    tray = new Tray(
      nativeImage
        .createFromPath(path.join(__dirname, "../assets/tray.png"))
        .resize({ width: 20, height: 20 }),
    );
    tray.setToolTip("大肥鱼桌面语音助手");
    const refreshTrayMenu = () => {
      if (!tray) return;
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: "🐟 显示/隐藏桌宠 (Alt+P)", click: togglePetVisible },
          { label: "⌨️ 文字输入指令 (Ctrl+Space)", click: togglePetInput },
          { label: "🎙️ 待机 / 临时闭麦切换 (Alt+W)", click: toggleWakeVoice },
          { label: "🗣️ 立即聆听 / 直接对话 (Alt+Q)", click: toggleDirectVoice },
          { label: "💰 查余额与今日花费", click: () => showBalance().catch((e) => status(e.message)) },
          { type: "separator" },
          { label: "⚙️ 打开配置向导（API / 模型 / 唤醒词）", click: openWizard },
          {
            label: "开机自动启动",
            type: "checkbox",
            checked: isAutoStartEnabled(),
            click: (item) => {
              const want = !!item.checked;
              const ok = setAutoStartEnabled(want);
              refreshTrayMenu();
              status(
                want
                  ? ok
                    ? "已开启开机自启动"
                    : "开启开机自启动失败（请检查安全软件拦截）"
                  : "已关闭开机自启动",
              );
            },
          },
          { label: "⏹ 停止当前操作", click: () => stop() },
          {
            label: "💬 QQ 交流群：1137546907（点击复制）",
            click: () => {
              clipboard.writeText("1137546907");
              status("已复制 QQ 交流群号：1137546907");
            },
          },
          { type: "separator" },
          { label: "❌ 退出大肥鱼助手", click: () => { logApp("EXIT", "quit via pet menu"); app.quit(); } },
        ]),
      );
    };
    refreshTrayMenu();
    tray.on("click", togglePetVisible);
    if (!waylandOnly) updates.schedule(config.automaticUpdates);
    // macOS activates the app on its first launch. That must not reveal a
    // login start; a later Dock click still opens the bar.
    app.on("activate", () => {
      if (!startedAtLogin || barReady) show();
    });
    app.on("second-instance", (_, argv, _cwd, data) => {
      if (argv.includes("--stop")) {
        stop();
        if (!bar.isDestroyed()) bar.hide();
      } else if (
        !argv.includes(LOGIN_FLAG) &&
        Boolean(data?.waylandOnly) === waylandOnly
      ) {
        if (IS_PORTABLE) {
          if (!loadPortableConfig()?.apiKey) openWizard();
          else if (pet && !pet.isDestroyed()) pet.showInactive();
        } else {
          show();
        }
      }
    });
    function displayChanged() {
      if (bar.isDestroyed()) return;
      if (busy || reviewing() || numbers.active || numberedEpoch === epoch)
        stop(tr("Display changed. Ask again."));
      position();
    }
    screen.on("display-metrics-changed", displayChanged);
    screen.on("display-removed", displayChanged);
    if (waylandOnly) screen.on("display-added", displayChanged);
    // Guarantee boot routine runs even if ready-to-show fired before listener attachment
    const onBarBoot = () => {
      if (barReady) return;
      barReady = true;
      if (IS_PORTABLE) {
        if (!loadPortableConfig()?.apiKey) {
          if (!startedAtLogin) openWizard();
        } else if (pet && !pet.isDestroyed()) {
          pet.showInactive();
        }
      } else if (!startedAtLogin) {
        if (config.onboarded && pet && !pet.isDestroyed()) {
          pet.showInactive();
        } else {
          show();
        }
      }
      if (!IS_PORTABLE || loadPortableConfig()?.apiKey) {
        if (startedAtLogin) setTimeout(() => autoStartStandby(), 3500);
        else autoStartStandby();
      }
      if (IS_PORTABLE) {
        const prof = captureEnvProfile();
        if (prof) logApp("BOOT", `${prof.os} | displays=${prof.displays.length} | vision=${prof.visionPreset}:${prof.visionModel} | asr=${prof.asrMode} | apps=${prof.detectedApps.join(",")}`);
      }
      console.log(
        "[opensky] boot:",
        provider(),
        modelSettings(config, providerEnv)[provider()],
        "hasKey=" + Boolean(apiKey()),
        "port=" + (process.env.OPENSKY_WHISPER_PORT || "8178"),
      );
    };
    bar.once("ready-to-show", onBarBoot);
    bar.webContents.once("did-finish-load", onBarBoot);
    setTimeout(() => {
      if (!barReady && bar && !bar.isDestroyed() && !bar.webContents.isLoading()) {
        onBarBoot();
      }
    }, 500);
    bar.on("closed", () => {
      logApp("EXIT", "bar window closed");
      cleanup();
      app.quit();
    });
    if (pet && !pet.isDestroyed()) {
      pet.on("closed", () => logApp("EXIT", "pet window closed"));
    }
  });
app.on("render-process-gone", (_, wc, details) => {
  logApp("ERR", `render-process-gone reason=${details?.reason} exitCode=${details?.exitCode} url=${wc?.getURL?.() || ""}`);
});
app.on("child-process-gone", (_, details) => {
  logApp("ERR", `child-process-gone type=${details?.type} reason=${details?.reason} exitCode=${details?.exitCode}`);
});
app.on("window-all-closed", () => {
  logApp("EXIT", "window-all-closed");
});
app.on("before-quit", () => {
  logApp("EXIT", "before-quit");
  try {
    tray?.destroy();
    tray = null;
  } catch {}
});
app.on("will-quit", () => {
  logApp("EXIT", "will-quit");
  try {
    tray?.destroy();
    tray = null;
  } catch {}
  cleanup();
  globalShortcut.unregisterAll();
});
