const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("anytoanyDesktop", Object.freeze({
  isDesktop: true,
  getRuntimeInfo: () => ipcRenderer.invoke("desktop:get-runtime-info")
}));
