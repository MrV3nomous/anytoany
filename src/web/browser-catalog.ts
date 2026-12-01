import {
  detectFormatByExtension,
  FAMILY_LABELS,
  type FileFamily,
  type UniversalFormatDefinition,
} from "../core/universal-catalog.js";
import { getNativeMediaTargets } from "./media-convert.js";

export type BrowserSupport = "browser" | "desktop" | "unknown";

export interface BrowserTarget {
  id: string;
  label: string;
  extension: string;
  mimeType: string;
  description: string;
  engine: "worker" | "media" | "document" | "ocr-document";
  category?: string;
  quality?: boolean;
  resize?: boolean;
}

export interface BrowserImageFormatCapability {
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

export interface ClassifiedFile {
  family: FileFamily | "unknown";
  support: BrowserSupport;
  format?: UniversalFormatDefinition;
  formatKey: string;
  formatLabel: string;
}

const HEIC_BROWSER_FALLBACKS = new Set([".heic", ".heif", ".hif", ".heifs"]);
const BROWSER_TEXT_INPUTS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".rst",
  ".org",
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
  ".tex",
  ".latex",
  ".json",
  ".jsonl",
  ".ndjson",
]);
const BROWSER_TABLE_INPUTS = new Set([
  ".csv",
  ".tsv",
  ".xlsx",
  ".xls",
  ".xlsm",
  ".ods",
  ".json",
  ".jsonl",
  ".ndjson",
]);
const BROWSER_WORD_INPUTS = new Set([".docx", ".docm", ".dotx"]);
const BROWSER_ODT_INPUTS = new Set([".odt", ".ott"]);
const BROWSER_PRESENTATION_INPUTS = new Set([".pptx", ".pptm", ".ppsx"]);
const BROWSER_EPUB_INPUTS = new Set([".epub"]);

function getExtension(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tar.gz")) return ".tar.gz";
  const dot = lower.lastIndexOf(".");
  return dot > -1 ? lower.slice(dot) : "";
}

function isBrowserTextInput(file: File): boolean {
  const extension = getExtension(file.name);
  const mime = file.type.toLowerCase().split(";")[0].trim();
  return (
    BROWSER_TEXT_INPUTS.has(extension) ||
    [
      "text/plain",
      "text/markdown",
      "text/html",
      "application/xhtml+xml",
      "application/xml",
      "text/xml",
      "application/x-tex",
      "text/x-tex",
    ].includes(mime)
  );
}

function isBrowserTabularInput(file: File): boolean {
  const extension = getExtension(file.name);
  const mime = file.type.toLowerCase().split(";")[0].trim();
  return (
    BROWSER_TABLE_INPUTS.has(extension) ||
    ["text/csv", "text/tab-separated-values", "application/json", "application/x-ndjson"].includes(
      mime,
    )
  );
}

interface MimeHint {
  family: FileFamily;
  id: string;
  label: string;
}

