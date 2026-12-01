import { Zip, ZipPassThrough } from "fflate";

interface ZipFileInput {
  name: string;
  storageKey: string;
  size: number;
}

interface ZipInput {
  files: ZipFileInput[];
  fileHandle?: FileSystemFileHandle;
}

interface ZipResponse {
  type?: "progress" | "result";
  ok: boolean;
  blob?: Blob;
  saved?: boolean;
  completed?: number;
  total?: number;
  error?: string;
}

const DATABASE_NAME = "anytoany-results";
const STORE_NAME = "outputs";
const MAX_ZIP_FILES = 50_000;
const ZIP_READ_CHUNK_BYTES = 1024 * 1024;
const ZIP_ENTRY_OVERHEAD_BYTES = 256;
const deviceMemoryGb = Number(
  (self.navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4,
);
const MAX_ZIP_BLOB_BYTES =
  deviceMemoryGb <= 2
    ? 32 * 1024 * 1024
    : deviceMemoryGb <= 4
      ? 64 * 1024 * 1024
      : 128 * 1024 * 1024;

function uniqueEntryName(name: string, used: Set<string>): string {
  const separator = name.lastIndexOf("/");
  const directory = separator >= 0 ? name.slice(0, separator + 1) : "";
  const filename = separator >= 0 ? name.slice(separator + 1) : name;
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : "";
  let candidate = name;
  let index = 2;
  while (used.has(candidate.toLocaleLowerCase("en-US"))) {
    candidate = `${directory}${stem} (${index})${extension}`;
    index += 1;
  }
  return candidate;
}

function validateEntryName(name: string): string {
  const safeName = name.replace(/\\/g, "/");
  if (
    !safeName ||
    safeName.startsWith("/") ||
    /^[a-z]:/i.test(safeName) ||
    safeName.split("/").some((part) => !part || part === "." || part === "..") ||
    Array.from(safeName).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })
  ) {
    throw new Error("A converted output contains an invalid ZIP entry name.");
  }
  return safeName;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    let settled = false;
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        database.close();
        return;
      }
      settled = true;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error("Could not open local conversion storage."));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Local conversion storage is busy in another tab."));
    };
  });
}

async function readStoredBlob(database: IDBDatabase, key: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => {
      const value = request.result as { blob?: unknown } | Blob | undefined;
      const blob = value instanceof Blob ? value : value?.blob;
      if (blob instanceof Blob) resolve(blob);
      else reject(new Error(`A converted result is no longer available in local storage: ${key}`));
    };
    request.onerror = () =>
      reject(request.error ?? new Error("Could not read a converted result."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Could not read a converted result."));
  });
}

async function pushBlob(
  entry: ZipPassThrough,
  blob: Blob,
  drainWrites: () => Promise<void>,
): Promise<void> {
  if (typeof blob.stream === "function") {
    const reader = blob.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.byteLength) {
          entry.push(value, false);
          await drainWrites();
        }
      }
      entry.push(new Uint8Array(0), true);
      await drainWrites();
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
    return;
  }
  for (let offset = 0; offset < blob.size; offset += ZIP_READ_CHUNK_BYTES) {
    const chunk = new Uint8Array(
      await blob.slice(offset, Math.min(offset + ZIP_READ_CHUNK_BYTES, blob.size)).arrayBuffer(),
    );
    entry.push(chunk, offset + chunk.byteLength >= blob.size);
    await drainWrites();
  }
  if (blob.size === 0) {
    entry.push(new Uint8Array(0), true);
    await drainWrites();
  }
}

