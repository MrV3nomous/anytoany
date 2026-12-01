export const MAX_BROWSER_BATCH_FILES = 10_000;
export const MAX_BROWSER_BATCH_SOURCE_BYTES = 10 * 1024 * 1024 * 1024;
export const MAX_BROWSER_BATCH_FILE_BYTES = 75 * 1024 * 1024;
export const MAX_BROWSER_BATCH_OUTPUTS = 50_000;
export const MAX_DESKTOP_BATCH_FILES = 10_000;
export const MAX_DESKTOP_BATCH_SOURCE_BYTES = Number.MAX_SAFE_INTEGER;

function hasValidBatchNumbers(values: number[]): boolean {
  return values.every((value) => Number.isSafeInteger(value) && value >= 0);
}

export function isBrowserBatchFileAllowed(
  currentFileCount: number,
  currentSourceBytes: number,
  pendingFileCount: number,
  pendingSourceBytes: number,
  candidateFileBytes: number,
): boolean {
  const values = [
    currentFileCount,
    currentSourceBytes,
    pendingFileCount,
    pendingSourceBytes,
    candidateFileBytes,
  ];
  if (!hasValidBatchNumbers(values)) return false;
  if (currentFileCount + pendingFileCount >= MAX_BROWSER_BATCH_FILES) return false;
  if (candidateFileBytes > MAX_BROWSER_BATCH_FILE_BYTES) return false;
  const accumulatedBytes = currentSourceBytes + pendingSourceBytes;
  return (
    Number.isSafeInteger(accumulatedBytes) &&
    accumulatedBytes <= MAX_BROWSER_BATCH_SOURCE_BYTES - candidateFileBytes
  );
}

export function isDesktopBatchFileAllowed(
  currentFileCount: number,
  currentSourceBytes: number,
  pendingFileCount: number,
  pendingSourceBytes: number,
  candidateFileBytes: number,
): boolean {
  const values = [
    currentFileCount,
    currentSourceBytes,
    pendingFileCount,
    pendingSourceBytes,
    candidateFileBytes,
  ];
  if (!hasValidBatchNumbers(values)) return false;
  if (currentFileCount + pendingFileCount >= MAX_DESKTOP_BATCH_FILES) return false;
  const accumulatedBytes = currentSourceBytes + pendingSourceBytes;
  return (
    Number.isSafeInteger(accumulatedBytes) &&
    accumulatedBytes <= MAX_DESKTOP_BATCH_SOURCE_BYTES - candidateFileBytes
  );
}