const MIME_HINTS: Record<string, MimeHint> = {
  "image/jpeg": { family: "image", id: "jpeg", label: "JPEG" },
  "image/png": { family: "image", id: "png", label: "PNG" },
  "image/webp": { family: "image", id: "webp", label: "WebP" },
  "image/avif": { family: "image", id: "avif", label: "AVIF" },
  "image/gif": { family: "image", id: "gif", label: "GIF" },
  "image/tiff": { family: "image", id: "tiff", label: "TIFF" },
  "image/bmp": { family: "image", id: "bmp", label: "Bitmap" },
  "image/svg+xml": { family: "image", id: "svg", label: "SVG" },
  "image/heic": { family: "image", id: "heif", label: "HEIC / HEIF" },
  "image/heif": { family: "image", id: "heif", label: "HEIC / HEIF" },
  "image/jxl": { family: "image", id: "jpeg-xl", label: "JPEG XL" },
  "video/mp4": { family: "video", id: "video-mp4", label: "MP4 video" },
  "video/quicktime": { family: "video", id: "video-mov", label: "QuickTime video" },
  "video/webm": { family: "video", id: "video-webm", label: "WebM video" },
  "audio/mpeg": { family: "audio", id: "audio-mp3", label: "MP3 audio" },
  "audio/wav": { family: "audio", id: "audio-wav", label: "WAV audio" },
  "audio/flac": { family: "audio", id: "audio-flac", label: "FLAC audio" },
  "audio/ogg": { family: "audio", id: "audio-ogg", label: "OGG audio" },
  "application/pdf": { family: "pdf", id: "pdf", label: "PDF" },
  "application/zip": { family: "archive", id: "archive-zip", label: "ZIP archive" },
  "application/x-tar": { family: "archive", id: "archive-tar", label: "TAR archive" },
  "text/csv": { family: "spreadsheet", id: "spreadsheets", label: "CSV table" },
  "text/tab-separated-values": { family: "spreadsheet", id: "spreadsheets", label: "TSV table" },
  "application/json": { family: "data", id: "json", label: "JSON data" },
  "application/x-ndjson": { family: "data", id: "jsonl", label: "JSON Lines" },
  "text/plain": { family: "document", id: "text-markup", label: "Plain text" },
  "text/markdown": { family: "document", id: "text-markup", label: "Markdown" },
  "text/html": { family: "document", id: "text-markup", label: "HTML" },
  "application/xml": { family: "document", id: "text-markup", label: "XML" },
  "text/xml": { family: "document", id: "text-markup", label: "XML" },
};

export function classifyBrowserFile(file: File): ClassifiedFile {
  const format = detectFormatByExtension(file.name);
  const extension = getExtension(file.name);
  const mime = file.type.toLowerCase().split(";")[0].trim();
  const mimeHint = MIME_HINTS[mime];
  const fallbackFamily: FileFamily | "unknown" = mime.startsWith("image/")
    ? "image"
    : mime.startsWith("video/")
      ? "video"
      : mime.startsWith("audio/")
        ? "audio"
        : "unknown";
  const family: FileFamily | "unknown" = format?.family ?? mimeHint?.family ?? fallbackFamily;

  const support: BrowserSupport = "browser";

  const umbrellaFormatIds = new Set([
    "specialist-raster",
    "camera-raw",
    "portable-anymap",
    "word-documents",
    "presentations",
    "ebooks",
  ]);
  const useExtensionGroup = Boolean(format && umbrellaFormatIds.has(format.id));
  return {
    family,
    support,
    formatKey: useExtensionGroup
      ? extension.replace(/^\./, "")
      : (format?.id ??
        mimeHint?.id ??
        (fallbackFamily === "unknown" ? "unknown" : `${family}-unlisted`)),
    formatLabel: useExtensionGroup
      ? extension
        ? extension.slice(1).toUpperCase()
        : (format?.label ?? "Unknown format")
      : (format?.label ??
        mimeHint?.label ??
        (fallbackFamily === "unknown"
          ? "Unknown formats"
          : `${family[0]?.toUpperCase()}${family.slice(1)} files`)),
    ...(format ? { format } : {}),
  };
}

function imageOutputCategory(formatName: string, extension: string): string {
  const name = formatName.toUpperCase();
  const ext = extension.toLowerCase();
  if (["JPEG", "PNG", "GIF", "BMP", "TIFF", "ICO", "ICNS"].includes(name)) return "Common formats";
  if (["WEBP", "AVIF", "HEIC", "HEIF", "JXL"].includes(name)) return "Modern formats";
  if (["SVG", "WMF", "EMF", "EPS", "PS", "PDF"].includes(name)) return "Vector and page formats";
  if (["JP2", "J2K", "JXL", "EXR", "HDR", "FITS", "DPX", "CIN"].includes(name))
    return "Professional and scientific";
  if (["PBM", "PGM", "PPM", "PNM", "PAM", "PFM"].includes(name)) return "Portable bitmap formats";
  if (
    ["PSD", "PSB", "XCF", "DDS", "TGA", "PCX", "QOI", "RAS", "SGI"].includes(name) ||
    [".psd", ".psb"].includes(ext)
  )
    return "Specialist formats";
  if (["DNG", "CR2", "CR3", "NEF", "ARW", "RAF", "ORF", "RW2"].includes(name))
    return "Camera and RAW formats";
  return "Other supported formats";
}

