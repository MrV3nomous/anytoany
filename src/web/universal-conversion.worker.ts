import { gzipSync, strFromU8, strToU8, zipSync } from "fflate";
import { applyPalette, GIFEncoder, quantize } from "gifenc";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import UTIF from "utif";
import { getPresentationSlideOrder } from "../core/presentation.js";
import { unzipWithinLimits, validateZipArchive } from "../core/zip-safety.js";

interface BrowserOptions {
  quality: number;
  width?: number;
  height?: number;
  compression: boolean;
  metadata: "preserve" | "strip";
}
interface BrowserTask {
  id: number;
  type: "convert";
  file: File;
  targetId: string;
  options: BrowserOptions;
}
interface ImageFormatsTask {
  id: number;
  type: "image-formats";
}
type BrowserRequest = BrowserTask | ImageFormatsTask;
interface BrowserImageFormatCapability {
  format: string;
  moduleFormat: string;
  label: string;
  extension: string;
  extensions: string[];
  mimeType: string;
  description: string;
  supportsReading: boolean;
  supportsWriting: boolean;
  supportsMultipleFrames: boolean;
}
interface BrowserResult {
  fileName: string;
  mimeType: string;
  blob: Blob;
  sourceBytes: number;
  outputBytes: number;
}
type WorkerResponse =
  | { id: number; ok: true; result?: BrowserResult; formats?: BrowserImageFormatCapability[] }
  | { id: number; ok: false; error: string };

const MAX_FILE_BYTES = 75 * 1024 * 1024;
const deviceMemoryGb =
  typeof navigator === "undefined"
    ? 4
    : Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4);
const MAX_PIXELS = deviceMemoryGb <= 2 ? 4_000_000 : deviceMemoryGb <= 4 ? 10_000_000 : 18_000_000;
const MAX_ARCHIVE_FILES = 1_000;
const MAX_ARCHIVE_EXPANDED_BYTES =
  deviceMemoryGb <= 2
    ? 32 * 1024 * 1024
    : deviceMemoryGb <= 4
      ? 64 * 1024 * 1024
      : 128 * 1024 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES = Math.min(32 * 1024 * 1024, MAX_ARCHIVE_EXPANDED_BYTES);
const MAX_PDF_ARCHIVE_BYTES =
  deviceMemoryGb <= 2
    ? 32 * 1024 * 1024
    : deviceMemoryGb <= 4
      ? 64 * 1024 * 1024
      : 128 * 1024 * 1024;
const MAX_PDF_TEXT_CHARACTERS = 4 * 1024 * 1024;
const MAX_PDF_PAGES = 500;
const MAX_PRESENTATION_SLIDES = 200;
const MAX_WORKBOOK_SHEETS = 100;
const MAX_WORKBOOK_CELLS = deviceMemoryGb <= 2 ? 40_000 : deviceMemoryGb <= 4 ? 80_000 : 160_000;
const MAX_WORKBOOK_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAX_TEXT_INPUT_BYTES =
  deviceMemoryGb <= 2 ? 4 * 1024 * 1024 : deviceMemoryGb <= 4 ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
const MAX_TEXT_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAX_SUBTITLE_INPUT_BYTES =
  deviceMemoryGb <= 2 ? 4 * 1024 * 1024 : deviceMemoryGb <= 4 ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
const MAX_TEXT_TABLE_CELLS =
  deviceMemoryGb <= 2 ? 100_000 : deviceMemoryGb <= 4 ? 250_000 : 500_000;
const MAX_TEXT_TABLE_COLUMNS = 4_096;
const MAX_TEXT_JSON_RECORDS = 50_000;
const MAX_TEXT_JSON_TOKENS = Math.min(1_000_000, MAX_TEXT_TABLE_CELLS * 2);
const MAX_TEXT_JSON_DEPTH = 128;
const MAX_SUBTITLE_CUES = deviceMemoryGb <= 2 ? 25_000 : deviceMemoryGb <= 4 ? 50_000 : 100_000;
const MAX_SUBTITLE_LINES =
  deviceMemoryGb <= 2 ? 250_000 : deviceMemoryGb <= 4 ? 500_000 : 1_000_000;
const MAX_WORKBOOK_EXPANDED_BYTES =
  deviceMemoryGb <= 2
    ? 16 * 1024 * 1024
    : deviceMemoryGb <= 4
      ? 32 * 1024 * 1024
      : 64 * 1024 * 1024;
const MAX_BROWSER_RESULT_BYTES =
  deviceMemoryGb <= 2
    ? 64 * 1024 * 1024
    : deviceMemoryGb <= 4
      ? 128 * 1024 * 1024
      : 250 * 1024 * 1024;

type MagickModule = typeof import("@imagemagick/magick-wasm");
let magickModulePromise: Promise<MagickModule> | null = null;

const MAGICK_EXTENSIONS: Record<string, string[]> = {
  JPEG: [".jpg", ".jpeg", ".jpe", ".jfif", ".jif", ".pjpeg", ".pjp"],
  JPG: [".jpg", ".jpeg", ".jpe", ".jfif"],
  PNG: [".png", ".apng"],
  TIFF: [".tif", ".tiff"],
  TIF: [".tif", ".tiff"],
  HEIC: [".heic", ".heif", ".hif", ".heifs"],
  HEIF: [".heic", ".heif", ".hif", ".heifs"],
  JP2: [".jp2", ".j2k", ".j2c", ".jpc", ".jpf", ".jpx", ".jpm"],
  JPEG2000: [".jp2", ".j2k", ".j2c", ".jpc", ".jpf", ".jpx", ".jpm"],
  PNM: [".pnm", ".pbm", ".pgm", ".ppm", ".pfm", ".pam"],
  PPM: [".ppm"],
  PBM: [".pbm"],
  PGM: [".pgm"],
  FITS: [".fit", ".fits", ".fts"],
  DNG: [".dng"],
  PSD: [".psd", ".psb"],
  XCF: [".xcf"],
  EXR: [".exr"],
  HDR: [".hdr", ".pic"],
  JXL: [".jxl"],
  TGA: [".tga"],
  DDS: [".dds"],
  QOI: [".qoi"],
  ICO: [".ico"],
  ICNS: [".icns"],
  SVG: [".svg", ".svgz"],
  DCM: [".dcm", ".dicom"],
};

function extensionForMagickFormat(name: string): string {
  return MAGICK_EXTENSIONS[name]?.[0]?.slice(1) ?? name.toLowerCase();
}

function extensionsForMagickFormat(name: string): string[] {
  return MAGICK_EXTENSIONS[name] ?? [`.${name.toLowerCase()}`];
}

async function getMagickModule(): Promise<MagickModule> {
  if (!magickModulePromise) {
    magickModulePromise = (async () => {
      const module = await import("@imagemagick/magick-wasm");
      const wasmAsset = await import("@imagemagick/magick-wasm/magick.wasm?url");
      const wasmUrl = new URL(wasmAsset.default, self.location.href);
      const response = await fetch(wasmUrl);

      if (!response.ok) {
        throw new Error(
          `Could not load the ImageMagick WASM asset (${response.status} ${response.statusText}).`,
        );
      }

      const wasmBytes = new Uint8Array(await response.arrayBuffer());
      if (wasmBytes.byteLength === 0) {
        throw new Error("The ImageMagick WASM asset was empty.");
      }

      await module.initializeImageMagick(wasmBytes);
      return module;
    })().catch((error: unknown) => {
      magickModulePromise = null;
      throw error;
    });
  }
  return magickModulePromise;
}

async function getImageFormatCapabilities(): Promise<BrowserImageFormatCapability[]> {
  const module = await getMagickModule();
  const allFormats = module.Magick.supportedFormats;
  const byModule = new Map<string, (typeof allFormats)[number]>();
  for (const info of allFormats) {
    const moduleName = String(info.moduleFormat);
    const existing = byModule.get(moduleName);
    if (!existing || (info.mimeType && !existing.mimeType)) byModule.set(moduleName, info);
  }

  return allFormats
    .filter((info) => {
      const name = String(info.format);
      const moduleName = String(info.moduleFormat);
      const mime = info.mimeType ?? byModule.get(moduleName)?.mimeType ?? "";
      return (
        name === moduleName &&
        mime.toLowerCase().startsWith("image/") &&
        (info.supportsReading || info.supportsWriting)
      );
    })
    .map((info) => {
      const name = String(info.format);
      const moduleName = String(info.moduleFormat);
      const aliases = allFormats
        .filter((candidate) => String(candidate.moduleFormat) === moduleName)
        .flatMap((candidate) => extensionsForMagickFormat(String(candidate.format)));
      const extensions = [...new Set([...extensionsForMagickFormat(name), ...aliases])];
      return {
        format: name,
        moduleFormat: moduleName,
        label: name,
        extension: extensionForMagickFormat(name),
        extensions,
        mimeType: info.mimeType ?? byModule.get(moduleName)?.mimeType ?? "application/octet-stream",
        description: info.description ?? `${name} image format`,
        supportsReading: info.supportsReading,
        supportsWriting: info.supportsWriting,
        supportsMultipleFrames: info.supportsMultipleFrames,
      };
    });
}

