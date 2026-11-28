import {
  type ConversionOptions,
  type ConversionResult,
  normalizeOutputFileName,
  OUTPUT_MIME_TYPES,
} from "../core/types.js";

const MAX_INPUT_BYTES = 75 * 1024 * 1024;
const reportedMemory = (self.navigator as Navigator & { deviceMemory?: number }).deviceMemory;
const MAX_PIXEL_COUNT =
  reportedMemory !== undefined
    ? reportedMemory <= 2
      ? 8_000_000
      : reportedMemory <= 4
        ? 12_000_000
        : 24_000_000
    : 16_000_000;

interface ConversionRequest {
  id: number;
  file: File;
  options: ConversionOptions;
}

type ConversionResponse =
  | { id: number; ok: true; result: ConversionResult }
  | { id: number; ok: false; error: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ConversionRequest>) => void) | null;
  postMessage: (message: ConversionResponse) => void;
};

async function decode(file: File): Promise<ImageBitmap> {
  const lowerName = file.name.toLowerCase();
  const heifInput =
    /\.(heic|heif|hif|heifs)$/.test(lowerName) ||
    file.type === "image/heic" ||
    file.type === "image/heif" ||
    file.type === "image/heif-sequence";

  if (heifInput) {
    const { heicTo } = await import("heic-to/next");
    const decoded = await heicTo({ blob: file, type: "image/png" });
    return createImageBitmap(decoded);
  }

  try {
    return await createImageBitmap(file);
  } catch {
    const extension = file.name.includes(".")
      ? `.${file.name.split(".").pop()?.toLowerCase()}`
      : "this file";
    throw new Error(
      `This browser cannot decode ${extension}. Try the AnyToAny terminal/desktop version, which can use additional local codecs. No image was uploaded.`,
    );
  }
}

async function convert(file: File, options: ConversionOptions): Promise<ConversionResult> {
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error(
      "This file is larger than the 75 MB browser limit. Use the desktop CLI for very large images.",
    );
  }

  if (typeof OffscreenCanvas === "undefined") {
    throw new Error(
      "This browser does not support off-thread image processing. Update your browser to a recent version.",
    );
  }

  const bitmap = await decode(file);
  let canvas: OffscreenCanvas | undefined;

  try {
    const sourceWidth = bitmap.width;
    const sourceHeight = bitmap.height;
    if (sourceWidth * sourceHeight > MAX_PIXEL_COUNT) {
      throw new Error(
        "This image exceeds the browser memory safety limit for this device. Use the desktop CLI for larger images.",
      );
    }

    const widthLimit = options.width || sourceWidth;
    const heightLimit = options.height || sourceHeight;
    const scale = Math.min(1, widthLimit / sourceWidth, heightLimit / sourceHeight);
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: options.format !== "jpg" });
    if (!context) throw new Error("The browser could not create an off-screen image canvas.");

    if (options.format === "jpg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(bitmap, 0, 0, width, height);

    const mimeType = OUTPUT_MIME_TYPES[options.format];
    const quality = options.compression ? options.quality / 100 : 1;
    const blob = await canvas.convertToBlob({ type: mimeType, quality });
    if (blob.type !== mimeType) {
      throw new Error(
        `This browser cannot encode ${options.format.toUpperCase()}. Choose another output format.`,
      );
    }

    return {
      fileName: normalizeOutputFileName(file.name, options.format),
      mimeType,
      blob,
      sourceBytes: file.size,
      outputBytes: blob.size,
    };
  } finally {
    bitmap.close();
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}

workerScope.onmessage = (event) => {
  const { id, file, options } = event.data;
  void convert(file, options)
    .then((result) => workerScope.postMessage({ id, ok: true, result }))
    .catch((error: unknown) =>
      workerScope.postMessage({
        id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
};
