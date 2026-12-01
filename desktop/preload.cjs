const { contextBridge, ipcRenderer, webUtils } = require("electron");

function invoke(channel, payload) {
  return ipcRenderer.invoke(channel, payload);
}

contextBridge.exposeInMainWorld(
  "anytoanyDesktop",
  Object.freeze({
    isDesktop: true,
    getRuntimeInfo: () => invoke("desktop:get-runtime-info"),
    registerFile: (file) => {
      const filePath = webUtils.getPathForFile(file);
      if (!filePath)
        throw new Error(
          "This file does not have a native filesystem path. Select it from disk again.",
        );
      return invoke("desktop:register-file", {
        filePath,
        name: file.name,
        size: file.size,
      });
    },
    unregisterFile: (sourceId) => invoke("desktop:unregister-file", { sourceId }),
    createMediaThumbnail: (sourceId) => invoke("desktop:create-media-thumbnail", { sourceId }),
    createOutputThumbnail: (outputId) => invoke("desktop:create-output-thumbnail", { outputId }),
    convertMedia: (payload) => invoke("desktop:convert-media", payload),
    convertPdfDocument: (payload) => invoke("desktop:convert-pdf-document", payload),
    convertPdfOcrDocument: (payload) => invoke("desktop:convert-pdf-ocr-document", payload),
    cancelMedia: (jobId) => invoke("desktop:cancel-media", { jobId }),
    revealOutput: (outputId) => invoke("desktop:reveal-output", { outputId }),
    revealOutputFolder: () => invoke("desktop:reveal-output-folder"),
    onMediaProgress: (callback) => {
      if (typeof callback !== "function") throw new TypeError("A progress callback is required.");
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("desktop:media-progress", listener);
      return () => ipcRenderer.removeListener("desktop:media-progress", listener);
    },
  }),
);