export function groupBrowserTargets(
  targets: readonly BrowserTarget[],
): { category: string; targets: BrowserTarget[] }[] {
  const grouped = new Map<string, BrowserTarget[]>();
  for (const target of targets) {
    const category = target.category ?? "Other supported formats";
    const current = grouped.get(category) ?? [];
    current.push(target);
    grouped.set(category, current);
  }
  return [...grouped.entries()].map(([category, entries]) => ({ category, targets: entries }));
}

function fallbackImageTargets(imageEncoders: readonly string[]): BrowserTarget[] {
  const targets: BrowserTarget[] = [
    {
      id: "png",
      label: "PNG",
      extension: "png",
      mimeType: "image/png",
      description: "Lossless image with transparency.",
      engine: "worker",
      category: "Common formats",
      quality: false,
      resize: true,
    },
    {
      id: "jpg",
      label: "JPEG",
      extension: "jpg",
      mimeType: "image/jpeg",
      description: "Compact photographic image; transparency becomes white.",
      engine: "worker",
      category: "Common formats",
      quality: true,
      resize: true,
    },
    {
      id: "webp",
      label: "WebP",
      extension: "webp",
      mimeType: "image/webp",
      description: "Modern web image with efficient compression.",
      engine: "worker",
      category: "Modern formats",
      quality: true,
      resize: true,
    },
    {
      id: "avif",
      label: "AVIF",
      extension: "avif",
      mimeType: "image/avif",
      description: "Modern high-efficiency image format.",
      engine: "worker",
      category: "Modern formats",
      quality: true,
      resize: true,
    },
    {
      id: "gif",
      label: "GIF",
      extension: "gif",
      mimeType: "image/gif",
      description: "Single-frame GIF export; animation frames are not retained by this fallback.",
      engine: "worker",
      category: "Common formats",
      resize: true,
    },
    {
      id: "tiff",
      label: "TIFF",
      extension: "tiff",
      mimeType: "image/tiff",
      description: "TIFF image export.",
      engine: "worker",
      category: "Common formats",
      resize: true,
    },
    {
      id: "bmp",
      label: "BMP",
      extension: "bmp",
      mimeType: "image/bmp",
      description: "Windows bitmap.",
      engine: "worker",
      category: "Common formats",
      resize: true,
    },
    {
      id: "ppm",
      label: "PPM",
      extension: "ppm",
      mimeType: "image/x-portable-pixmap",
      description: "Portable pixmap (binary P6).",
      engine: "worker",
      category: "Portable bitmap formats",
      resize: true,
    },
    {
      id: "pdf",
      label: "PDF document",
      extension: "pdf",
      mimeType: "application/pdf",
      description: "Place this image on a PDF page.",
      engine: "worker",
      category: "Vector and page formats",
      quality: true,
      resize: true,
    },
  ];
  return targets.filter(
    (target) =>
      ["jpg", "png"].includes(target.id) ||
      !["webp", "avif"].includes(target.id) ||
      imageEncoders.includes(target.id),
  );
}