async function convertWithMagick(
  file: File,
  targetId: string,
  options: BrowserOptions,
): Promise<BrowserResult> {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file exceeds the 75 MB browser limit.");
  await assertImageDimensions(file);
  const targetName = targetId.slice("magick:".length).toUpperCase();
  const module = await getMagickModule();
  const formatInfo = module.Magick.supportedFormats.find(
    (entry) =>
      String(entry.format) === targetName &&
      String(entry.moduleFormat) === targetName &&
      entry.supportsWriting,
  );
  if (!formatInfo)
    throw new Error(
      `${targetName} output is not available in this browser's local ImageMagick codec build.`,
    );

  const imageFormats = await getImageFormatCapabilities();
  const sourceExtension = `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`;
  const hasDirectReader = imageFormats.some(
    (format) =>
      format.supportsReading &&
      (format.extensions.includes(sourceExtension) ||
        (Boolean(file.type) && format.mimeType === file.type)),
  );
  let sourceBytes: Uint8Array;
  if (hasDirectReader) {
    sourceBytes = new Uint8Array(await file.arrayBuffer());
  } else if ([".heic", ".heif", ".hif", ".heifs"].includes(sourceExtension)) {
    const { heicTo } = await import("heic-to/next");
    const normalisedPng = await heicTo({ blob: file, type: "image/png" });
    sourceBytes = new Uint8Array(await normalisedPng.arrayBuffer());
  } else {
    throw new Error(
      `No browser decoder is available for ${sourceExtension || file.type || "this image"}. Use the desktop edition with additional codecs.`,
    );
  }
  const outputBytes = await module.ImageMagick.read(sourceBytes, (image) => {
    if (image.width <= 0 || image.height <= 0 || image.width * image.height > MAX_PIXELS) {
      throw new Error("This image exceeds the browser pixel safety limit for this device.");
    }
    image.autoOrient();
    const dimensions = resizeDimensions(image.width, image.height, options);
    if (dimensions.width !== image.width || dimensions.height !== image.height) {
      image.resize(dimensions.width, dimensions.height);
    }
    image.quality = options.compression
      ? Math.max(1, Math.min(100, Math.round(options.quality)))
      : 100;
    if (options.metadata === "strip") image.strip();
    const bytes = image.write(formatInfo.format, (data) => data.slice());
    return bytes;
  });

  const extension = extensionForMagickFormat(targetName);
  const mimeType = formatInfo.mimeType ?? "application/octet-stream";
  if (outputBytes.byteLength > MAX_BROWSER_RESULT_BYTES)
    throw new Error(
      `This device's browser output limit is ${Math.round(MAX_BROWSER_RESULT_BYTES / 1024 / 1024)} MB. Use the desktop edition for larger results.`,
    );
  const blob = new Blob([outputBytes], { type: mimeType });
  return result(file, extension, mimeType, blob);
}

function outputName(fileName: string, extension: string): string {
  const lower = fileName.toLowerCase();
  const compound = [".tar.gz"].find((suffix) => lower.endsWith(suffix));
  const stem = compound ? fileName.slice(0, -compound.length) : fileName.replace(/\.[^.]+$/, "");
  return `${stem || "converted"}.${extension}`;
}

function result(file: File, extension: string, mimeType: string, blob: Blob): BrowserResult {
  if (blob.size <= 0) throw new Error("The conversion engine returned an empty output file.");
  if (blob.size > MAX_BROWSER_RESULT_BYTES)
    throw new Error(
      `This device's browser output limit is ${Math.round(MAX_BROWSER_RESULT_BYTES / 1024 / 1024)} MB. Use the desktop edition for larger results.`,
    );
  return {
    fileName: outputName(file.name, extension),
    mimeType,
    blob,
    sourceBytes: file.size,
    outputBytes: blob.size,
  };
}

function resizeDimensions(
  width: number,
  height: number,
  options: BrowserOptions,
): { width: number; height: number } {
  const widthLimit = options.width || width;
  const heightLimit = options.height || height;
  const scale = Math.min(1, widthLimit / width, heightLimit / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function assertPixelDimensions(width: number, height: number): void {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > MAX_PIXELS
  ) {
    throw new Error("This image exceeds the browser pixel safety limit for this device.");
  }
}

async function assertImageDimensions(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const is = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (is(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) && bytes.length >= 24) {
    assertPixelDimensions(view.getUint32(16), view.getUint32(20));
    return;
  }
  if (
    (is(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || is(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)) &&
    bytes.length >= 10
  ) {
    assertPixelDimensions(view.getUint16(6, true), view.getUint16(8, true));
    return;
  }
  if (is(0x42, 0x4d) && bytes.length >= 26) {
    const width = view.getInt32(18, true);
    const height = Math.abs(view.getInt32(22, true));
    assertPixelDimensions(width, height);
    return;
  }
  if (
    bytes.length >= 30 &&
    is(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50 &&
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x58
  ) {
    const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
    const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    assertPixelDimensions(width, height);
    return;
  }
  if (is(0xff, 0xd8)) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
          marker,
        )
      ) {
        if (length < 7) break;
        assertPixelDimensions(view.getUint16(offset + 5), view.getUint16(offset + 3));
        return;
      }
      offset += length;
    }
  }
}

async function decodeImage(file: File): Promise<ImageBitmap> {
  const lower = file.name.toLowerCase();
  await assertImageDimensions(file);
  if (/\.(heic|heif|hif|heifs)$/.test(lower) || /image\/hei[cf]/.test(file.type)) {
    const { heicTo } = await import("heic-to/next");
    const png = await heicTo({ blob: file, type: "image/png" });
    return createImageBitmap(png);
  }

  if (/\.(tif|tiff)$/.test(lower)) {
    const bytes = await file.arrayBuffer();
    const ifds = UTIF.decode(bytes);
    if (!ifds.length) throw new Error("The TIFF file contains no readable image page.");
    const width = Number(ifds[0].width);
    const height = Number(ifds[0].height);
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > MAX_PIXELS
    )
      throw new Error("The TIFF image exceeds the browser pixel safety limit.");
    UTIF.decodeImage(bytes, ifds[0]);
    const rgba = UTIF.toRGBA8(ifds[0]);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a TIFF decoding surface.");
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return createImageBitmap(blob);
  }

  try {
    return await createImageBitmap(file);
  } catch {
    const extension = file.name.includes(".") ? `.${file.name.split(".").pop()}` : "this file";
    throw new Error(
      `This browser cannot decode ${extension}. Try the desktop edition with its additional codecs.`,
    );
  }
}

function encodeBmp(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowBytes * height;
  const buffer = new ArrayBuffer(54 + pixelBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  view.setUint8(0, 0x42);
  view.setUint8(1, 0x4d);
  view.setUint32(2, 54 + pixelBytes, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);
  view.setInt32(38, 2835, true);
  view.setInt32(42, 2835, true);
  for (let y = 0; y < height; y += 1) {
    const sourceY = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const source = (sourceY * width + x) * 4;
      const destination = 54 + y * rowBytes + x * 3;
      const alpha = rgba[source + 3] / 255;
      bytes[destination] = Math.round(rgba[source + 2] * alpha + 255 * (1 - alpha));
      bytes[destination + 1] = Math.round(rgba[source + 1] * alpha + 255 * (1 - alpha));
      bytes[destination + 2] = Math.round(rgba[source] * alpha + 255 * (1 - alpha));
    }
  }
  return bytes;
}

function encodePpm(rgba: Uint8ClampedArray, width: number, height: number): Blob {
  const header = strToU8(`P6\n${width} ${height}\n255\n`);
  const pixels = new Uint8Array(width * height * 3);
  for (let source = 0, destination = 0; source < rgba.length; source += 4) {
    const alpha = rgba[source + 3] / 255;
    pixels[destination++] = Math.round(rgba[source] * alpha + 255 * (1 - alpha));
    pixels[destination++] = Math.round(rgba[source + 1] * alpha + 255 * (1 - alpha));
    pixels[destination++] = Math.round(rgba[source + 2] * alpha + 255 * (1 - alpha));
  }
  return new Blob(
    [
      header.buffer.slice(header.byteOffset, header.byteOffset + header.byteLength) as ArrayBuffer,
      pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength) as ArrayBuffer,
    ],
    { type: "image/x-portable-pixmap" },
  );
}

async function imageToPdf(png: Blob, file: File): Promise<BrowserResult> {
  const bytes = await png.arrayBuffer();
  const document = await PDFDocument.create();
  const image = await document.embedPng(bytes);
  const page = document.addPage([image.width, image.height]);
  page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  const pdfBytes = await document.save();
  const blob = new Blob(
    [
      pdfBytes.buffer.slice(
        pdfBytes.byteOffset,
        pdfBytes.byteOffset + pdfBytes.byteLength,
      ) as ArrayBuffer,
    ],
    { type: "application/pdf" },
  );
  return result(file, "pdf", "application/pdf", blob);
}

async function convertImage(
  file: File,
  targetId: string,
  options: BrowserOptions,
): Promise<BrowserResult> {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file exceeds the 75 MB browser limit.");
  const bitmap = await decodeImage(file);
  let canvas: OffscreenCanvas | undefined;
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS)
      throw new Error("This image exceeds the browser pixel safety limit for this device.");
    const dimensions = resizeDimensions(bitmap.width, bitmap.height, options);
    canvas = new OffscreenCanvas(dimensions.width, dimensions.height);
    const context = canvas.getContext("2d", {
      alpha: targetId !== "jpg" && targetId !== "bmp" && targetId !== "ppm",
    });
    if (!context) throw new Error("Could not create the image conversion surface.");
    if (["jpg", "bmp", "ppm"].includes(targetId)) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    if (targetId === "pdf") {
      const png = await canvas.convertToBlob({ type: "image/png" });
      return await imageToPdf(png, file);
    }

    if (["bmp", "ppm", "tiff", "gif"].includes(targetId)) {
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      if (targetId === "bmp") {
        const bmpBytes = encodeBmp(image.data, canvas.width, canvas.height);
        const blob = new Blob(
          [
            bmpBytes.buffer.slice(
              bmpBytes.byteOffset,
              bmpBytes.byteOffset + bmpBytes.byteLength,
            ) as ArrayBuffer,
          ],
          { type: "image/bmp" },
        );
        return result(file, "bmp", "image/bmp", blob);
      }
      if (targetId === "ppm")
        return result(
          file,
          "ppm",
          "image/x-portable-pixmap",
          encodePpm(image.data, canvas.width, canvas.height),
        );
      if (targetId === "tiff") {
        const pixels = new Uint8Array(image.data.length);
        pixels.set(image.data);
        const encoded = UTIF.encodeImage(pixels.buffer as ArrayBuffer, canvas.width, canvas.height);
        const blob = new Blob([encoded], { type: "image/tiff" });
        return result(file, "tiff", "image/tiff", blob);
      }
      const palette = quantize(image.data, 256, { format: "rgba4444", oneBitAlpha: true });
      const indexed = applyPalette(image.data, palette, { format: "rgba4444" });
      const encoder = GIFEncoder();
      encoder.writeFrame(indexed, canvas.width, canvas.height, { palette, delay: 0 });
      encoder.finish();
      const gifBytes = encoder.bytes();
      const blob = new Blob([gifBytes.slice().buffer as ArrayBuffer], { type: "image/gif" });
      return result(file, "gif", "image/gif", blob);
    }

    const mimeTypes: Record<string, string> = {
      jpg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      avif: "image/avif",
    };
    const mimeType = mimeTypes[targetId];
    if (!mimeType)
      throw new Error(`The browser converter does not implement ${targetId.toUpperCase()} yet.`);
    const blob = await canvas.convertToBlob({
      type: mimeType,
      quality: options.compression ? Math.max(0.01, Math.min(1, options.quality / 100)) : 1,
    });
    if (blob.type !== mimeType)
      throw new Error(`${targetId.toUpperCase()} encoding is not available in this browser.`);
    return result(file, targetId, mimeType, blob);
  } finally {
    bitmap.close();
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}

