import { zipSync } from "fflate";

interface ZipInput {
  files: Array<{ name: string; blob: Blob }>;
}

interface ZipResponse {
  ok: boolean;
  blob?: Blob;
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ZipInput>) => void) | null;
  postMessage: (message: ZipResponse) => void;
};

workerScope.onmessage = async (event) => {
  try {
    const entries: Record<string, Uint8Array> = {};
    for (const file of event.data.files) {
      const safeName = file.name.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!safeName || safeName.split("/").some((part) => part === "..")) continue;
      entries[safeName] = new Uint8Array(await file.blob.arrayBuffer());
    }
    const zipped = zipSync(entries, { level: 0 });
    const archiveBuffer = zipped.buffer.slice(
      zipped.byteOffset,
      zipped.byteOffset + zipped.byteLength,
    ) as ArrayBuffer;
    const output = new Blob([archiveBuffer], { type: "application/zip" });
    workerScope.postMessage({ ok: true, blob: output });
  } catch (error) {
    workerScope.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
