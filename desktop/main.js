import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, protocol, screen, session } from "electron";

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
    const fileInfo = await stat(requestedPath);
    if (!fileInfo.isFile()) return responseNotFound();

    const extension = path.extname(requestedPath).toLowerCase();
    const headers = {
      "Content-Type": contentTypes.get(extension) ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    };

    if (extension === ".html") {
      headers["Content-Security-Policy"] =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' blob: data: https://cdn.jsdelivr.net https://tessdata.projectnaptha.com; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
    }

    if (request.method === "HEAD") return new Response(null, { headers });

    const stream = Readable.toWeb(createReadStream(requestedPath));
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
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedNavigation(targetUrl)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  if (isDevelopment) {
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

  ipcMain.handle("desktop:get-runtime-info", () => ({
    version: app.getVersion(),
    platform: process.platform,
  }));

  app.whenReady().then(async () => {
    if (!isDevelopment) await protocol.handle(APP_SCHEME, handleAppRequest);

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

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