function safeArchivePath(path: string): string {
  if (!path || path.includes("\0")) return "";
  const normalized = path.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized)) return "";
  const parts = normalized.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) return "";
  return parts.join("/");
}

const BROWSER_ZIP_LIMITS = {
  maxEntries: MAX_ARCHIVE_FILES,
  maxCompressedBytes: MAX_FILE_BYTES,
  maxExpandedBytes: MAX_ARCHIVE_EXPANDED_BYTES,
  maxEntryBytes: MAX_ARCHIVE_ENTRY_BYTES,
  maxCompressionRatio: 500,
};

function inspectZip(bytes: Uint8Array): void {
  validateZipArchive(bytes, BROWSER_ZIP_LIMITS);
}

function unzipSafe(bytes: Uint8Array): Record<string, Uint8Array> {
  return unzipWithinLimits(bytes, BROWSER_ZIP_LIMITS);
}

async function gunzipBounded(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined")
    throw new Error(
      "Bounded GZIP extraction is unavailable in this browser. Use the desktop edition.",
    );
  const input = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.byteLength;
      if (total > MAX_ARCHIVE_EXPANDED_BYTES) {
        await reader.cancel();
        throw new Error(
          `The expanded GZIP data exceeds the ${Math.round(MAX_ARCHIVE_EXPANDED_BYTES / 1024 / 1024)} MB browser safety limit.`,
        );
      }
      chunks.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function parseTar(bytes: Uint8Array): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  let offset = 0;
  let totalBytes = 0;
  let count = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((value) => value === 0)) break;
    const decoder = new TextDecoder();
    const name = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, "");
    const prefix = decoder.decode(header.subarray(345, 500)).replace(/\0.*$/, "");
    const rawPath = prefix ? `${prefix}/${name}` : name;
    const path = safeArchivePath(rawPath);
    if (!path && rawPath.trim())
      throw new Error("The TAR contains an unsafe or invalid entry path.");
    const sizeText = decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeText || "0", 8);
    const type = header[156];
    if (!Number.isFinite(size) || size < 0 || size > MAX_ARCHIVE_ENTRY_BYTES)
      throw new Error("Invalid or oversized TAR entry.");
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.length) throw new Error("The TAR archive is truncated.");
    if (path && (type === 0 || type === 48)) {
      if (++count > MAX_ARCHIVE_FILES)
        throw new Error("This TAR contains too many entries for browser processing.");
      totalBytes += size;
      if (totalBytes > MAX_ARCHIVE_EXPANDED_BYTES)
        throw new Error(
          `The expanded TAR exceeds the ${Math.round(MAX_ARCHIVE_EXPANDED_BYTES / 1024 / 1024)} MB browser safety limit.`,
        );
      if (Object.hasOwn(files, path)) throw new Error("The TAR contains duplicate entry paths.");
      files[path] = bytes.subarray(dataStart, dataEnd);
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return files;
}

function createTar(files: Record<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const encoder = new TextEncoder();
  const writeText = (view: DataView, offset: number, length: number, value: string) => {
    const bytes = encoder.encode(value);
    new Uint8Array(view.buffer, view.byteOffset + offset, Math.min(length, bytes.length)).set(
      bytes.subarray(0, length),
    );
  };
  const writeOctal = (view: DataView, offset: number, length: number, value: number) => {
    const text = `${value
      .toString(8)
      .padStart(length - 1, "0")
      .slice(-(length - 1))}\0`;
    writeText(view, offset, length, text);
  };
  for (const [rawName, data] of Object.entries(files)) {
    const name = safeArchivePath(rawName);
    if (!name) continue;
    if (encoder.encode(name).length > 100)
      throw new Error(`TAR path is too long for the browser TAR writer: ${name}`);
    const header = new Uint8Array(512);
    const view = new DataView(header.buffer);
    writeText(view, 0, 100, name);
    writeOctal(view, 100, 8, 0o644);
    writeOctal(view, 108, 8, 0);
    writeOctal(view, 116, 8, 0);
    writeOctal(view, 124, 12, data.length);
    writeOctal(view, 136, 12, 0);
    header.fill(32, 148, 156);
    header[156] = 48;
    writeText(view, 257, 6, "ustar\0");
    writeText(view, 263, 2, "00");
    let checksum = 0;
    for (const byte of header) checksum += byte;
    writeOctal(view, 148, 8, checksum);
    chunks.push(header, data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding) chunks.push(new Uint8Array(padding));
  }
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

async function convertArchive(
  file: File,
  targetId: string,
  compression: boolean,
): Promise<BrowserResult> {
  const lower = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let files: Record<string, Uint8Array>;
  if (lower.endsWith(".zip")) {
    const unzipped = unzipSafe(bytes);
    files = {};
    for (const [path, content] of Object.entries(unzipped)) {
      const safe = safeArchivePath(path);
      if (safe && !path.endsWith("/")) files[safe] = content;
    }
  } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    files = parseTar(await gunzipBounded(bytes));
  } else if (lower.endsWith(".tar")) {
    files = parseTar(bytes);
  } else {
    throw new Error(
      "Browser archive conversion currently supports ZIP, TAR and TAR.GZ. Use the desktop edition for RAR, 7Z and other archive types.",
    );
  }
  const count = Object.keys(files).length;
  if (count > MAX_ARCHIVE_FILES) throw new Error("Archive entry limit exceeded.");
  const total = Object.values(files).reduce((sum, content) => sum + content.length, 0);
  if (total > MAX_ARCHIVE_EXPANDED_BYTES)
    throw new Error("Archive expansion exceeded the browser safety limit.");

  let output: Uint8Array;
  let mime: string;
  let extension: string;
  if (targetId === "zip") {
    output = zipSync(files, { level: compression ? 6 : 0 });
    mime = "application/zip";
    extension = "zip";
  } else if (targetId === "tar") {
    output = createTar(files);
    mime = "application/x-tar";
    extension = "tar";
  } else if (targetId === "tar-gz") {
    output = gzipSync(createTar(files), { level: compression ? 6 : 0 });
    mime = "application/gzip";
    extension = "tar.gz";
  } else {
    throw new Error("Unsupported browser archive output.");
  }
  const blob = new Blob(
    [output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer],
    { type: mime },
  );
  return result(file, extension, mime, blob);
}

function parseDelimited(source: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let cellCount = 0;
  const pushCell = () => {
    if (row.length >= MAX_TEXT_TABLE_COLUMNS || ++cellCount > MAX_TEXT_TABLE_CELLS) {
      throw new Error(
        `The delimited text exceeds this device's ${MAX_TEXT_TABLE_CELLS.toLocaleString()}-cell browser safety limit.`,
      );
    }
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    if (rows.length >= MAX_TEXT_JSON_RECORDS) {
      throw new Error(
        `The delimited text exceeds the ${MAX_TEXT_JSON_RECORDS.toLocaleString()}-row browser safety limit.`,
      );
    }
    rows.push(row);
    row = [];
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      pushCell();
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      pushRow();
    } else cell += char;
  }
  pushCell();
  if (row.some((value) => value.length) || rows.length === 0) {
    if (rows.length >= MAX_TEXT_JSON_RECORDS) {
      throw new Error(
        `The delimited text exceeds the ${MAX_TEXT_JSON_RECORDS.toLocaleString()}-row browser safety limit.`,
      );
    }
    rows.push(row);
  }
  return rows;
}

function assertJsonComplexity(source: string): number {
  let quoted = false;
  let escaped = false;
  let depth = 0;
  let tokens = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === "{" || char === "[") {
      depth += 1;
      tokens += 1;
      if (depth > MAX_TEXT_JSON_DEPTH)
        throw new Error(
          `JSON nesting exceeds the ${MAX_TEXT_JSON_DEPTH}-level browser safety limit.`,
        );
    } else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth < 0) throw new Error("The JSON structure is invalid.");
    } else if (char === "," || char === ":") {
      tokens += 1;
    }
    if (tokens > MAX_TEXT_JSON_TOKENS)
      throw new Error(
        `The JSON data exceeds this device's ${MAX_TEXT_JSON_TOKENS.toLocaleString()}-token browser safety limit.`,
      );
  }
  if (quoted || depth !== 0) throw new Error("The JSON structure is incomplete or invalid.");
  return tokens;
}

function parseBoundedJson(source: string): unknown {
  assertJsonComplexity(source);
  return JSON.parse(source) as unknown;
}

function parseBoundedJsonLines(source: string): unknown[] {
  const records: unknown[] = [];
  let totalTokens = 0;
  let start = 0;
  for (let index = 0; index <= source.length; index += 1) {
    if (index !== source.length && source[index] !== "\n" && source[index] !== "\r") continue;
    const line = source.slice(start, index).trim();
    if (line) {
      if (records.length >= MAX_TEXT_JSON_RECORDS)
        throw new Error(
          `The JSON Lines file exceeds the ${MAX_TEXT_JSON_RECORDS.toLocaleString()}-record browser safety limit.`,
        );
      totalTokens += assertJsonComplexity(line);
      if (totalTokens > MAX_TEXT_JSON_TOKENS)
        throw new Error(
          `The JSON Lines file exceeds this device's ${MAX_TEXT_JSON_TOKENS.toLocaleString()}-token browser safety limit.`,
        );
      records.push(JSON.parse(line) as unknown);
    }
    if (source[index] === "\r" && source[index + 1] === "\n") index += 1;
    start = index + 1;
  }
  return records;
}