export function getBrowserTargets(
  family: FileFamily | "unknown",
  support: BrowserSupport,
  files: readonly File[],
  imageEncoders: readonly string[],
  imageFormats: readonly BrowserImageFormatCapability[] = [],
): BrowserTarget[] {
  if (support !== "browser") return [];

  if (family === "image") {
    if (imageFormats.length) {
      const allSourcesReadable = files.every((file) => {
        const extension = getExtension(file.name);
        const directReader = imageFormats.some(
          (format) =>
            format.supportsReading &&
            (format.extensions.includes(extension) ||
              (Boolean(file.type) && format.mimeType === file.type)),
        );
        const heicFallback =
          HEIC_BROWSER_FALLBACKS.has(extension) &&
          imageFormats.some(
            (format) => format.supportsReading && format.moduleFormat.toUpperCase() === "PNG",
          );
        return directReader || heicFallback;
      });
      if (!allSourcesReadable)
        return [
          {
            id: "image-ocr-txt",
            label: "Recognise visible text (OCR · TXT)",
            extension: "txt",
            mimeType: "text/plain",
            description:
              "Recognise visible text in the image using the English OCR model. First use downloads language data.",
            engine: "worker",
            category: "Extract text",
          },
          {
            id: "inspect-txt",
            label: "Inspect image file (TXT)",
            extension: "txt",
            mimeType: "text/plain",
            description:
              "Create a diagnostic report with image file details, readable strings and header bytes.",
            engine: "worker",
            category: "Text and inspection",
          },
        ];

      const unique = new Map<string, BrowserTarget>();
      for (const format of imageFormats) {
        if (!format.supportsWriting || !format.mimeType.startsWith("image/")) continue;
        const id = `magick:${format.moduleFormat.toLowerCase()}`;
        if (unique.has(id)) continue;
        const lossy = ![
          "PNG",
          "APNG",
          "GIF",
          "BMP",
          "TIFF",
          "TIF",
          "PBM",
          "PGM",
          "PPM",
          "PNM",
          "PAM",
          "SVG",
        ].includes(format.moduleFormat.toUpperCase());
        unique.set(id, {
          id,
          label: `${format.label} · .${format.extension.toUpperCase()}`,
          extension: format.extension,
          mimeType: format.mimeType,
          description: `${format.description || format.label}. Encoded locally. Animated or multi-page source files are currently converted from their first frame/page.`,
          engine: "worker",
          category: imageOutputCategory(format.moduleFormat, format.extension),
          quality: lossy,
          resize: true,
        });
      }
      const targets = [...unique.values()].sort((a, b) => a.label.localeCompare(b.label));
      if (unique.has("magick:png")) {
        targets.push({
          id: "pdf",
          label: "PDF document",
          extension: "pdf",
          mimeType: "application/pdf",
          description: "Create a PDF page from the source image using the local image codec.",
          engine: "worker",
          resize: true,
        });
      }
      targets.push(
        {
          id: "image-ocr-txt",
          label: "Recognise visible text (OCR · TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description:
            "Recognise visible text using the English OCR model. First use downloads language data.",
          engine: "worker",
          category: "Extract text",
        },
        {
          id: "inspect-txt",
          label: "Inspect image file (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description:
            "Create a diagnostic report with image details and readable embedded strings.",
          engine: "worker",
          category: "Text and inspection",
        },
      );
      return targets;
    }
    return [
      ...fallbackImageTargets(imageEncoders),
      {
        id: "image-ocr-txt",
        label: "Recognise visible text (OCR · TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Recognise visible text using the English OCR model. First use downloads language data.",
        engine: "worker",
        category: "Extract text",
      },
      {
        id: "inspect-txt",
        label: "Inspect image file (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "Create a diagnostic report with image details and readable embedded strings.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];
  }

  if (family === "pdf") {
    const pageImageTargets: BrowserTarget[] = imageFormats
      .filter((format) => format.supportsWriting && format.mimeType.startsWith("image/"))
      .reduce<BrowserTarget[]>((targets, format) => {
        const id = `pdf-pages:${format.moduleFormat.toLowerCase()}`;
        if (targets.some((target) => target.id === id)) return targets;
        targets.push({
          id,
          label: `Pages as ${format.label} · ZIP`,
          extension: "zip",
          mimeType: "application/zip",
          description: `Render each PDF page to ${format.label} images and bundle them in a ZIP.`,
          engine: "worker",
          category: imageOutputCategory(format.moduleFormat, format.extension),
          quality: true,
        });
        return targets;
      }, []);
    const legacyPageTargets: BrowserTarget[] = [];
    if (!pageImageTargets.some((target) => target.id === "pdf-pages:png")) {
      legacyPageTargets.push({
        id: "pdf-png",
        label: "Page images (PNG ZIP)",
        extension: "zip",
        mimeType: "application/zip",
        description: "Render each PDF page as a PNG and bundle the pages.",
        engine: "worker",
      });
    }
    if (!pageImageTargets.some((target) => target.id === "pdf-pages:jpeg")) {
      legacyPageTargets.push({
        id: "pdf-jpg",
        label: "Page images (JPEG ZIP)",
        extension: "zip",
        mimeType: "application/zip",
        description: "Render each PDF page as a JPEG and bundle the pages.",
        engine: "worker",
        quality: true,
      });
    }
    return [
      {
        id: "pdf",
        label: "PDF (re-save)",
        extension: "pdf",
        mimeType: "application/pdf",
        description: "Re-save the PDF without changing its page content.",
        engine: "worker",
      },
      {
        id: "pdf-txt",
        label: "Extract selectable text (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "Extract embedded PDF text without OCR.",
        engine: "worker",
        category: "Extract text",
      },
      {
        id: "pdf-html",
        label: "Readable HTML",
        extension: "html",
        mimeType: "text/html",
        description:
          "Extract PDF page text into a clean HTML document. Page layout, tables and graphics are not reproduced.",
        engine: "worker",
        category: "Readable formats",
      },
      {
        id: "pdf-md",
        label: "Markdown text (MD)",
        extension: "md",
        mimeType: "text/markdown",
        description:
          "Extract selectable PDF text into Markdown. Reading order and layout are approximate.",
        engine: "worker",
        category: "Readable formats",
      },
      {
        id: "pdf-ocr-txt",
        label: "Recognise scanned text (OCR · TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Render PDF pages locally and recognise visible text with the English OCR model. First use downloads language data.",
        engine: "worker",
        category: "Extract text",
      },
      ...legacyPageTargets,
      ...pageImageTargets,
    ];
  }

  if (family === "archive") {
    const allSimpleArchives = files.every((file) =>
      [".zip", ".tar", ".tar.gz", ".tgz"].includes(getExtension(file.name)),
    );
    if (!allSimpleArchives)
      return [
        {
          id: "inspect-txt",
          label: "Inspect archive (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description:
            "Create a file identification and readable-string report. Use the CLI with 7-Zip for a full archive listing or repack.",
          engine: "worker",
          category: "Text and inspection",
        },
      ];
    return [
      {
        id: "archive-index",
        label: "File list (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "List entry paths and uncompressed sizes in this archive.",
        engine: "worker",
        category: "Extract text",
      },
      {
        id: "zip",
        label: "ZIP archive",
        extension: "zip",
        mimeType: "application/zip",
        description: "Repack the contents as a ZIP archive.",
        engine: "worker",
        category: "Archives",
      },
      {
        id: "tar",
        label: "TAR archive",
        extension: "tar",
        mimeType: "application/x-tar",
        description: "Repack the contents as a TAR archive.",
        engine: "worker",
        category: "Archives",
      },
      {
        id: "tar-gz",
        label: "TAR.GZ archive",
        extension: "tar.gz",
        mimeType: "application/gzip",
        description: "Repack the contents as a gzip-compressed TAR archive.",
        engine: "worker",
        category: "Archives",
      },
    ];
  }

  if (family === "video" || family === "audio")
    return [
      ...getNativeMediaTargets(family),
      {
        id: "media-info",
        label: "Inspect media file (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Create a readable report with file identification, header bytes and embedded strings. This is not speech transcription or full codec metadata.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];

  if (family === "document") {
    const wordFiles = files.every((file) => BROWSER_WORD_INPUTS.has(getExtension(file.name)));
    const textFiles = files.every(isBrowserTextInput);
    if (wordFiles)
      return [
        {
          id: "document-txt",
          label: "Plain text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description: "Extract paragraphs, headings and tables from Word documents.",
          engine: "worker",
          category: "Extract text",
        },
        {
          id: "document-md",
          label: "Markdown (MD)",
          extension: "md",
          mimeType: "text/markdown",
          description:
            "Convert common Word headings, lists, emphasis and links to Markdown. Complex layout is not preserved.",
          engine: "worker",
          category: "Text formats",
        },
        {
          id: "document-html",
          label: "HTML document",
          extension: "html",
          mimeType: "text/html",
          description:
            "Convert document structure to semantic HTML. Exact Word page layout is not retained.",
          engine: "worker",
          category: "Document formats",
        },
        {
          id: "document-pdf",
          label: "PDF document",
          extension: "pdf",
          mimeType: "application/pdf",
          description:
            "Create a text-based PDF from extracted Word content. Original page layout and embedded objects are not retained.",
          engine: "worker",
          category: "Page formats",
        },
      ];
    const odtFiles = files.every((file) => BROWSER_ODT_INPUTS.has(getExtension(file.name)));
    if (odtFiles)
      return [
        {
          id: "document-txt",
          label: "Plain text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description: "Extract paragraphs, headings and table cell text from OpenDocument Text.",
          engine: "worker",
          category: "Extract text",
        },
        {
          id: "document-md",
          label: "Markdown (MD)",
          extension: "md",
          mimeType: "text/markdown",
          description:
            "Convert OpenDocument headings, paragraphs and lists to Markdown. Complex page layout is not retained.",
          engine: "worker",
          category: "Text formats",
        },
        {
          id: "document-html",
          label: "HTML document",
          extension: "html",
          mimeType: "text/html",
          description:
            "Export extracted OpenDocument text as semantic HTML. Styling and embedded objects may be simplified.",
          engine: "worker",
          category: "Document formats",
        },
        {
          id: "document-pdf",
          label: "Text-based PDF",
          extension: "pdf",
          mimeType: "application/pdf",
          description:
            "Create a PDF from extracted OpenDocument text. Original pagination and layout are not retained.",
          engine: "worker",
          category: "Page formats",
        },
      ];
    if (!textFiles)
      return [
        {
          id: "inspect-txt",
          label: "Inspect as text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description:
            "Decode readable strings and show a binary/header report where full text extraction is unavailable.",
          engine: "worker",
          category: "Text and inspection",
        },
      ];
    return [
      {
        id: "txt",
        label: "Plain text (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "Plain, portable text.",
        engine: "worker",
        category: "Text formats",
      },
      {
        id: "md",
        label: "Markdown (MD)",
        extension: "md",
        mimeType: "text/markdown",
        description: "Markdown text.",
        engine: "worker",
        category: "Text formats",
      },
      {
        id: "html",
        label: "HTML document",
        extension: "html",
        mimeType: "text/html",
        description: "HTML document.",
        engine: "worker",
        category: "Text formats",
      },
      {
        id: "pdf",
        label: "PDF document",
        extension: "pdf",
        mimeType: "application/pdf",
        description: "Create a simple text-based PDF.",
        engine: "worker",
        category: "Page formats",
      },
    ];
  }

  if (family === "ebook") {
    if (files.every((file) => BROWSER_EPUB_INPUTS.has(getExtension(file.name))))
      return [
        {
          id: "ebook-txt",
          label: "Extract book text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description:
            "Extract EPUB chapters in the book's reading order. Images and page styling are not included.",
          engine: "worker",
          category: "Extract text",
        },
        {
          id: "ebook-md",
          label: "Markdown book (MD)",
          extension: "md",
          mimeType: "text/markdown",
          description: "Export EPUB chapter headings and readable content as Markdown.",
          engine: "worker",
          category: "Text formats",
        },
        {
          id: "ebook-html",
          label: "HTML book",
          extension: "html",
          mimeType: "text/html",
          description:
            "Combine EPUB chapter XHTML into a readable HTML document. Original pagination and fixed-layout styling are not retained.",
          engine: "worker",
          category: "Readable formats",
        },
        {
          id: "ebook-pdf",
          label: "Text-based PDF",
          extension: "pdf",
          mimeType: "application/pdf",
          description:
            "Create a PDF from EPUB chapter text in reading order. Original page design and images are not retained.",
          engine: "worker",
          category: "Page formats",
        },
      ];
    return [
      {
        id: "inspect-txt",
        label: "Inspect e-book file (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Create a diagnostic report. Use Calibre in the CLI for MOBI, AZW3 and other supported e-book conversions.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];
  }

  if (family === "subtitle") {
    const sourceExtensions = files.map((file) => getExtension(file.name));
    const browserSubtitleFiles = sourceExtensions.every((extension) =>
      [".srt", ".vtt", ".ass", ".ssa", ".sbv", ".ttml", ".dfxp"].includes(extension),
    );
    if (browserSubtitleFiles)
      return [
        {
          id: "srt",
          label: "SubRip subtitles (SRT)",
          extension: "srt",
          mimeType: "application/x-subrip",
          description:
            "Convert SRT, WebVTT, ASS, SSA, SBV or TTML cues to SubRip. Advanced styling and positioning may be simplified.",
          engine: "worker",
          category: "Subtitle formats",
        },
        {
          id: "vtt",
          label: "WebVTT subtitles (VTT)",
          extension: "vtt",
          mimeType: "text/vtt",
          description:
            "Convert SRT, WebVTT, ASS, SSA, SBV or TTML cues to WebVTT. Advanced styling and positioning may be simplified.",
          engine: "worker",
          category: "Subtitle formats",
        },
        {
          id: "ass",
          label: "Advanced SubStation Alpha (ASS)",
          extension: "ass",
          mimeType: "text/x-ssa",
          description:
            "Create a basic ASS subtitle track. Original complex styling may be simplified.",
          engine: "worker",
          category: "Subtitle formats",
        },
        {
          id: "txt",
          label: "Subtitle text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description: "Extract dialogue and cue text without timing or styling.",
          engine: "worker",
          category: "Extract text",
        },
      ];
    return [
      {
        id: "inspect-txt",
        label: "Inspect subtitle file (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Create a diagnostic report for binary, paired or specialist subtitle formats such as VobSub or SCC.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];
  }

  if (family === "presentation") {
    if (files.every((file) => BROWSER_PRESENTATION_INPUTS.has(getExtension(file.name))))
      return [
        {
          id: "presentation-txt",
          label: "Extract slide text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description: "Extract text from slide titles, text boxes and notes where present.",
          engine: "worker",
          category: "Extract text",
        },
        {
          id: "presentation-md",
          label: "Slide outline (MD)",
          extension: "md",
          mimeType: "text/markdown",
          description: "Create a Markdown outline with one heading per slide.",
          engine: "worker",
          category: "Text formats",
        },
        {
          id: "presentation-html",
          label: "Slide outline (HTML)",
          extension: "html",
          mimeType: "text/html",
          description:
            "Create a clean HTML document with one section per slide. Slide design and positioning are not reproduced.",
          engine: "worker",
          category: "Readable formats",
        },
        {
          id: "presentation-pdf",
          label: "Text-based PDF",
          extension: "pdf",
          mimeType: "application/pdf",
          description:
            "Create a PDF outline with one slide per section. Original visual slide layout is not reproduced.",
          engine: "worker",
          category: "Page formats",
        },
      ];
    return [
      {
        id: "inspect-txt",
        label: "Inspect as text (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "Create a readable inspection report for this presentation file.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];
  }

  if (family === "spreadsheet" || family === "data") {
    if (files.every(isBrowserTabularInput))
      return [
        {
          id: "sheet:xlsx",
          label: "Excel workbook (XLSX)",
          extension: "xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          description: "Create a multi-sheet workbook.",
          engine: "worker",
          category: "Workbooks",
        },
        {
          id: "sheet:xls",
          label: "Excel 97–2003 (XLS)",
          extension: "xls",
          mimeType: "application/vnd.ms-excel",
          description:
            "Create a legacy XLS workbook. Some modern features are not supported by this format.",
          engine: "worker",
          category: "Workbooks",
        },
        {
          id: "sheet:ods",
          label: "OpenDocument sheet (ODS)",
          extension: "ods",
          mimeType: "application/vnd.oasis.opendocument.spreadsheet",
          description: "Create an OpenDocument spreadsheet.",
          engine: "worker",
          category: "Workbooks",
        },
        {
          id: "sheet:csv",
          label: "CSV",
          extension: "csv",
          mimeType: "text/csv",
          description: "Export the first sheet as comma-separated values.",
          engine: "worker",
          category: "Data formats",
        },
        {
          id: "sheet:tsv",
          label: "TSV",
          extension: "tsv",
          mimeType: "text/tab-separated-values",
          description: "Export the first sheet as tab-separated values.",
          engine: "worker",
          category: "Data formats",
        },
        {
          id: "sheet:json",
          label: "JSON records",
          extension: "json",
          mimeType: "application/json",
          description: "Export rows as JSON records.",
          engine: "worker",
          category: "Data formats",
        },
        {
          id: "sheet:html",
          label: "HTML table",
          extension: "html",
          mimeType: "text/html",
          description: "Export each sheet as an HTML table.",
          engine: "worker",
          category: "Readable formats",
        },
        {
          id: "sheet:md",
          label: "Markdown tables (MD)",
          extension: "md",
          mimeType: "text/markdown",
          description:
            "Export each worksheet as a Markdown table. Cell formatting and formulas are not preserved.",
          engine: "worker",
          category: "Readable formats",
        },
        {
          id: "sheet:txt",
          label: "Plain text (TXT)",
          extension: "txt",
          mimeType: "text/plain",
          description: "Extract all worksheets into readable text tables.",
          engine: "worker",
          category: "Readable formats",
        },
        {
          id: "sheet:pdf",
          label: "PDF report",
          extension: "pdf",
          mimeType: "application/pdf",
          description:
            "Create a text-based PDF report from each worksheet. Cell styling and formulas are not reproduced.",
          engine: "worker",
          category: "Readable formats",
        },
      ];
    return [
      {
        id: "inspect-txt",
        label: "Inspect as text (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description: "Decode readable strings and show a file report.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];
  }

  if (family === "unknown")
    return [
      {
        id: "inspect-txt",
        label: "Inspect as text (TXT)",
        extension: "txt",
        mimeType: "text/plain",
        description:
          "Show file identification, readable embedded strings and a hexadecimal header. This is an inspection report, not semantic decoding.",
        engine: "worker",
        category: "Text and inspection",
      },
    ];

  return [
    {
      id: "inspect-txt",
      label: "Inspect as text (TXT)",
      extension: "txt",
      mimeType: "text/plain",
      description:
        "Show file identification, readable embedded strings and a hexadecimal header. This is an inspection report, not semantic decoding.",
      engine: "worker",
      category: "Text and inspection",
    },
  ];
}

export function browserSupportLabel(support: BrowserSupport): string {
  if (support === "browser") return "Browser options available";
  if (support === "desktop") return "Desktop engine required";
  return "Format not recognised";
}

export function familyLabel(family: FileFamily | "unknown"): string {
  return family === "unknown" ? "Other files" : FAMILY_LABELS[family];
}

export function browserBatchKeyForFamily(family: FileFamily | "unknown"): string {
  if (family === "spreadsheet" || family === "data") return "tabular-data";
  return family;
}

export function browserBatchLabelForKey(key: string): string {
  if (key === "tabular-data") return "tables and structured data";
  return familyLabel(key as FileFamily | "unknown").toLowerCase();
}

export function fileExtension(fileName: string): string {
  return getExtension(fileName).replace(/^\./, "").toUpperCase() || "FILE";
}

export function fileGroupKey(
  family: FileFamily | "unknown",
  support: BrowserSupport,
  formatKey?: string,
): string {
  return `${family}:${support}${formatKey ? `:${formatKey.toLowerCase()}` : ""}`;
}
