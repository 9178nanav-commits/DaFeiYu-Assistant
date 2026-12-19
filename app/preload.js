const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("sky", {
  on: (name, fn) => {
    if (["ui", "mark", "clear", "pet"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "resize",
        "stop",
        "hide",
        "result",
        "audio",
        "command",
        "warm",
        "petAction",
        "petMove",
        "petSubmit",
        "petInputClose",
        "wizardClose",
        "openWizard",
      ].includes(name)
    )
      ipc.send(name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "voice",
        "save",
        "settings",
        "petSkin",
        "checkUpdates",
        "automaticUpdates",
        "startAtLogin",
        "pointerMode",
        "account",
        "routerModels",
        "gatewayModels",
        "localModels",
        "localSetup",
        "localGuide",
        "permissions",
        "testScreen",
        "getKey",
        "wizardLoad",
        "wizardSave",
        "wizardTest",
        "wizardListModels",
        "wizardOpenUrl",
        "wizardScanApps",
        "habitList",
        "habitAdd",
        "habitRemove",
        "habitClear",
        "habitExtract",
        "habitAutoToggle",
        "habitParse",
        "habitSaveModel",
        "habitTest",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
