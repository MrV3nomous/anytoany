import { runBrowserConversionTask } from "./conversion-queue.js";

export interface ZipStoredFile {
  name: string;
  storageKey: string;
  size: number;
}

export interface ZipWorkerResult {
  blob: Blob | null;
  saved: boolean;
}

export function createZipInWorker(
  files: ZipStoredFile[],
  fileHandle?: FileSystemFileHandle,
  onProgress?: (completed: number, total: number) => void,
): Promise<ZipWorkerResult> {
  return runBrowserConversionTask(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./zip.worker.ts", import.meta.url), { type: "module" });
        let settled = false;
        const finish = (error?: Error, result?: ZipWorkerResult) => {
          if (settled) return;
          settled = true;
          worker.terminate();
          if (error) reject(error);
          else if (result) resolve(result);
          else reject(new Error("The ZIP worker returned no archive."));
        };
        worker.onmessage = (
          event: MessageEvent<{
            type?: "progress" | "result";
            ok: boolean;
            blob?: Blob;
            completed?: number;
            total?: number;
            saved?: boolean;
            error?: string;
          }>,
        ) => {
          if (event.data?.type === "progress") {
            if (typeof event.data.completed === "number" && typeof event.data.total === "number") {
              onProgress?.(event.data.completed, event.data.total);
            }
            return;
          }
          if (event.data?.ok && (event.data.saved || event.data.blob instanceof Blob)) {
            finish(undefined, {
              blob: event.data.blob ?? null,
              saved: event.data.saved === true,
            });
          } else {
            finish(new Error(event.data?.error || "Could not package the converted files."));
          }
        };
        worker.onerror = (event) => {
          event.preventDefault();
          finish(new Error(event.message || "The ZIP worker stopped unexpectedly."));
        };
        worker.onmessageerror = () =>
          finish(new Error("The ZIP worker returned an unreadable response."));
        try {
          worker.postMessage({ files, fileHandle });
        } catch (error) {
          if (fileHandle && error instanceof DOMException && error.name === "DataCloneError") {
            try {
              worker.postMessage({ files });
            } catch (fallbackError) {
              finish(
                fallbackError instanceof Error ? fallbackError : new Error(String(fallbackError)),
              );
            }
          } else {
            finish(error instanceof Error ? error : new Error(String(error)));
          }
        }
      }),
    "zip",
  );
}
