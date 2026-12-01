import type { BrowserImageFormatCapability } from "./browser-catalog.js";
import {
  registerBrowserConversionEngineCleanup,
  runBrowserConversionTask,
} from "./conversion-queue.js";

export interface BrowserConvertOptions {
  quality: number;
  width?: number;
  height?: number;
  compression: boolean;
  metadata: "preserve" | "strip";
}

export interface BrowserConversionResult {
  fileName: string;
  mimeType: string;
  blob: Blob;
  sourceBytes: number;
  outputBytes: number;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: BrowserConversionResult;
  formats?: BrowserImageFormatCapability[];
  error?: string;
}

interface PendingTask {
  resolve: (response: WorkerResponse) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let nextId = 1;
let workerGeneration = 0;
let imageFormatsPromise: Promise<BrowserImageFormatCapability[]> | null = null;
const pending = new Map<number, PendingTask>();

const IMAGE_FORMAT_CACHE_KEY = "anytoany:image-formats:v1";
const IMAGE_FORMAT_CACHE_VERSION = 1;
const IMAGE_FORMAT_CACHE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function isCachedImageFormat(value: unknown): value is BrowserImageFormatCapability {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const format = value as Record<string, unknown>;
  return (
    typeof format.format === "string" &&
    typeof format.moduleFormat === "string" &&
    typeof format.label === "string" &&
    typeof format.extension === "string" &&
    Array.isArray(format.extensions) &&
    format.extensions.every((extension) => typeof extension === "string") &&
    typeof format.mimeType === "string" &&
    typeof format.description === "string" &&
    typeof format.supportsReading === "boolean" &&
    typeof format.supportsWriting === "boolean" &&
    typeof format.supportsMultipleFrames === "boolean"
  );
}

function readCachedImageFormats(): BrowserImageFormatCapability[] | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(IMAGE_FORMAT_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entry = parsed as Record<string, unknown>;
    const now = Date.now();
    if (
      entry.version !== IMAGE_FORMAT_CACHE_VERSION ||
      typeof entry.savedAt !== "number" ||
      !Number.isFinite(entry.savedAt) ||
      entry.savedAt > now ||
      now - entry.savedAt > IMAGE_FORMAT_CACHE_MAX_AGE ||
      !Array.isArray(entry.formats) ||
      entry.formats.length === 0 ||
      !entry.formats.every(isCachedImageFormat)
    ) {
      return null;
    }
    return entry.formats;
  } catch {
    return null;
  }
}

function writeCachedImageFormats(formats: BrowserImageFormatCapability[]): void {
  try {
    if (typeof window === "undefined" || formats.length === 0) return;
    window.localStorage.setItem(
      IMAGE_FORMAT_CACHE_KEY,
      JSON.stringify({
        version: IMAGE_FORMAT_CACHE_VERSION,
        savedAt: Date.now(),
        formats,
      }),
    );
  } catch {
    return;
  }
}

function terminateWorker(): void {
  worker?.terminate();
  worker = null;
  imageFormatsPromise = null;
  rejectPending(new Error("The browser conversion engine was released."));
}

function rejectPending(error: Error): void {
  for (const task of pending.values()) task.reject(error);
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const nextWorker = new Worker(new URL("./universal-conversion.worker.ts", import.meta.url), {
    type: "module",
  });
  nextWorker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data;
    const task = pending.get(response.id);
    if (!task) return;
    pending.delete(response.id);
    if (response.ok) task.resolve(response);
    else
      task.reject(
        new Error(
          response.error || "The browser conversion worker could not complete this request.",
        ),
      );
  };
  nextWorker.onerror = (event) => {
    event.preventDefault();
    nextWorker.terminate();
    if (worker === nextWorker) worker = null;
    imageFormatsPromise = null;
    rejectPending(
      new Error(event.message || "The browser conversion worker stopped unexpectedly."),
    );
  };
  nextWorker.onmessageerror = () => {
    nextWorker.terminate();
    if (worker === nextWorker) worker = null;
    imageFormatsPromise = null;
    rejectPending(new Error("The browser could not read a conversion worker response."));
  };
  worker = nextWorker;
  return nextWorker;
}

function requestWorker(payload: Record<string, unknown>): Promise<WorkerResponse> {
  return runBrowserConversionTask(() => {
    const generation = workerGeneration;
    return new Promise((resolve, reject) => {
      if (generation !== workerGeneration) {
        reject(new Error("Conversion cancelled."));
        return;
      }
      const id = nextId++;
      try {
        pending.set(id, { resolve, reject });
        getWorker().postMessage({ ...payload, id });
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }, "universal");
}

export function cancelBrowserConversions(): void {
  workerGeneration += 1;
  worker?.terminate();
  worker = null;
  imageFormatsPromise = null;
  rejectPending(new Error("Conversion cancelled."));
}

registerBrowserConversionEngineCleanup("universal", terminateWorker);

export async function convertInBrowser(
  file: File,
  targetId: string,
  options: BrowserConvertOptions,
): Promise<BrowserConversionResult> {
  const response = await requestWorker({ type: "convert", file, targetId, options });
  if (!response.result) throw new Error("The browser worker returned no converted file.");
  return response.result;
}

export function detectBrowserImageFormats(): Promise<BrowserImageFormatCapability[]> {
  if (!imageFormatsPromise) {
    const cachedFormats = readCachedImageFormats();
    imageFormatsPromise = cachedFormats
      ? Promise.resolve(cachedFormats)
      : requestWorker({ type: "image-formats" })
          .then((response) => {
            const formats = response.formats ?? [];
            writeCachedImageFormats(formats);
            return formats;
          })
          .catch((error: unknown) => {
            imageFormatsPromise = null;
            throw error;
          });
  }
  return imageFormatsPromise;
}

let imageEncodersPromise: Promise<string[]> | null = null;

export function detectBrowserImageEncoders(): Promise<string[]> {
  if (!imageEncodersPromise) {
    imageEncodersPromise = (async () => {
      const useOffscreenCanvas = typeof OffscreenCanvas !== "undefined";
      const types = ["jpg", "png", "webp", "avif"] as const;
      const mime: Record<(typeof types)[number], string> = {
        jpg: "image/jpeg",
        png: "image/png",
        webp: "image/webp",
        avif: "image/avif",
      };
      const supported = await Promise.all(
        types.map(async (type) => {
          try {
            const canvas = useOffscreenCanvas
              ? new OffscreenCanvas(1, 1)
              : Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
            const blob =
              useOffscreenCanvas && canvas instanceof OffscreenCanvas
                ? await canvas.convertToBlob({ type: mime[type] })
                : await new Promise<Blob | null>((resolve) =>
                    (canvas as HTMLCanvasElement).toBlob(resolve, mime[type]),
                  );
            return blob?.type === mime[type] ? type : null;
          } catch {
            return null;
          }
        }),
      );
      return supported.filter((type): type is (typeof types)[number] => type !== null);
    })().catch((error: unknown) => {
      imageEncodersPromise = null;
      throw error;
    });
  }
  return imageEncodersPromise;
}
