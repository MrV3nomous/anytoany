import { UNIVERSAL_FORMAT_CATALOG } from "./universal-catalog.js";

export const OUTPUT_FORMATS = ["jpg", "png", "webp", "avif", "tiff", "gif"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
export type MetadataMode = "strip" | "preserve";

export interface ConversionOptions {
  format: OutputFormat;
  quality: number;
  width?: number;
  height?: number;
  compression: boolean;
  metadata: MetadataMode;
}

export interface ConversionResult {
  fileName: string;
  mimeType: string;
  blob: Blob;
  sourceBytes: number;
  outputBytes: number;
}

export type BrowserDecoder = "native" | "heic-worker" | "runtime-dependent";
export type TerminalDecoder = "sharp" | "bmp-js" | "heic-convert" | "optional-codec";

export interface InputFormatDefinition {
  id: string;
  label: string;
  extensions: readonly string[];
  browser: BrowserDecoder;
  terminal: TerminalDecoder;
  note?: string;
}

const NATIVE_BROWSER_IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".jpe",
  ".jfif",
  ".jif",
  ".pjpeg",
  ".pjp",
  ".png",
  ".apng",
  ".webp",
  ".avif",
  ".gif",
  ".bmp",
  ".dib",
  ".svg",
]);

export const INPUT_FORMAT_CATALOG: readonly InputFormatDefinition[] =
  UNIVERSAL_FORMAT_CATALOG.filter((format) => format.family === "image").map((format) => {
    const browser: BrowserDecoder =
      format.id === "heif"
        ? "heic-worker"
        : format.extensions.some((extension) => NATIVE_BROWSER_IMAGE_EXTENSIONS.has(extension))
          ? "native"
          : "runtime-dependent";
    const terminal: TerminalDecoder =
      format.id === "heif"
        ? "heic-convert"
        : format.id === "bmp"
          ? "bmp-js"
          : format.readEngines.includes("sharp")
            ? "sharp"
            : "optional-codec";
    return {
      id: format.id,
      label: format.label,
      extensions: format.extensions,
      browser,
      terminal,
      ...(format.note ? { note: format.note } : {}),
    };
  });

export const INPUT_EXTENSIONS = new Set(
  INPUT_FORMAT_CATALOG.flatMap((format) => format.extensions),
);

export const OPTIONAL_SHARP_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  jp2: [".jp2", ".j2k", ".j2c", ".jpc", ".jpf", ".jpx", ".jpm"],
  jxl: [".jxl"],
  ppm: [".pbm", ".pgm", ".ppm", ".pnm", ".pfm", ".pam"],
  fits: [".fit", ".fits", ".fts"],
  rad: [".hdr", ".pic"],
  exr: [".exr"],
  dcraw: [
    ".3fr",
    ".ari",
    ".arw",
    ".bay",
    ".cap",
    ".cr2",
    ".cr3",
    ".dcr",
    ".dcs",
    ".dng",
    ".drf",
    ".eip",
    ".erf",
    ".fff",
    ".gpr",
    ".iiq",
    ".k25",
    ".kdc",
    ".mdc",
    ".mef",
    ".mos",
    ".mrw",
    ".nef",
    ".nrw",
    ".obm",
    ".orf",
    ".pef",
    ".ptx",
    ".pxn",
    ".raf",
    ".rwl",
    ".rw2",
    ".sr2",
    ".srf",
    ".srw",
    ".x3f",
  ],
  magick: [
    ".tga",
    ".pcx",
    ".dds",
    ".qoi",
    ".ico",
    ".icns",
    ".psd",
    ".psb",
    ".xcf",
    ".ras",
    ".jng",
    ".mng",
    ".xbm",
    ".xpm",
    ".wbmp",
    ".pict",
    ".pct",
    ".sgi",
    ".rgb",
    ".rgba",
    ".dcm",
    ".dicom",
  ],
  openslide: [".svs", ".mrxs", ".ndpi", ".scn", ".vms", ".vmu", ".bif"],
};

export const OUTPUT_MIME_TYPES: Record<OutputFormat, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  tiff: "image/tiff",
  gif: "image/gif",
};

export function normalizeOutputFileName(fileName: string, format: OutputFormat): string {
  const lastDot = fileName.lastIndexOf(".");
  const stem = lastDot > 0 ? fileName.slice(0, lastDot) : fileName;
  return `${stem}.${format}`;
}

export function validateConversionOptions(options: ConversionOptions): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(options.quality) || options.quality < 1 || options.quality > 100) {
    errors.push("Quality must be an integer between 1 and 100.");
  }
  for (const [label, value] of [
    ["Width", options.width],
    ["Height", options.height],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 100_000)) {
      errors.push(`${label} must be an integer between 1 and 100,000.`);
    }
  }
  return errors;
}