function jsonRecordsToRows(records: unknown): string[][] {
  const list = Array.isArray(records) ? records : [records];
  if (list.length > MAX_TEXT_JSON_RECORDS)
    throw new Error(
      `The JSON data exceeds the ${MAX_TEXT_JSON_RECORDS.toLocaleString()}-record browser safety limit.`,
    );
  const headerSet = new Set<string>();
  for (const record of list) {
    if (record === null || typeof record !== "object") continue;
    for (const key of Object.keys(record)) {
      headerSet.add(key);
      if (headerSet.size > MAX_TEXT_TABLE_COLUMNS)
        throw new Error(
          `JSON records exceed the ${MAX_TEXT_TABLE_COLUMNS.toLocaleString()}-column browser safety limit.`,
        );
    }
  }
  const headers = [...headerSet];
  if ((list.length + 1) * Math.max(1, headers.length) > MAX_TEXT_TABLE_CELLS)
    throw new Error(
      `The JSON data exceeds this device's ${MAX_TEXT_TABLE_CELLS.toLocaleString()}-cell browser safety limit.`,
    );
  return [
    headers,
    ...list.map((record) =>
      headers.map((header) => {
        const value =
          record !== null && typeof record === "object"
            ? (record as Record<string, unknown>)[header]
            : undefined;
        return value === null || value === undefined
          ? ""
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
      }),
    ),
  ];
}

function stringifyDelimited(rows: string[][], delimiter: string): string {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? "");
          return /["\r\n]/.test(text) || text.includes(delimiter)
            ? `"${text.replace(/"/g, '""')}"`
            : text;
        })
        .join(delimiter),
    )
    .join("\r\n");
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripHtml(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToMarkdown(value: string): string {
  return value
    .replace(
      /<h([1-6])\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi,
      (_, level: string, content: string) =>
        `${"#".repeat(Number(level))} ${stripHtml(content)}\n\n`,
    )
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/(strong|b)>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/(em|i)>/gi, "*$2*")
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_, href: string, content: string) => `[${stripHtml(content)}](${href})`,
    )
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, content: string) => `- ${stripHtml(content)}\n`)
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|ul|ol|table|tr)>/gi, "\n\n")
    .replace(/<t[dh]\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function markdownToHtml(value: string): string {
  const escaped = htmlEscape(value);
  const blocks = escaped.split(/\n{2,}/).map((block) => {
    const heading = block.match(/^(#{1,6})\s+(.+)$/);
    if (heading) return `<h${heading[1].length}>${heading[2]}</h${heading[1].length}>`;
    if (/^(?:- |\* )/m.test(block)) {
      const items = block
        .split("\n")
        .filter((line) => /^(?:- |\* )/.test(line))
        .map((line) => `<li>${line.replace(/^(?:- |\* )/, "")}</li>`)
        .join("");
      return `<ul>${items}</ul>`;
    }
    const inline = block
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^ )]+)\)/g, '<a href="$2">$1</a>');
    return `<p>${inline.replace(/\n/g, "<br>")}</p>`;
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${blocks.join("\n")}</body></html>`;
}

async function textToPdf(text: string): Promise<Blob> {
  if (text.length > MAX_PDF_TEXT_CHARACTERS)
    throw new Error(
      "Text is too large to generate a safe browser PDF. Reduce the input size or use the CLI.",
    );
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const fontSize = 10;
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 48;
  const maxChars = 100;
  const lines = text.split(/\r?\n/).flatMap((line) => {
    if (line.length <= maxChars) return [line];
    const wrapped: string[] = [];
    for (let index = 0; index < line.length; index += maxChars)
      wrapped.push(line.slice(index, index + maxChars));
    return wrapped;
  });
  if (lines.length > 52_000) throw new Error("The PDF would exceed the browser page safety limit.");
  let page = document.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  for (const line of lines) {
    if (y < margin) {
      page = document.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    try {
      page.drawText(line, { x: margin, y, size: fontSize, font, color: rgb(0.12, 0.13, 0.15) });
    } catch {
      page.drawText(line.replace(/[^\x20-\x7E]/g, "?"), {
        x: margin,
        y,
        size: fontSize,
        font,
        color: rgb(0.12, 0.13, 0.15),
      });
    }
    y -= 14;
  }
  const bytes = await document.save();
  return new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    { type: "application/pdf" },
  );
}

async function convertTextOrData(file: File, targetId: string): Promise<BrowserResult> {
  if (file.size > MAX_TEXT_INPUT_BYTES)
    throw new Error(
      `Browser text conversion is limited to ${Math.round(MAX_TEXT_INPUT_BYTES / 1024 / 1024)} MB per file on this device. Use the CLI for larger text files.`,
    );
  const source = await file.text();
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
  const inputMime = file.type.toLowerCase().split(";")[0].trim();
  const isHtmlInput =
    [".html", ".htm", ".xhtml"].includes(extension) ||
    ["text/html", "application/xhtml+xml"].includes(inputMime);
  const isXmlInput =
    [".xml", ".xhtml"].includes(extension) ||
    ["application/xml", "text/xml", "application/xhtml+xml"].includes(inputMime);
  let output = source;
  let mime = "text/plain";
  const outputExtension = targetId;

  if (targetId === "pdf") {
    const text = isHtmlInput || isXmlInput ? stripHtml(source) : source;
    const blob = await textToPdf(text);
    return result(file, "pdf", "application/pdf", blob);
  }

  const isTable =
    [".csv", ".tsv"].includes(extension) ||
    ["text/csv", "text/tab-separated-values"].includes(inputMime);
  const isJson =
    [".json", ".jsonl", ".ndjson"].includes(extension) ||
    ["application/json", "application/x-ndjson"].includes(inputMime);
  const isTsvInput = extension === ".tsv" || inputMime === "text/tab-separated-values";
  const isLineJsonInput =
    [".jsonl", ".ndjson"].includes(extension) || inputMime === "application/x-ndjson";
  if (["csv", "tsv"].includes(targetId)) {
    let rows: string[][];
    if (isJson) {
      const records = !isLineJsonInput ? parseBoundedJson(source) : parseBoundedJsonLines(source);
      rows = jsonRecordsToRows(records);
    } else if (isTable) {
      rows = parseDelimited(source, isTsvInput ? "\t" : ",");
    } else {
      throw new Error("CSV/TSV output requires a CSV, TSV or JSON input.");
    }
    output = stringifyDelimited(rows, targetId === "tsv" ? "\t" : ",");
    mime = targetId === "tsv" ? "text/tab-separated-values" : "text/csv";
  } else if (targetId === "json") {
    if (isTable) {
      const rows = parseDelimited(source, isTsvInput ? "\t" : ",");
      const headers = rows.shift() ?? [];
      const records = rows
        .filter((row) => row.some((cell) => cell !== ""))
        .map((row) =>
          Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])),
        );
      output = JSON.stringify(records);
    } else if (isLineJsonInput) {
      output = JSON.stringify(parseBoundedJsonLines(source));
    } else if (isJson) output = JSON.stringify(parseBoundedJson(source));
    else throw new Error("JSON output requires a JSON, JSONL, CSV or TSV input.");
    mime = "application/json";
  } else if (targetId === "html") {
    const isMarkdownInput = [".md", ".markdown"].includes(extension);
    const body = isHtmlInput
      ? source
      : isMarkdownInput
        ? markdownToHtml(source).replace(/^<!doctype html>[\s\S]*?<body>|<\/body>[\s\S]*$/gi, "")
        : `<pre>${htmlEscape(source)}</pre>`;
    output = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)}</title></head><body>${body}</body></html>`;
    mime = "text/html";
  } else if (targetId === "txt") {
    output = isHtmlInput || isXmlInput ? stripHtml(source) : source;
    mime = "text/plain";
  } else if (targetId === "md") {
    output = isHtmlInput ? htmlToMarkdown(source) : isXmlInput ? stripHtml(source) : source;
    mime = "text/markdown";
  } else {
    throw new Error(`Unsupported text conversion: ${targetId}`);
  }

  const blob = new Blob([output], { type: `${mime};charset=utf-8` });
  if (blob.size > MAX_TEXT_OUTPUT_BYTES)
    throw new Error("The converted text output exceeds the 16 MB browser safety limit.");
  return result(file, outputExtension, mime, blob);
}

