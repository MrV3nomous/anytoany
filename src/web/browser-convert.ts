import type { BrowserImageFormatCapability } from "./browser-catalog.js";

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
let imageFormatsPromise: Promise<BrowserImageFormatCapability[]> | null = null;
const pending = new Map<number, PendingTask>();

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
  return new Promise((resolve, reject) => {
    const id = nextId++;
    try {
      pending.set(id, { resolve, reject });
      getWorker().postMessage({ ...payload, id });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function cancelBrowserConversions(): void {
  worker?.terminate();
  worker = null;
  imageFormatsPromise = null;
  rejectPending(new Error("Conversion cancelled."));
}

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
    imageFormatsPromise = requestWorker({ type: "image-formats" })
      .then((response) => response.formats ?? [])
      .catch((error: unknown) => {
        imageFormatsPromise = null;
        throw error;
      });
  }
  return imageFormatsPromise;
}

export async function detectBrowserImageEncoders(): Promise<string[]> {
  const canvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(1, 1)
      : Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
  const types = ["jpg", "png", "webp", "avif"] as const;
  const mime: Record<(typeof types)[number], string> = {
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    avif: "image/avif",
  };
  const output: string[] = [];
  for (const type of types) {
    try {
      let blob: Blob | null;
      if (typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas)
        blob = await canvas.convertToBlob({ type: mime[type] });
      else
        blob = await new Promise<Blob | null>((resolve) =>
          (canvas as HTMLCanvasElement).toBlob(resolve, mime[type]),
        );
      if (blob?.type === mime[type]) output.push(type);
    } catch {}
  }
  return output;
}