async function buildArchive(input: ZipInput): Promise<Blob | null> {
  if (!Array.isArray(input.files) || input.files.length === 0)
    throw new Error("There are no converted outputs to package.");
  if (input.files.length > MAX_ZIP_FILES)
    throw new Error(
      `A ZIP download cannot contain more than ${MAX_ZIP_FILES.toLocaleString()} files.`,
    );

  const normalized = input.files.map((file) => {
    if (
      !file ||
      typeof file.name !== "string" ||
      typeof file.storageKey !== "string" ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0
    ) {
      throw new Error("A converted output has invalid ZIP metadata.");
    }
    return { ...file, name: validateEntryName(file.name) };
  });
  const nameEncoder = new TextEncoder();
  const estimatedArchiveBytes = normalized.reduce(
    (total, file) =>
      total + file.size + ZIP_ENTRY_OVERHEAD_BYTES + nameEncoder.encode(file.name).byteLength,
    0,
  );
  if (!Number.isSafeInteger(estimatedArchiveBytes))
    throw new Error("The requested ZIP is too large to represent safely.");
  const fileHandle = input.fileHandle;
  if (!fileHandle && estimatedArchiveBytes > MAX_ZIP_BLOB_BYTES) {
    throw new Error(
      `This browser can safely create ZIP downloads up to ${Math.round(MAX_ZIP_BLOB_BYTES / 1024 / 1024)} MB. Use Save to folder on a supported browser, or download the outputs individually. Your converted files remain stored locally.`,
    );
  }

  const database = await openDatabase();
  const usedNames = new Set<string>();
  const chunks: ArrayBuffer[] = [];
  let writable: FileSystemWritableFileStream | null = null;
  let writeChain: Promise<void> = Promise.resolve();
  let writeFailure: unknown = null;
  let generationFailure: Error | null = null;
  let outputBytes = 0;

  try {
    if (fileHandle) writable = await fileHandle.createWritable({ keepExistingData: false });
    const drainWrites = async () => {
      await writeChain;
      if (writeFailure) throw writeFailure;
      if (generationFailure) throw generationFailure;
    };
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const zip = new Zip((error, data, final) => {
        if (error) {
          if (!settled) {
            settled = true;
            reject(error);
          }
          return;
        }
        if (data?.byteLength) {
          outputBytes += data.byteLength;
          if (
            !Number.isSafeInteger(outputBytes) ||
            (!writable && outputBytes > MAX_ZIP_BLOB_BYTES)
          ) {
            generationFailure = new Error(
              "The ZIP archive exceeded the safe in-memory download limit.",
            );
            if (!settled) {
              settled = true;
              reject(generationFailure);
            }
            return;
          }
          if (writable) {
            const outputChunk = data;
            writeChain = writeChain
              .then(() => writable?.write(outputChunk))
              .then(() => undefined)
              .catch((error: unknown) => {
                writeFailure = error;
              });
          } else {
            const outputBuffer = new ArrayBuffer(data.byteLength);
            new Uint8Array(outputBuffer).set(data);
            chunks.push(outputBuffer);
          }
        }
        if (final && !settled) {
          settled = true;
          resolve();
        }
      });

      void (async () => {
        try {
          for (let index = 0; index < normalized.length; index += 1) {
            const file = normalized[index];
            if (!file) continue;
            const blob = await readStoredBlob(database, file.storageKey);
            if (blob.size !== file.size)
              throw new Error(`The stored output size changed for ${file.name}.`);
            const name = uniqueEntryName(file.name, usedNames);
            usedNames.add(name.toLocaleLowerCase("en-US"));
            const entry = new ZipPassThrough(name);
            zip.add(entry);
            await drainWrites();
            await pushBlob(entry, blob, drainWrites);
            if ((index + 1) % 25 === 0 || index + 1 === normalized.length) {
              self.postMessage({
                type: "progress",
                ok: true,
                completed: index + 1,
                total: normalized.length,
              } satisfies ZipResponse);
            }
          }
          zip.end();
          await drainWrites();
        } catch (error) {
          if (!settled) {
            settled = true;
            reject(error);
          }
        }
      })();
    });
    await drainWrites();
    if (writable) {
      await writable.close();
      return null;
    }
    const output = new Blob(chunks, { type: "application/zip" });
    if (!output.size) throw new Error("The ZIP worker produced an empty archive.");
    return output;
  } catch (error) {
    if (writable) await writable.abort().catch(() => undefined);
    throw error;
  } finally {
    database.close();
  }
}

self.onmessage = async (event: MessageEvent<ZipInput>) => {
  try {
    const blob = await buildArchive(event.data);
    self.postMessage({
      type: "result",
      ok: true,
      blob: blob ?? undefined,
      saved: blob === null,
    } satisfies ZipResponse);
  } catch (error) {
    self.postMessage({
      type: "result",
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies ZipResponse);
  }
};