async function convertPdf(
  file: File,
  targetId: string,
  options: BrowserOptions,
): Promise<BrowserResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (targetId === "pdf") {
    const document = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    if (document.getPageCount() > MAX_PDF_PAGES)
      throw new Error(`PDF re-saving is limited to ${MAX_PDF_PAGES} pages in the browser.`);
    const saved = await document.save({ useObjectStreams: true });
    const blob = new Blob(
      [saved.buffer.slice(saved.byteOffset, saved.byteOffset + saved.byteLength) as ArrayBuffer],
      { type: "application/pdf" },
    );
    return result(file, "pdf", "application/pdf", blob);
  }
  const pdfjs = await import("pdfjs-dist");
  const pdfWorkerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loadingTask = pdfjs.getDocument({ data: bytes, useSystemFonts: true });
  try {
    const document = await loadingTask.promise;
    if (document.numPages > MAX_PDF_PAGES)
      throw new Error(`Browser PDF processing is limited to ${MAX_PDF_PAGES} pages.`);
    if (targetId === "pdf-ocr-txt") {
      if (document.numPages > 50)
        throw new Error(
          "OCR in the browser is limited to 50 pages per PDF. Use the CLI for larger documents.",
        );
      const { createWorker } = await import("tesseract.js");
      const ocr = await createWorker("eng");
      try {
        const pages: string[] = [];
        for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
          const page = await document.getPage(pageNumber);
          const viewport = page.getViewport({ scale: 1.2 });
          if (viewport.width * viewport.height > MAX_PIXELS)
            throw new Error(`PDF page ${pageNumber} exceeds the browser OCR pixel limit.`);
          const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("Could not create the PDF OCR surface.");
          await page.render({
            canvas: null,
            canvasContext: context as unknown as CanvasRenderingContext2D,
            viewport,
          }).promise;
          const image = await canvas.convertToBlob({ type: "image/png" });
          const recognised = await ocr.recognize(image);
          pages.push(
            `Page ${pageNumber} (confidence ${Math.round(recognised.data.confidence)}%)\n${recognised.data.text.trim()}`,
          );
          if (pages.reduce((total, entry) => total + entry.length, 0) > MAX_PDF_TEXT_CHARACTERS)
            throw new Error("OCR text exceeds the browser output safety limit.");
          page.cleanup();
          canvas.width = 1;
          canvas.height = 1;
        }
        const blob = new Blob([pages.join("\n\n")], { type: "text/plain;charset=utf-8" });
        return result(file, "txt", "text/plain", blob);
      } finally {
        await ocr.terminate();
      }
    }
    if (targetId === "pdf-txt") {
      if (document.numPages > 500)
        throw new Error("Browser PDF text extraction is limited to 500 pages.");
      const pages: string[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const strings = textContent.items.map((item: unknown) => {
          if (item && typeof item === "object" && "str" in item)
            return String((item as { str: string }).str);
          return "";
        });
        pages.push(strings.join(" "));
        page.cleanup();
      }
      const text = pages.join("\n\n--- Page break ---\n\n");
      if (text.length > MAX_PDF_TEXT_CHARACTERS)
        throw new Error("The extracted PDF text exceeds the browser output safety limit.");
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      return result(file, "txt", "text/plain", blob);
    }
    if (targetId === "pdf-html") {
      if (document.numPages > 500)
        throw new Error("Browser PDF text export is limited to 500 pages.");
      const pages: string[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const text = textContent.items
          .map((item: unknown) => {
            if (item && typeof item === "object" && "str" in item)
              return String((item as { str: string }).str);
            return "";
          })
          .join(" ")
          .trim();
        pages.push(`<section><h2>Page ${pageNumber}</h2><p>${htmlEscape(text)}</p></section>`);
        page.cleanup();
      }
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)}</title></head><body>${pages.join("\n")}</body></html>`;
      if (html.length > MAX_PDF_TEXT_CHARACTERS)
        throw new Error("The extracted PDF HTML exceeds the browser output safety limit.");
      return result(
        file,
        "html",
        "text/html",
        new Blob([html], { type: "text/html;charset=utf-8" }),
      );
    }
    if (targetId === "pdf-md") {
      if (document.numPages > 500)
        throw new Error("Browser PDF Markdown export is limited to 500 pages.");
      const pages: string[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const text = textContent.items
          .map((item: unknown) => {
            if (item && typeof item === "object" && "str" in item)
              return String((item as { str: string }).str);
            return "";
          })
          .join(" ")
          .trim();
        pages.push(`## Page ${pageNumber}\n\n${text}`);
        page.cleanup();
      }
      const markdown = pages.join("\n\n");
      if (markdown.length > MAX_PDF_TEXT_CHARACTERS)
        throw new Error("The extracted PDF Markdown exceeds the browser output safety limit.");
      return result(
        file,
        "md",
        "text/markdown",
        new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
      );
    }
    if (targetId === "pdf-png" || targetId === "pdf-jpg" || targetId.startsWith("pdf-pages:")) {
      if (document.numPages > 150)
        throw new Error("This PDF has more than 150 pages. Split it or use the desktop edition.");
      const images: Record<string, Uint8Array> = {};
      let totalPageBytes = 0;
      const usesMagick = targetId.startsWith("pdf-pages:");
      const magickFormat = usesMagick ? targetId.slice("pdf-pages:".length) : "";
      const legacyJpg = targetId === "pdf-jpg";
      const outputExtension = usesMagick
        ? extensionForMagickFormat(magickFormat.toUpperCase())
        : legacyJpg
          ? "jpg"
          : "png";
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.35 });
        if (viewport.width * viewport.height > MAX_PIXELS)
          throw new Error(`PDF page ${pageNumber} exceeds the browser pixel limit.`);
        const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Could not create PDF page rendering surface.");
        await page.render({
          canvas: null,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
        const png = await canvas.convertToBlob({ type: "image/png" });
        totalPageBytes += png.size;
        if (totalPageBytes > MAX_PDF_ARCHIVE_BYTES)
          throw new Error("Rendered PDF pages exceed this device's browser archive limit.");
        let pageBytes: Uint8Array;
        if (usesMagick) {
          const pageFile = new File([png], `page-${String(pageNumber).padStart(4, "0")}.png`, {
            type: "image/png",
          });
          const converted = await convertWithMagick(pageFile, `magick:${magickFormat}`, options);
          pageBytes = new Uint8Array(await converted.blob.arrayBuffer());
        } else {
          const blob = legacyJpg
            ? await canvas.convertToBlob({ type: "image/jpeg", quality: options.quality / 100 })
            : png;
          pageBytes = new Uint8Array(await blob.arrayBuffer());
        }
        totalPageBytes += usesMagick ? pageBytes.byteLength : 0;
        if (totalPageBytes > MAX_PDF_ARCHIVE_BYTES)
          throw new Error("Converted PDF pages exceed this device's browser archive limit.");
        images[`page-${String(pageNumber).padStart(4, "0")}.${outputExtension}`] = pageBytes;
        page.cleanup();
        canvas.width = 1;
        canvas.height = 1;
      }
      const zip = zipSync(images, { level: 1 });
      if (zip.byteLength > MAX_PDF_ARCHIVE_BYTES)
        throw new Error("The rendered PDF archive exceeds this device's browser output limit.");
      const blob = new Blob(
        [zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer],
        { type: "application/zip" },
      );
      return result(file, "zip", "application/zip", blob);
    }
  } finally {
    await loadingTask.destroy();
  }
  throw new Error("Unsupported PDF operation.");
}

async function convertImageToPdfWithMagick(
  file: File,
  options: BrowserOptions,
): Promise<BrowserResult> {
  const imageFormats = await getImageFormatCapabilities();
  const extension = `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`;
  const sourceIsReadable =
    imageFormats.some(
      (format) =>
        format.supportsReading &&
        (format.extensions.includes(extension) ||
          (Boolean(file.type) && format.mimeType === file.type)),
    ) ||
    ([".heic", ".heif", ".hif", ".heifs"].includes(extension) &&
      imageFormats.some(
        (format) => format.supportsReading && format.moduleFormat.toUpperCase() === "PNG",
      ));
  if (
    !sourceIsReadable ||
    !imageFormats.some(
      (format) => format.supportsWriting && format.moduleFormat.toUpperCase() === "PNG",
    )
  ) {
    return convertImage(file, "pdf", options);
  }
  const png = await convertWithMagick(file, "magick:png", options);
  return imageToPdf(png.blob, file);
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    );
}

async function inspectFileAsText(file: File): Promise<BrowserResult> {
  const sample = new Uint8Array(
    await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer(),
  );
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(sample);
  const printableRatio = sample.length
    ? sample.filter(
        (byte) =>
          byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126) || byte >= 160,
      ).length / sample.length
    : 0;
  const strings = String.fromCharCode(...sample.slice(0, 65536)).match(/[\x20-\x7E]{5,}/g) ?? [];
  const uniqueStrings = [...new Set(strings)].slice(0, 250);
  const hex = [...sample.slice(0, 64)].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
  const report = [
    `AnyToAny file inspection`,
    `Name: ${file.name}`,
    `MIME type: ${file.type || "not supplied by browser"}`,
    `Size: ${file.size} bytes`,
    `Last modified: ${file.lastModified ? new Date(file.lastModified).toISOString() : "unknown"}`,
    `Sample: first ${sample.length} bytes of ${file.size}`,
    `Text-like sample: ${Math.round(printableRatio * 100)}% printable bytes`,
    "",
    "Readable embedded strings (first 250 matches):",
    uniqueStrings.length
      ? uniqueStrings.join("\n")
      : "No readable ASCII strings found in the sample.",
    "",
    "Header bytes (hex):",
    hex || "Empty file",
    "",
    "This is a diagnostic text view, not a semantic conversion. Use a matching parser or codec for faithful document, media, archive, font, CAD or 3D conversion.",
  ];
  if (printableRatio > 0.88 && decoded.trim())
    report.splice(7, 0, "", "UTF-8 text preview:", decoded.slice(0, 16000));
  const blob = new Blob([report.join("\n")], { type: "text/plain;charset=utf-8" });
  return result(file, "txt", "text/plain", blob);
}

