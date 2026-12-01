import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, protocol, screen, session, shell } from "electron";
import { DEVELOPMENT_CONTENT_SECURITY_POLICY } from "./content-security-policy.js";

const require = createRequire(import.meta.url);
const { createMediaService } = require("./media-service.cjs");

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const APP_SCHEME = "app";
const APP_HOST = "anytoany";
const DEV_SERVER_URL = process.env.ANYTOANY_DEV_SERVER_URL;
const isDevelopment = Boolean(DEV_SERVER_URL);

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app.setName("AnyToAny");
app.setAppUserModelId("studio.halderdigital.anytoany");

let mainWindow;
let mediaService;

const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".wav", "audio/wav"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
]);

function responseNotFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

async function handleAppRequest(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  let requestedPath;

  try {
    const requestUrl = new URL(request.url);
    if (requestUrl.hostname !== APP_HOST) return responseNotFound();
    const pathname = decodeURIComponent(
      requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname,
    );
    const distDirectory = path.resolve(app.getAppPath(), "dist");
    requestedPath = path.resolve(distDirectory, `.${pathname}`);
    const relativePath = path.relative(distDirectory, requestedPath);
    if (
      relativePath === ".." ||
      relativePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativePath)
    ) {
      return responseNotFound();
    }
  } catch {
    return responseNotFound();
  }

  try {
    const [realDistDirectory, realRequestedPath] = await Promise.all([
      realpath(path.resolve(app.getAppPath(), "dist")),
      realpath(requestedPath),
    ]);
    const realRelativePath = path.relative(realDistDirectory, realRequestedPath);
    if (
      realRelativePath === ".." ||
      realRelativePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(realRelativePath)
    ) {
      return responseNotFound();
    }
    const fileInfo = await stat(realRequestedPath);
    if (!fileInfo.isFile()) return responseNotFound();

    const extension = path.extname(realRequestedPath).toLowerCase();
    const headers = {
      "Content-Type": contentTypes.get(extension) ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    };

    if (extension === ".html") {
      headers["Content-Security-Policy"] =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' blob: data: https://cdn.jsdelivr.net https://tessdata.projectnaptha.com; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'";
    }

    if (request.method === "HEAD") return new Response(null, { headers });

    const stream = Readable.toWeb(createReadStream(realRequestedPath));
    return new Response(stream, { headers });
  } catch {
    return responseNotFound();
  }
}

function isAllowedNavigation(targetUrl) {
  try {
    const target = new URL(targetUrl);
    if (isDevelopment) return target.origin === new URL(DEV_SERVER_URL).origin;
    return target.protocol === `${APP_SCHEME}:` && target.hostname === APP_HOST;
  } catch {
    return false;
  }
}

function assertTrustedIpcSender(event) {
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    !isAllowedNavigation(event.senderFrame.url)
  ) {
    throw new Error("This operation is only available to the AnyToAny application window.");
  }
}

function registerTrustedHandler(channel, handler) {
  ipcMain.handle(channel, async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!mediaService && channel !== "desktop:get-runtime-info") {
      throw new Error("The desktop media service is not ready. Restart AnyToAny and try again.");
    }
    return handler(payload);
  });
}

function registerDesktopHandlers() {
  registerTrustedHandler("desktop:get-runtime-info", async () => ({
    version: app.getVersion(),
    platform: process.platform,
    pdfDocumentConversionAvailable: mediaService
      ? await mediaService.hasPdfDocumentEngine()
      : false,
  }));
  registerTrustedHandler("desktop:register-file", (payload) =>
    mediaService.registerFile(payload?.filePath, payload?.name, payload?.size),
  );
  registerTrustedHandler("desktop:unregister-file", (payload) =>
    mediaService.unregisterFile(payload?.sourceId),
  );
  registerTrustedHandler("desktop:create-media-thumbnail", (payload) =>
    mediaService.createThumbnail(payload?.sourceId),
  );
  registerTrustedHandler("desktop:create-output-thumbnail", (payload) =>
    mediaService.createOutputThumbnail(payload?.outputId),
  );
  registerTrustedHandler("desktop:convert-media", (payload) => mediaService.convertMedia(payload));
  registerTrustedHandler("desktop:convert-pdf-document", (payload) =>
    mediaService.convertPdfDocument(payload),
  );
  registerTrustedHandler("desktop:convert-pdf-ocr-document", (payload) =>
    mediaService.convertPdfOcrDocument(payload),
  );
  registerTrustedHandler("desktop:cancel-media", (payload) =>
    mediaService.cancelMedia(payload?.jobId),
  );
  registerTrustedHandler("desktop:reveal-output", (payload) =>
    mediaService.revealOutput(payload?.outputId),
  );
  registerTrustedHandler("desktop:reveal-output-folder", () => mediaService.revealOutputFolder());
}

