import { unzipSync } from "fflate";

export interface ZipSafetyLimits {
  maxEntries: number;
  maxCompressedBytes: number;
  maxExpandedBytes: number;
  maxEntryBytes: number;
  maxCompressionRatio: number;
}

const DEFAULT_LIMITS: ZipSafetyLimits = {
  maxEntries: 20_000,
  maxCompressedBytes: 512 * 1024 * 1024,
  maxExpandedBytes: 512 * 1024 * 1024,
  maxEntryBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 1_000,
};

function safeZipPath(value: string): string {
  if (!value || value.includes("\0")) return "";
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized)) return "";
  const parts = normalized.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) return "";
  return parts.join("/");
}

export function validateZipArchive(
  bytes: Uint8Array,
  configuredLimits: Partial<ZipSafetyLimits> = {},
): void {
  const limits = { ...DEFAULT_LIMITS, ...configuredLimits };
  if (bytes.byteLength < 22 || bytes.byteLength > limits.maxCompressedBytes)
    throw new Error("The ZIP archive size is outside the supported safety limits.");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const searchStart = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let index = bytes.length - 22; index >= searchStart; index -= 1) {
    if (view.getUint32(index, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(index + 20, true);
    if (index + 22 + commentLength === bytes.length) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("This ZIP file has no valid central directory.");

  const diskNumber = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskCount = view.getUint16(eocd + 8, true);
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (diskNumber !== 0 || centralDisk !== 0 || diskCount !== count)
    throw new Error("Multi-disk ZIP archives are not supported.");
  if (count === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff)
    throw new Error("ZIP64 archives are not supported by this conversion route.");
  if (count > limits.maxEntries)
    throw new Error(
      `The ZIP archive exceeds the ${limits.maxEntries.toLocaleString()} entry limit.`,
    );

  const centralEnd = centralOffset + centralSize;
  if (
    !Number.isSafeInteger(centralEnd) ||
    centralOffset < 0 ||
    centralOffset > eocd ||
    centralEnd > eocd ||
    centralEnd < centralOffset
  )
    throw new Error("The ZIP central directory has invalid bounds.");

  let position = centralOffset;
  let expandedTotal = 0;
  const paths = new Set<string>();
  const localRanges: Array<{ start: number; end: number }> = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });

  for (let index = 0; index < count; index += 1) {
    if (position + 46 > centralEnd || view.getUint32(position, true) !== 0x02014b50)
      throw new Error("The ZIP central directory is damaged.");

    const flags = view.getUint16(position + 8, true);
    const method = view.getUint16(position + 10, true);
    const compressed = view.getUint32(position + 20, true);
    const uncompressed = view.getUint32(position + 24, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const localOffset = view.getUint32(position + 42, true);
    const recordEnd = position + 46 + nameLength + extraLength + commentLength;

    if (!Number.isSafeInteger(recordEnd) || recordEnd > centralEnd || recordEnd > bytes.length)
      throw new Error("The ZIP central directory contains an out-of-range entry.");
    if ((flags & 0x2041) !== 0) throw new Error("Encrypted ZIP entries cannot be processed.");
    if (method !== 0 && method !== 8)
      throw new Error("This ZIP archive uses an unsupported compression method.");
    if (compressed === 0xffffffff || uncompressed === 0xffffffff || localOffset === 0xffffffff)
      throw new Error("ZIP64 entries are not supported by this conversion route.");
    if (uncompressed > limits.maxEntryBytes)
      throw new Error("A ZIP entry exceeds the configured extraction limit.");
    if (compressed === 0 && uncompressed > 0)
      throw new Error("The ZIP archive contains an invalid compressed entry.");
    if (compressed > 0 && uncompressed / compressed > limits.maxCompressionRatio)
      throw new Error("The ZIP archive contains an unusually high compression ratio.");

    expandedTotal += uncompressed;
    if (!Number.isSafeInteger(expandedTotal) || expandedTotal > limits.maxExpandedBytes)
      throw new Error("The ZIP archive exceeds the configured total extraction limit.");

    const rawNameBytes = bytes.subarray(position + 46, position + 46 + nameLength);
    const rawName = decoder.decode(rawNameBytes);
    const normalizedName = safeZipPath(rawName);
    if (!normalizedName)
      throw new Error("The ZIP archive contains an unsafe or invalid entry path.");
    const comparisonKey = normalizedName.toLocaleLowerCase("en-US");
    if (paths.has(comparisonKey))
      throw new Error("The ZIP archive contains duplicate or case-colliding entry paths.");
    paths.add(comparisonKey);

    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50)
      throw new Error("The ZIP archive contains an invalid local file header.");
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompressed = view.getUint32(localOffset + 18, true);
    const localUncompressed = view.getUint32(localOffset + 22, true);
    if (localFlags !== flags || localMethod !== method)
      throw new Error("The ZIP local header does not match its central directory entry.");
    if (
      (flags & 8) === 0 &&
      (localCrc !== view.getUint32(position + 16, true) ||
        localCompressed !== compressed ||
        localUncompressed !== uncompressed)
    )
      throw new Error("The ZIP local size or checksum fields do not match the central directory.");
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    if (localNameLength !== nameLength)
      throw new Error("The ZIP local filename does not match its central directory entry.");
    const localNameStart = localOffset + 30;
    const localNameEnd = localNameStart + localNameLength;
    if (localNameEnd > centralOffset)
      throw new Error("The ZIP local filename is outside its valid bounds.");
    for (let nameIndex = 0; nameIndex < nameLength; nameIndex += 1) {
      if (bytes[localNameStart + nameIndex] !== rawNameBytes[nameIndex])
        throw new Error("The ZIP local filename does not match its central directory entry.");
    }
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressed;
    const hasDataDescriptor = (flags & 8) !== 0;
    let descriptorLength = 0;
    if (hasDataDescriptor) {
      const expectedCrc = view.getUint32(position + 16, true);
      const matchesDescriptor = (offset: number): boolean =>
        offset + 12 <= centralOffset &&
        view.getUint32(offset, true) === expectedCrc &&
        view.getUint32(offset + 4, true) === compressed &&
        view.getUint32(offset + 8, true) === uncompressed;
      const hasSignature =
        dataEnd + 4 <= centralOffset && view.getUint32(dataEnd, true) === 0x08074b50;
      if (hasSignature && matchesDescriptor(dataEnd + 4)) descriptorLength = 16;
      else if (matchesDescriptor(dataEnd)) descriptorLength = 12;
      else throw new Error("The ZIP data descriptor does not match its central directory entry.");
    }
    const localEnd = dataEnd + descriptorLength;
    if (
      !Number.isSafeInteger(localEnd) ||
      dataStart < localOffset ||
      localEnd > centralOffset ||
      dataEnd < dataStart
    )
      throw new Error("The ZIP archive contains file data outside its valid bounds.");
    localRanges.push({ start: localOffset, end: localEnd });

    position = recordEnd;
  }
  localRanges.sort((a, b) => a.start - b.start);
  for (let index = 1; index < localRanges.length; index += 1) {
    if (localRanges[index].start < localRanges[index - 1].end)
      throw new Error("The ZIP archive contains overlapping local file entries.");
  }
  if (position !== centralEnd)
    throw new Error("The ZIP central directory size does not match its entries.");
}

export function unzipWithinLimits(
  bytes: Uint8Array,
  limits: Partial<ZipSafetyLimits> = {},
): Record<string, Uint8Array> {
  const normalizedLimits = { ...DEFAULT_LIMITS, ...limits };
  validateZipArchive(bytes, normalizedLimits);
  const entries = unzipSync(bytes) as Record<string, Uint8Array>;
  const names = Object.keys(entries);
  if (names.length > normalizedLimits.maxEntries)
    throw new Error("The ZIP archive expanded to more entries than its directory declares.");
  let expandedBytes = 0;
  for (const name of names) {
    const data = entries[name];
    if (!(data instanceof Uint8Array))
      throw new Error("The ZIP archive contains an invalid decompressed entry.");
    if (data.byteLength > normalizedLimits.maxEntryBytes)
      throw new Error("A decompressed ZIP entry exceeds the configured extraction limit.");
    expandedBytes += data.byteLength;
    if (!Number.isSafeInteger(expandedBytes) || expandedBytes > normalizedLimits.maxExpandedBytes)
      throw new Error(
        "The decompressed ZIP archive exceeds the configured total extraction limit.",
      );
  }
  return entries;
}