async function convertDocx(file: File, targetId: string): Promise<BrowserResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  inspectZip(bytes);
  const mammoth = await import("mammoth");
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  if (targetId === "document-txt" || targetId === "docx-txt") {
    const extracted = await mammoth.extractRawText({ arrayBuffer });
    const blob = new Blob([extracted.value], { type: "text/plain;charset=utf-8" });
    return result(file, "txt", "text/plain", blob);
  }
  if (targetId === "document-html" || targetId === "docx-html") {
    const converted = await mammoth.convertToHtml({ arrayBuffer });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)}</title></head><body>${converted.value}</body></html>`;
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    return result(file, "html", "text/html", blob);
  }
  if (targetId === "document-md" || targetId === "docx-md") {
    const converted = await mammoth.convertToHtml({ arrayBuffer });
    const markdown = htmlToMarkdown(converted.value);
    return result(
      file,
      "md",
      "text/markdown",
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
  }
  if (targetId === "document-pdf" || targetId === "docx-pdf") {
    const extracted = await mammoth.extractRawText({ arrayBuffer });
    return result(file, "pdf", "application/pdf", await textToPdf(extracted.value));
  }
  throw new Error("Unsupported DOCX operation.");
}

async function convertOdt(file: File, targetId: string): Promise<BrowserResult> {
  const archive = unzipSafe(new Uint8Array(await file.arrayBuffer()));
  const contentBytes = archive["content.xml"];
  if (!contentBytes) throw new Error("The OpenDocument package does not contain content.xml.");
  const xml = strFromU8(contentBytes);
  const paragraphs = [...xml.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/gi)]
    .map((match) => {
      const element = match[1].toLowerCase();
      const level = Number(match[2].match(/text:outline-level=["'](\d+)["']/i)?.[1] ?? 2);
      const value = decodeXmlText(
        match[3]
          .replace(/<text:line-break\s*\/>/gi, "\n")
          .replace(/<text:tab\s*\/>/gi, "\t")
          .replace(/<text:s\s*\/>/gi, " ")
          .replace(/<text:s\b[^>]*text:c=["'](\d+)["'][^>]*\/>/gi, (_, count: string) =>
            " ".repeat(Math.min(20, Number(count))),
          )
          .replace(/<[^>]+>/g, ""),
      ).trim();
      return { element, level: Math.max(1, Math.min(6, level)), value };
    })
    .filter((entry) => entry.value);
  const markdown = paragraphs
    .map((entry) =>
      entry.element === "h" ? `${"#".repeat(entry.level)} ${entry.value}` : entry.value,
    )
    .join("\n\n");
  const plain = paragraphs.map((entry) => entry.value).join("\n\n");
  if (targetId === "document-txt" || targetId === "odt-txt")
    return result(
      file,
      "txt",
      "text/plain",
      new Blob([plain], { type: "text/plain;charset=utf-8" }),
    );
  if (targetId === "document-md" || targetId === "odt-md")
    return result(
      file,
      "md",
      "text/markdown",
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
  if (targetId === "document-html" || targetId === "odt-html")
    return result(
      file,
      "html",
      "text/html",
      new Blob([markdownToHtml(markdown)], { type: "text/html;charset=utf-8" }),
    );
  if (targetId === "document-pdf" || targetId === "odt-pdf")
    return result(file, "pdf", "application/pdf", await textToPdf(plain));
  throw new Error("Unsupported OpenDocument conversion.");
}

function assertWorkbookLimits(
  workbook: import("xlsx").WorkBook,
  XLSX: typeof import("xlsx"),
): void {
  if (!workbook.SheetNames.length) throw new Error("The workbook contains no readable sheets.");
  if (workbook.SheetNames.length > MAX_WORKBOOK_SHEETS)
    throw new Error(`The workbook exceeds the ${MAX_WORKBOOK_SHEETS}-sheet browser safety limit.`);
  let cellCount = 0;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const reference = sheet?.["!ref"];
    if (!reference) continue;
    const range = XLSX.utils.decode_range(reference);
    const rows = range.e.r - range.s.r + 1;
    const columns = range.e.c - range.s.c + 1;
    if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) || rows < 1 || columns < 1)
      throw new Error(`The workbook contains an invalid range in sheet ${name}.`);
    cellCount += rows * columns;
    if (cellCount > MAX_WORKBOOK_CELLS)
      throw new Error(
        `The workbook exceeds this device's ${MAX_WORKBOOK_CELLS.toLocaleString()}-cell browser safety limit.`,
      );
  }
}

function assertWorkbookOutputSize(value: string | Uint8Array): void {
  const size =
    typeof value === "string" ? new TextEncoder().encode(value).byteLength : value.byteLength;
  if (size > MAX_WORKBOOK_OUTPUT_BYTES)
    throw new Error(
      "The spreadsheet output exceeds the 16 MB browser output limit. Use the desktop edition for larger workbooks.",
    );
}

async function convertSpreadsheet(file: File, targetId: string): Promise<BrowserResult> {
  const sourceExtension = getFileExtension(file.name).replace(/^\./, "");
  const sourceBytes = new Uint8Array(await file.arrayBuffer());
  if (["xlsx", "xlsm", "ods", "ots"].includes(sourceExtension)) {
    validateZipArchive(sourceBytes, {
      ...BROWSER_ZIP_LIMITS,
      maxExpandedBytes: MAX_WORKBOOK_EXPANDED_BYTES,
      maxEntryBytes: Math.min(MAX_WORKBOOK_EXPANDED_BYTES, 16 * 1024 * 1024),
      maxEntries: 2_000,
    });
  }
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(sourceBytes, {
    type: "array",
    cellDates: true,
    raw: false,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellNF: false,
    bookFiles: false,
    bookVBA: false,
  });
  assertWorkbookLimits(workbook, XLSX);
  const sheets = workbook.SheetNames.map((name) => ({ name, sheet: workbook.Sheets[name] }));
  const extension = targetId.slice("sheet:".length);
  const mimeTypes: Record<string, string> = {
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel",
    ods: "application/vnd.oasis.opendocument.spreadsheet",
    csv: "text/csv",
    tsv: "text/tab-separated-values",
    json: "application/json",
    html: "text/html",
    md: "text/markdown",
    txt: "text/plain",
    pdf: "application/pdf",
  };
  if (extension === "pdf") {
    const report = sheets
      .map(({ name, sheet }) => `## ${name}\n${XLSX.utils.sheet_to_csv(sheet, { FS: "\t" })}`)
      .join("\n\n");
    assertWorkbookOutputSize(report);
    return result(file, "pdf", mimeTypes.pdf, await textToPdf(report));
  }
  if (extension === "csv" || extension === "tsv") {
    const output = XLSX.utils.sheet_to_csv(sheets[0].sheet, {
      FS: extension === "tsv" ? "\t" : ",",
    });
    assertWorkbookOutputSize(output);
    return result(
      file,
      extension,
      mimeTypes[extension],
      new Blob([output], { type: `${mimeTypes[extension]};charset=utf-8` }),
    );
  }
  if (extension === "json") {
    const output = JSON.stringify(
      Object.fromEntries(
        sheets.map(({ name, sheet }) => [name, XLSX.utils.sheet_to_json(sheet, { defval: null })]),
      ),
      null,
      2,
    );
    assertWorkbookOutputSize(output);
    return result(
      file,
      "json",
      mimeTypes.json,
      new Blob([output], { type: "application/json;charset=utf-8" }),
    );
  }
  if (extension === "html") {
    const output = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${htmlEscape(file.name)}</title></head><body>${sheets.map(({ name, sheet }) => `<section><h2>${htmlEscape(name)}</h2>${XLSX.utils.sheet_to_html(sheet)}</section>`).join("\n")}</body></html>`;
    assertWorkbookOutputSize(output);
    return result(
      file,
      "html",
      mimeTypes.html,
      new Blob([output], { type: "text/html;charset=utf-8" }),
    );
  }
  if (extension === "md") {
    const output = sheets
      .map(({ name, sheet }) => {
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as unknown[][];
        const values = rows.map((row) =>
          row.map((cell) =>
            String(cell ?? "")
              .replace(/\|/g, "\\|")
              .replace(/[\r\n]+/g, " "),
          ),
        );
        if (!values.length) return `## ${name}\n\n`;
        const width = values.reduce((max, row) => Math.max(max, row.length), 1);
        const normalized = values.map((row) => [
          ...row,
          ...Array(Math.max(0, width - row.length)).fill(""),
        ]);
        const header = normalized[0];
        const divider = header.map(() => "---");
        return `## ${name}\n\n| ${header.join(" | ")} |\n| ${divider.join(" | ")} |\n${normalized
          .slice(1)
          .map((row) => `| ${row.join(" | ")} |`)
          .join("\n")}`;
      })
      .join("\n\n");
    assertWorkbookOutputSize(output);
    return result(
      file,
      "md",
      mimeTypes.md,
      new Blob([output], { type: "text/markdown;charset=utf-8" }),
    );
  }
  if (extension === "txt") {
    const output = sheets
      .map(({ name, sheet }) => `## ${name}\n${XLSX.utils.sheet_to_csv(sheet, { FS: "\t" })}`)
      .join("\n\n");
    assertWorkbookOutputSize(output);
    return result(
      file,
      "txt",
      mimeTypes.txt,
      new Blob([output], { type: "text/plain;charset=utf-8" }),
    );
  }
  if (!["xlsx", "xls", "ods"].includes(extension))
    throw new Error(`Unsupported spreadsheet output: ${extension}`);
  const output = XLSX.write(workbook, {
    bookType: extension as "xlsx" | "xls" | "ods",
    type: "array",
  });
  assertWorkbookOutputSize(output);
  const blob = new Blob([output], { type: mimeTypes[extension] });
  return result(file, extension, mimeTypes[extension], blob);
}

function resolveEpubResource(opfPath: string, href: string): string {
  let decodedHref: string;
  try {
    decodedHref = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? "");
  } catch {
    return "";
  }
  const resolved = opfPath.split("/").slice(0, -1);
  for (const segment of decodedHref.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!resolved.length) return "";
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  const result = resolved.join("/");
  return safeArchivePath(result);
}