function installDevelopmentContentSecurityPolicy() {
  const developmentOrigin = new URL(DEV_SERVER_URL).origin;
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: [`${developmentOrigin}/*`] },
    (details, callback) => {
      if (details.resourceType !== "mainFrame") {
        callback({});
        return;
      }
      const responseHeaders = Object.fromEntries(
        Object.entries(details.responseHeaders ?? {}).filter(
          ([name]) => name.toLowerCase() !== "content-security-policy",
        ),
      );
      responseHeaders["Content-Security-Policy"] = [DEVELOPMENT_CONTENT_SECURITY_POLICY];
      callback({ responseHeaders });
    },
  );
}

function createMainWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const windowWidth = Math.max(640, Math.min(1480, workArea.width - 48));
  const windowHeight = Math.max(560, Math.min(980, workArea.height - 48));
  const windowIconPath = app.isPackaged
    ? path.join(process.resourcesPath, "icon.ico")
    : path.join(currentDirectory, "../build/icon.ico");
  mainWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    minWidth: Math.min(1000, windowWidth),
    minHeight: Math.min(720, windowHeight),
    show: false,
    title: "AnyToAny — Halder Digital Studio",
    icon: windowIconPath,
    backgroundColor: "#f6f6f3",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(currentDirectory, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  const restrictNavigation = (event, targetUrl) => {
    if (!isAllowedNavigation(targetUrl)) event.preventDefault();
  };
  mainWindow.webContents.on("will-navigate", restrictNavigation);
  mainWindow.webContents.on("will-redirect", restrictNavigation);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  if (isDevelopment) {
    let documentLoadCount = 0;
    mainWindow.webContents.on("did-navigate", (_event, url) => {
      documentLoadCount += 1;
      console.info(`[AnyToAny] Renderer document load #${documentLoadCount}: ${url}`);
    });
    mainWindow.webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
        if (isMainFrame) {
          console.error(
            `[AnyToAny] Renderer navigation failed (${errorCode}): ${errorDescription} — ${validatedUrl}`,
          );
        }
      },
    );
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
      console.error(
        `[AnyToAny] Renderer process exited: ${details.reason} (code ${details.exitCode})`,
      );
    });
    mainWindow.webContents.on("unresponsive", () => {
      console.error("[AnyToAny] Renderer became unresponsive.");
    });
    mainWindow.webContents.on("responsive", () => {
      console.info("[AnyToAny] Renderer became responsive again.");
    });
    mainWindow.loadURL(DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }

  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  registerDesktopHandlers();

  app.whenReady().then(async () => {
    if (isDevelopment) installDevelopmentContentSecurityPolicy();
    else await protocol.handle(APP_SCHEME, handleAppRequest);
    mediaService = createMediaService({
      app,
      shell,
      sendProgress: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("desktop:media-progress", progress);
        }
      },
    });

    session.defaultSession.on("will-download", (_event, item, webContents) => {
      if (!mainWindow || webContents.id !== mainWindow.webContents.id) return;
      item.setSaveDialogOptions({
        title: "Save converted file",
        defaultPath: item.getFilename(),
      });
    });

    createMainWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on("before-quit", () => {
    mediaService?.dispose();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
