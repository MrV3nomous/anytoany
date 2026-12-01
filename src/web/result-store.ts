const DATABASE_NAME = "anytoany-results";
const DATABASE_VERSION = 1;
const STORE_NAME = "outputs";
const STALE_OUTPUT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MINIMUM_STORAGE_RESERVE_BYTES = 16 * 1024 * 1024;
const STORAGE_ESTIMATE_CACHE_MS = 3_000;

interface StoredBlobRecord {
  blob: Blob;
  createdAt: number;
}

let databasePromise: Promise<IDBDatabase> | null = null;
let persistencePromise: Promise<void> | null = null;
let availableStorageCache: { bytes: number; checkedAt: number; reserve: number } | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error(
        "This browser cannot store conversion results safely. Use the desktop edition or a modern browser.",
      ),
    );
  }
  if (databasePromise) return databasePromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        database.close();
        return;
      }
      settled = true;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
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
      reject(
        new Error(
          "Local conversion storage is busy in another tab. Close other AnyToAny tabs and try again.",
        ),
      );
    };
  }).catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  databasePromise = opening;
  return opening;
}

function makeStorageError(error: unknown): Error {
  if (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "UnknownError")
  ) {
    return new Error(
      "Your browser is out of storage space for converted files. Download or remove completed results, or choose a smaller batch.",
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

function resolveBlob(value: unknown): Blob | null {
  if (value instanceof Blob) return value;
  if (value && typeof value === "object" && "blob" in value) {
    const record = value as Partial<StoredBlobRecord>;
    return record.blob instanceof Blob ? record.blob : null;
  }
  return null;
}

export async function requestPersistentResultStorage(): Promise<void> {
  if (typeof navigator === "undefined") return;
  if (!persistencePromise) {
    persistencePromise = (async () => {
      const storage = navigator.storage as StorageManager & { persist?: () => Promise<boolean> };
      if (typeof storage.persist === "function") {
        try {
          await storage.persist();
        } catch {
          return;
        }
      }
    })();
  }
  await persistencePromise;
}

async function ensureStorageCapacity(bytes: number): Promise<void> {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new Error("The converted output has an invalid size.");
  }
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return;
  const now = Date.now();
  if (
    !availableStorageCache ||
    now - availableStorageCache.checkedAt >= STORAGE_ESTIMATE_CACHE_MS
  ) {
    try {
      const estimate = await navigator.storage.estimate();
      const quota = estimate.quota;
      const usage = estimate.usage;
      if (
        typeof quota === "number" &&
        typeof usage === "number" &&
        Number.isFinite(quota) &&
        Number.isFinite(usage) &&
        quota > 0
      ) {
        availableStorageCache = {
          bytes: Math.max(0, quota - usage),
          checkedAt: now,
          reserve: Math.min(
            MINIMUM_STORAGE_RESERVE_BYTES,
            Math.max(1024 * 1024, Math.floor(quota * 0.01)),
          ),
        };
      } else {
        availableStorageCache = null;
      }
    } catch {
      availableStorageCache = null;
    }
  }
  const capacity = availableStorageCache;
  if (!capacity) return;
  if (bytes + capacity.reserve > capacity.bytes) {
    throw new Error(
      "Your browser's available storage is too low to keep this converted output safely. Export or remove completed results, or convert a smaller batch.",
    );
  }
}

export async function writeStoredOutput(key: string, blob: Blob): Promise<void> {
  await ensureStorageCapacity(blob.size);
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const record: StoredBlobRecord = { blob, createdAt: Date.now() };
    transaction.objectStore(STORE_NAME).put(record, key);
    transaction.oncomplete = () => {
      if (availableStorageCache)
        availableStorageCache.bytes = Math.max(0, availableStorageCache.bytes - blob.size);
      resolve();
    };
    transaction.onerror = () => reject(makeStorageError(transaction.error));
    transaction.onabort = () => reject(makeStorageError(transaction.error));
  });
}

export async function readStoredOutput(key: string): Promise<Blob | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => resolve(resolveBlob(request.result));
    request.onerror = () =>
      reject(request.error ?? new Error("Could not read a converted output."));
  });
}

export async function deleteStoredOutputs(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const database = await openDatabase();
  const batchSize = 500;
  for (let offset = 0; offset < keys.length; offset += batchSize) {
    const batch = keys.slice(offset, offset + batchSize);
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      for (const key of batch) store.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(makeStorageError(transaction.error));
      transaction.onabort = () => reject(makeStorageError(transaction.error));
    });
    if (offset + batchSize < keys.length) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
}

export async function clearStoredOutputsForSession(sessionId: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (typeof cursor.key === "string" && cursor.key.startsWith(`${sessionId}:`)) {
        cursor.delete();
      }
      cursor.continue();
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Could not clear this conversion session."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Could not clear this conversion session."));
  });
}

export async function pruneStaleStoredOutputs(maxAgeMs = STALE_OUTPUT_AGE_MS): Promise<void> {
  const database = await openDatabase();
  const cutoff = Date.now() - maxAgeMs;
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const request = transaction.objectStore(STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const value = cursor.value as Partial<StoredBlobRecord> | Blob | null;
      if (
        value instanceof Blob ||
        !value ||
        typeof value.createdAt !== "number" ||
        value.createdAt < cutoff
      ) {
        cursor.delete();
      }
      cursor.continue();
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Could not clean expired conversion results."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Could not clean expired conversion results."));
  });
}