async function convertEpub(file: File, targetId: string): Promise<BrowserResult> {
  const archive = unzipSafe(new Uint8Array(await file.arrayBuffer()));
  const container = archive["META-INF/container.xml"];
  if (!container) throw new Error("The EPUB package is missing META-INF/container.xml.");
  const containerXml = strFromU8(container);
  const rawOpfPath = containerXml.match(/<rootfile\b[^>]*full-path=["']([^"']+)["']/i)?.[1];
  const opfPath = rawOpfPath ? safeArchivePath(rawOpfPath) : "";
  if (!opfPath || !archive[opfPath])
    throw new Error("The EPUB package's OPF manifest could not be found.");
  const opf = strFromU8(archive[opfPath]);
  const manifest = new Map<string, string>();
  for (const match of opf.matchAll(/<item\b([^>]*)\/?\s*>/gi)) {
    const attributes = match[1];
    const id = attributes.match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = attributes.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const mediaType = attributes.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] ?? "";
    if (id && href && (mediaType.includes("html") || /\.(xhtml|html|htm)$/i.test(href)))
      manifest.set(id, resolveEpubResource(opfPath, href));
  }
  const spineIds = [...opf.matchAll(/<itemref\b[^>]*\bidref=["']([^"']+)["']/gi)].map(
    (match) => match[1],
  );
  const chapterPaths = spineIds
    .map((id) => manifest.get(id))
    .filter((name): name is string => Boolean(name && archive[name]));
  if (!chapterPaths.length)
    throw new Error("The EPUB reading order contains no readable XHTML chapters.");
  if (chapterPaths.length > MAX_PRESENTATION_SLIDES)
    throw new Error(
      `EPUB chapter count exceeds the ${MAX_PRESENTATION_SLIDES}-chapter browser safety limit.`,
    );
  const chapters = chapterPaths.map((name, index) => {
    const source = strFromU8(archive[name]);
    const body = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? source;
    const clean = body
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
    return {
      number: index + 1,
      html: clean,
      markdown: htmlToMarkdown(clean),
      text: stripHtml(clean),
    };
  });
  const epubTextSize = chapters.reduce(
    (total, chapter) => total + chapter.text.length + chapter.markdown.length + chapter.html.length,
    0,
  );
  if (epubTextSize > MAX_PDF_TEXT_CHARACTERS * 3)
    throw new Error("EPUB extracted content exceeds the browser output safety limit.");
  if (targetId === "ebook-txt")
    return result(
      file,
      "txt",
      "text/plain",
      new Blob([chapters.map((chapter) => chapter.text).join("\n\n")], {
        type: "text/plain;charset=utf-8",
      }),
    );
  if (targetId === "ebook-md")
    return result(
      file,
      "md",
      "text/markdown",
      new Blob(
        [
          chapters
            .map((chapter) => `## Chapter ${chapter.number}\n\n${chapter.markdown}`)
            .join("\n\n"),
        ],
        { type: "text/markdown;charset=utf-8" },
      ),
    );
  if (targetId === "ebook-html") {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)}</title></head><body>${chapters.map((chapter) => `<section><h1>Chapter ${chapter.number}</h1>${chapter.html}</section>`).join("\n")}</body></html>`;
    return result(file, "html", "text/html", new Blob([html], { type: "text/html;charset=utf-8" }));
  }
  if (targetId === "ebook-pdf")
    return result(
      file,
      "pdf",
      "application/pdf",
      await textToPdf(
        chapters.map((chapter) => `Chapter ${chapter.number}\n${chapter.text}`).join("\n\n"),
      ),
    );
  throw new Error("Unsupported EPUB conversion.");
}

async function convertPresentation(file: File, targetId: string): Promise<BrowserResult> {
  const files = unzipSafe(new Uint8Array(await file.arrayBuffer()));
  const slideNames = getPresentationSlideOrder(
    files["ppt/presentation.xml"] ? strFromU8(files["ppt/presentation.xml"]) : "",
    files["ppt/_rels/presentation.xml.rels"]
      ? strFromU8(files["ppt/_rels/presentation.xml.rels"])
      : "",
    Object.keys(files),
  );
  if (!slideNames.length) throw new Error("No readable PowerPoint slide XML was found.");
  if (slideNames.length > MAX_PRESENTATION_SLIDES)
    throw new Error(
      `Presentation exceeds the ${MAX_PRESENTATION_SLIDES}-slide browser safety limit.`,
    );
  const slides = slideNames.map((name, index) => {
    const xml = strFromU8(files[name]);
    const paragraphs = [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
      .map((paragraph) =>
        [...paragraph[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
          .map((match) => decodeXmlText(match[1]))
          .join(""),
      )
      .filter((paragraph) => paragraph.length > 0);
    const text = paragraphs.join("\n");
    return { number: index + 1, text: text || "[No text found on this slide]" };
  });
  if (slides.reduce((total, slide) => total + slide.text.length, 0) > MAX_PDF_TEXT_CHARACTERS)
    throw new Error("Presentation text exceeds the browser output safety limit.");
  if (targetId === "presentation-txt") {
    const blob = new Blob(
      [slides.map((slide) => `Slide ${slide.number}\n${slide.text}`).join("\n\n")],
      { type: "text/plain;charset=utf-8" },
    );
    return result(file, "txt", "text/plain", blob);
  }
  if (targetId === "presentation-md") {
    const markdown = slides
      .map((slide) => `## Slide ${slide.number}\n\n${slide.text}`)
      .join("\n\n");
    return result(
      file,
      "md",
      "text/markdown",
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
  }
  if (targetId === "presentation-html") {
    const sections = slides
      .map(
        (slide) =>
          `<section><h2>Slide ${slide.number}</h2><p>${htmlEscape(slide.text)}</p></section>`,
      )
      .join("\n");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)}</title></head><body>${sections}</body></html>`;
    return result(file, "html", "text/html", new Blob([html], { type: "text/html;charset=utf-8" }));
  }
  if (targetId === "presentation-pdf") {
    const report = slides.map((slide) => `Slide ${slide.number}\n${slide.text}`).join("\n\n");
    return result(file, "pdf", "application/pdf", await textToPdf(report));
  }
  throw new Error("Unsupported PowerPoint conversion.");
}

async function recogniseImageText(file: File): Promise<BrowserResult> {
  const { createWorker } = await import("tesseract.js");
  let image: ImageBitmap;
  try {
    image = await decodeImage(file);
  } catch (decodeError) {
    try {
      const converted = await convertWithMagick(file, "magick:png", {
        quality: 90,
        compression: true,
        metadata: "strip",
      });
      image = await createImageBitmap(converted.blob);
    } catch {
      throw new Error(
        decodeError instanceof Error
          ? `OCR cannot decode this image: ${decodeError.message}`
          : "OCR cannot decode this image.",
      );
    }
  }
  if (image.width * image.height > MAX_PIXELS) {
    image.close();
    throw new Error("This image exceeds the browser OCR pixel limit for this device.");
  }
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    image.close();
    throw new Error("Could not create the OCR image surface.");
  }
  context.drawImage(image, 0, 0);
  image.close();
  const input = await canvas.convertToBlob({ type: "image/png" });
  const worker = await createWorker("eng");
  try {
    const recognised = await worker.recognize(input);
    const text = `${recognised.data.text.trim()}\n\nOCR confidence: ${Math.round(recognised.data.confidence)}%\nLanguage: English`;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    return result(file, "txt", "text/plain", blob);
  } finally {
    await worker.terminate();
  }
}

interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

function subtitleTimeToMilliseconds(value: string): number | null {
  const match = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4].padEnd(3, "0").slice(0, 3));
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

function formatSubtitleTime(milliseconds: number, webVtt: boolean): string {
  const value = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(value / 3_600_000);
  const minutes = Math.floor((value % 3_600_000) / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  const fraction = value % 1000;
  const separator = webVtt ? "." : ",";
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(fraction).padStart(3, "0")}`;
}

function parseAssSubtitles(source: string): SubtitleCue[] {
  const lines = source.split(/\r?\n/);
  const eventsSection = lines.findIndex((line) => /^\[Events\]$/i.test(line.trim()));
  const eventFormat = lines
    .slice(Math.max(0, eventsSection + 1))
    .find((line) => /^Format:/i.test(line.trim()));
  const fields = eventFormat
    ?.replace(/^Format:/i, "")
    .split(",")
    .map((field) => field.trim().toLowerCase()) ?? [
    "layer",
    "start",
    "end",
    "style",
    "name",
    "marginl",
    "marginr",
    "marginv",
    "effect",
    "text",
  ];
  const startIndex = fields.indexOf("start");
  const endIndex = fields.indexOf("end");
  const textIndex = fields.indexOf("text");
  if (startIndex < 0 || endIndex < 0 || textIndex < 0) return [];
  return lines.flatMap((line) => {
    if (!/^Dialogue:/i.test(line.trim())) return [];
    const values = line
      .trim()
      .replace(/^Dialogue:\s*/i, "")
      .split(",");
    const startMs = subtitleTimeToMilliseconds(values[startIndex] ?? "");
    const endMs = subtitleTimeToMilliseconds(values[endIndex] ?? "");
    const text = values
      .slice(textIndex)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nn]/g, "\n")
      .replace(/\\h/g, " ")
      .trim();
    return startMs !== null && endMs !== null && text ? [{ startMs, endMs, text }] : [];
  });
}

function parseSbvSubtitles(source: string): SubtitleCue[] {
  return source.split(/\r?\n\s*\r?\n/).flatMap((block) => {
    const lines = block.trim().split(/\r?\n/);
    const timing = lines.shift()?.match(/^(.+?)\s*,\s*(.+)$/);
    if (!timing) return [];
    const startMs = subtitleTimeToMilliseconds(timing[1]);
    const endMs = subtitleTimeToMilliseconds(timing[2]);
    const text = lines.join("\n").trim();
    return startMs !== null && endMs !== null && text ? [{ startMs, endMs, text }] : [];
  });
}

function ttmlTimeToMilliseconds(value: string): number | null {
  const clock = subtitleTimeToMilliseconds(value);
  if (clock !== null) return clock;
  const offset = value.trim().match(/^(\d+(?:\.\d+)?)(ms|s)$/i);
  if (!offset) return null;
  return Math.round(Number(offset[1]) * (offset[2].toLowerCase() === "s" ? 1000 : 1));
}

function parseTtmlSubtitles(source: string): SubtitleCue[] {
  return [...source.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)].flatMap((match) => {
    const attributes = match[1];
    const begin = attributes.match(/\bbegin\s*=\s*["']([^"']+)["']/i)?.[1];
    const end = attributes.match(/\bend\s*=\s*["']([^"']+)["']/i)?.[1];
    const duration = attributes.match(/\bdur\s*=\s*["']([^"']+)["']/i)?.[1];
    const startMs = begin ? ttmlTimeToMilliseconds(begin) : null;
    const parsedEnd = end ? ttmlTimeToMilliseconds(end) : null;
    const durationMs = duration ? ttmlTimeToMilliseconds(duration) : null;
    const endMs =
      parsedEnd ?? (startMs !== null && durationMs !== null ? startMs + durationMs : null);
    const text = decodeXmlText(match[2].replace(/<br\s*\/?\s*>/gi, "\n").replace(/<[^>]+>/g, " "))
      .replace(/[ \t]+/g, " ")
      .trim();
    return startMs !== null && endMs !== null && text ? [{ startMs, endMs, text }] : [];
  });
}

function assertSubtitleCueLimit(source: string, extension: string): void {
  let lineCount = 1;
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10 && ++lineCount > MAX_SUBTITLE_LINES) {
      throw new Error(
        `The subtitle file exceeds this device's ${MAX_SUBTITLE_LINES.toLocaleString()}-line browser safety limit.`,
      );
    }
  }
  const pattern = [".ass", ".ssa"].includes(extension)
    ? /^\s*Dialogue:/gim
    : [".ttml", ".dfxp"].includes(extension)
      ? /<p\b/gi
      : extension === ".sbv"
        ? /\r?\n\s*\r?\n/g
        : /-->/g;
  let count = 0;
  while (pattern.exec(source)) {
    count += 1;
    if (count > MAX_SUBTITLE_CUES)
      throw new Error(
        `The subtitle file exceeds this device's ${MAX_SUBTITLE_CUES.toLocaleString()}-cue browser safety limit.`,
      );
  }
}

function parseTextSubtitleCues(source: string, extension: string): SubtitleCue[] {
  assertSubtitleCueLimit(source, extension);
  if ([".ass", ".ssa"].includes(extension)) return parseAssSubtitles(source);
  if (extension === ".sbv") return parseSbvSubtitles(source);
  if ([".ttml", ".dfxp"].includes(extension)) return parseTtmlSubtitles(source);
  const withoutHeader = source.replace(/^\uFEFF?WEBVTT[^\r\n]*[\r\n]*/i, "");
  return withoutHeader.split(/\r?\n\s*\r?\n/).flatMap((block) => {
    const lines = block.trim().split(/\r?\n/);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) return [];
    const [startValue, endValue] = (lines[timingIndex] ?? "")
      .split("-->")
      .map((value) => value.trim().split(/\s+/)[0]);
    const startMs = startValue ? subtitleTimeToMilliseconds(startValue) : null;
    const endMs = endValue ? subtitleTimeToMilliseconds(endValue) : null;
    const text = lines
      .slice(timingIndex + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    return startMs !== null && endMs !== null && text ? [{ startMs, endMs, text }] : [];
  });
}

async function convertSubtitle(file: File, targetId: string): Promise<BrowserResult> {
  if (file.size > MAX_SUBTITLE_INPUT_BYTES)
    throw new Error(
      `Browser subtitle conversion is limited to ${Math.round(MAX_SUBTITLE_INPUT_BYTES / 1024 / 1024)} MB per file on this device.`,
    );
  const sourceExtension = getFileExtension(file.name);
  const source = await file.text();
  const cues = parseTextSubtitleCues(source, sourceExtension);
  if (targetId === "txt") {
    const text = cues.length ? cues.map((cue) => cue.text).join("\n") : source;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    return result(file, "txt", "text/plain", blob);
  }
  if (targetId === "vtt") {
    const body = cues
      .map(
        (cue) =>
          `${formatSubtitleTime(cue.startMs, true)} --> ${formatSubtitleTime(cue.endMs, true)}\n${cue.text}`,
      )
      .join("\n\n");
    const output = `WEBVTT\n\n${body}\n`;
    return result(file, "vtt", "text/vtt", new Blob([output], { type: "text/vtt;charset=utf-8" }));
  }
  if (targetId === "ass") {
    const lines = cues.map((cue) => {
      const start = formatSubtitleTime(cue.startMs, true).replace(
        /\.(\d{3})$/,
        (_, fraction: string) => `.${fraction.slice(0, 2)}`,
      );
      const end = formatSubtitleTime(cue.endMs, true).replace(
        /\.(\d{3})$/,
        (_, fraction: string) => `.${fraction.slice(0, 2)}`,
      );
      const text = cue.text.replace(/\r?\n/g, "\\N");
      return `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`;
    });
    const output = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "WrapStyle: 2",
      "ScaledBorderAndShadow: yes",
      "",
      "[V4+ Styles]",
      "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
      "Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,1,2,0,2,10,10,20,1",
      "",
      "[Events]",
      "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
      ...lines,
    ].join("\n");
    return result(
      file,
      "ass",
      "text/x-ssa",
      new Blob([`${output}\n`], { type: "text/x-ssa;charset=utf-8" }),
    );
  }
  if (targetId === "srt") {
    const body = cues
      .map(
        (cue, index) =>
          `${index + 1}\n${formatSubtitleTime(cue.startMs, false)} --> ${formatSubtitleTime(cue.endMs, false)}\n${cue.text}`,
      )
      .join("\n\n");
    const output = `${body}\n`;
    return result(
      file,
      "srt",
      "application/x-subrip",
      new Blob([output], { type: "application/x-subrip;charset=utf-8" }),
    );
  }
  throw new Error("Unsupported subtitle conversion.");
}

function getFileExtension(fileName: string): string {
  return fileName.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
}

async function extractArchiveIndex(file: File): Promise<BrowserResult> {
  const lower = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array>;
  if (lower.endsWith(".zip")) {
    entries = unzipSafe(bytes);
  } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz"))
    entries = parseTar(await gunzipBounded(bytes));
  else if (lower.endsWith(".tar")) entries = parseTar(bytes);
  else return inspectFileAsText(file);
  const rows = Object.entries(entries).map(([name, content]) => `${name}\t${content.length} bytes`);
  const output = [`Archive: ${file.name}`, `Entries: ${rows.length}`, "", ...rows].join("\n");
  const blob = new Blob([output], { type: "text/plain;charset=utf-8" });
  return result(file, "txt", "text/plain", blob);
}

async function execute(task: BrowserTask): Promise<BrowserResult> {
  if (task.targetId.startsWith("magick:"))
    return convertWithMagick(task.file, task.targetId, task.options);
  if (task.file.size > MAX_FILE_BYTES)
    throw new Error("This file exceeds the 75 MB browser limit.");
  if (task.targetId === "pdf") {
    const lowerName = task.file.name.toLowerCase();
    if (
      lowerName.endsWith(".pdf") ||
      task.file.type.toLowerCase().split(";")[0].trim() === "application/pdf"
    ) {
      return convertPdf(task.file, task.targetId, task.options);
    }
    if (
      /\.(txt|md|markdown|rst|org|html|htm|xhtml|xml|tex|latex)$/.test(lowerName) ||
      [
        "text/plain",
        "text/markdown",
        "text/html",
        "application/xhtml+xml",
        "application/xml",
        "text/xml",
        "application/x-tex",
        "text/x-tex",
      ].includes(task.file.type.toLowerCase().split(";")[0].trim())
    ) {
      return convertTextOrData(task.file, task.targetId);
    }
    return convertImageToPdfWithMagick(task.file, task.options);
  }
  if (["jpg", "png", "webp", "avif", "gif", "tiff", "bmp", "ppm"].includes(task.targetId)) {
    return convertImage(task.file, task.targetId, task.options);
  }
  if (
    ["pdf-txt", "pdf-html", "pdf-md", "pdf-ocr-txt", "pdf-png", "pdf-jpg"].includes(
      task.targetId,
    ) ||
    task.targetId.startsWith("pdf-pages:")
  ) {
    return convertPdf(task.file, task.targetId, task.options);
  }
  if (["zip", "tar", "tar-gz", "archive-index"].includes(task.targetId))
    return task.targetId === "archive-index"
      ? extractArchiveIndex(task.file)
      : convertArchive(task.file, task.targetId, task.options.compression);
  if (task.targetId === "inspect-txt" || task.targetId === "media-info")
    return inspectFileAsText(task.file);
  if (task.targetId === "image-ocr-txt") return recogniseImageText(task.file);
  if (
    [
      "document-txt",
      "document-md",
      "document-html",
      "document-pdf",
      "docx-txt",
      "docx-md",
      "docx-html",
      "docx-pdf",
    ].includes(task.targetId)
  ) {
    return [".odt", ".ott"].includes(getFileExtension(task.file.name))
      ? convertOdt(task.file, task.targetId)
      : convertDocx(task.file, task.targetId);
  }
  if (["odt-txt", "odt-md", "odt-html", "odt-pdf"].includes(task.targetId))
    return convertOdt(task.file, task.targetId);
  if (task.targetId.startsWith("presentation-"))
    return convertPresentation(task.file, task.targetId);
  if (task.targetId.startsWith("ebook-")) return convertEpub(task.file, task.targetId);
  if (task.targetId.startsWith("sheet:")) return convertSpreadsheet(task.file, task.targetId);
  if (
    ["srt", "vtt", "ass", "txt"].includes(task.targetId) &&
    [".srt", ".vtt", ".ass", ".ssa", ".sbv", ".ttml", ".dfxp"].includes(
      getFileExtension(task.file.name),
    )
  ) {
    return convertSubtitle(task.file, task.targetId);
  }
  if (["txt", "md", "html", "csv", "tsv", "json"].includes(task.targetId))
    return convertTextOrData(task.file, task.targetId);
  throw new Error(
    "This conversion route is not available in the browser build. Use the CLI with the required local engine for full-fidelity conversion.",
  );
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<BrowserRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};
let workerQueue: Promise<void> = Promise.resolve();

scope.onmessage = (event: MessageEvent<BrowserRequest>) => {
  const task = event.data;
  const runTask = async () => {
    try {
      if (task.type === "image-formats") {
        const formats = await getImageFormatCapabilities();
        scope.postMessage({ id: task.id, ok: true, formats });
        return;
      }
      const converted = await execute(task);
      scope.postMessage({ id: task.id, ok: true, result: converted });
    } catch (error) {
      scope.postMessage({
        id: task.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  workerQueue = workerQueue.then(runTask, runTask);
};
