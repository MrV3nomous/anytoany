import type { EngineId } from "../core/universal-catalog.js";
import { findExecutable } from "./process.js";

interface EngineCheck {
  id: EngineId;
  label: string;
  candidates: string[];
  args?: string[];
  purpose: string;
}

const checks: EngineCheck[] = [
  {
    id: "sharp",
    label: "Sharp / libvips",
    candidates: [],
    purpose: "Common raster image decoding and encoding (bundled with npm dependencies).",
  },
  {
    id: "bmp-js",
    label: "bmp-js",
    candidates: [],
    purpose: "BMP/DIB input decoding (bundled with npm dependencies).",
  },
  {
    id: "heic-convert",
    label: "heic-convert",
    candidates: [],
    purpose: "HEIC/HEIF input decoding (bundled with npm dependencies).",
  },
  {
    id: "pdf-lib",
    label: "pdf-lib",
    candidates: [],
    purpose:
      "Local image-to-PDF, PDF merge and PDF split operations (bundled with npm dependencies).",
  },
  {
    id: "mammoth",
    label: "Mammoth DOCX parser",
    candidates: [],
    purpose: "DOCX text and HTML extraction (bundled with npm dependencies).",
  },
  {
    id: "xlsx",
    label: "SheetJS spreadsheet engine",
    candidates: [],
    purpose: "XLS/XLSX/ODS/CSV/TSV/JSON workbook conversion (bundled with npm dependencies).",
  },
  {
    id: "ffmpeg",
    label: "FFmpeg",
    candidates: ["ffmpeg.exe", "ffmpeg"],
    args: ["-version"],
    purpose: "Video/audio conversion, audio extraction and video frame export.",
  },
  {
    id: "ffprobe",
    label: "FFprobe",
    candidates: ["ffprobe.exe", "ffprobe"],
    args: ["-version"],
    purpose: "Inspect media streams and verify whether an input contains audio or video.",
  },
  {
    id: "7zip",
    label: "7-Zip",
    candidates: ["7z.exe", "7zz.exe", "7z", "7zz"],
    args: ["-h"],
    purpose:
      "Archive listing, extraction and supported archive creation. RAR creation is not supported.",
  },
  {
    id: "libreoffice",
    label: "LibreOffice",
    candidates: ["soffice.com", "soffice.exe", "soffice"],
    args: ["--version"],
    purpose: "Office document, spreadsheet and presentation conversion.",
  },
  {
    id: "poppler",
    label: "Poppler text",
    candidates: ["pdftotext.exe", "pdftotext"],
    args: ["-v"],
    purpose: "Extract selectable text from PDFs.",
  },
  {
    id: "poppler-render",
    label: "Poppler renderer",
    candidates: ["pdftoppm.exe", "pdftoppm"],
    args: ["-v"],
    purpose: "Render PDF pages into PNG or JPEG images.",
  },
  {
    id: "pandoc",
    label: "Pandoc",
    candidates: ["pandoc.exe", "pandoc"],
    args: ["--version"],
    purpose: "Markup and document-format conversion where compatible.",
  },
  {
    id: "calibre",
    label: "Calibre",
    candidates: ["ebook-convert.exe", "ebook-convert"],
    args: ["--version"],
    purpose: "E-book conversion.",
  },
  {
    id: "xorriso",
    label: "xorriso",
    candidates: ["xorriso.exe", "xorriso"],
    args: ["-version"],
    purpose: "Create ISO images from folders; 7-Zip does not create ISO.",
  },
  {
    id: "blender",
    label: "Blender",
    candidates: ["blender.exe", "blender"],
    args: ["--version"],
    purpose: "Future 3D model import/export adapter.",
  },
  {
    id: "ghostscript",
    label: "Ghostscript",
    candidates: ["gswin64c.exe", "gswin32c.exe", "gs"],
    args: ["--version"],
    purpose: "PostScript and selected PDF workflows.",
  },
  {
    id: "qpdf",
    label: "qpdf",
    candidates: ["qpdf.exe", "qpdf"],
    args: ["--version"],
    purpose: "Future PDF merge, split and structural optimisation workflows.",
  },
  {
    id: "mutool",
    label: "MuPDF tools",
    candidates: ["mutool.exe", "mutool"],
    args: ["-v"],
    purpose: "Alternative PDF inspection and rendering engine.",
  },
  {
    id: "tesseract",
    label: "Tesseract OCR",
    candidates: ["tesseract.exe", "tesseract"],
    args: ["--version"],
    purpose: "OCR text extraction from images and scanned PDF pages; browser uses Tesseract.js.",
  },
  {
    id: "imagemagick",
    label: "ImageMagick",
    candidates: ["magick.exe", "magick"],
    args: ["-version"],
    purpose: "Optional fallback for additional specialist image codecs.",
  },
  {
    id: "fontforge",
    label: "FontForge",
    candidates: ["fontforge.exe", "fontforge"],
    args: ["--version"],
    purpose: "Future font conversion workflow.",
  },
];

interface EngineStatus {
  id: EngineId;
  label: string;
  available: boolean;
  executable?: string;
  version?: string;
  purpose: string;
}

export async function inspectEngines(): Promise<EngineStatus[]> {
  const result: EngineStatus[] = [];
  for (const check of checks) {
    if (["sharp", "pdf-lib", "bmp-js", "heic-convert", "mammoth", "xlsx"].includes(check.id)) {
      try {
        if (check.id === "sharp") {
          const sharp = (await import("sharp")).default;
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: sharp.versions.vips ?? "bundled",
            purpose: check.purpose,
          });
        } else if (check.id === "pdf-lib") {
          await import("pdf-lib");
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: "npm dependency",
            purpose: check.purpose,
          });
        } else if (check.id === "bmp-js") {
          await import("bmp-js");
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: "npm dependency",
            purpose: check.purpose,
          });
        } else if (check.id === "heic-convert") {
          await import("heic-convert");
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: "npm dependency",
            purpose: check.purpose,
          });
        } else if (check.id === "mammoth") {
          await import("mammoth");
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: "npm dependency",
            purpose: check.purpose,
          });
        } else {
          await import("xlsx");
          result.push({
            id: check.id,
            label: check.label,
            available: true,
            version: "npm dependency",
            purpose: check.purpose,
          });
        }
      } catch {
        result.push({ id: check.id, label: check.label, available: false, purpose: check.purpose });
      }
      continue;
    }
    const found = await findExecutable(check.candidates, check.args);
    result.push({
      id: check.id,
      label: check.label,
      available: Boolean(found),
      ...(found ? { executable: found.path, version: found.version } : {}),
      purpose: check.purpose,
    });
  }
  return result;
}

export async function printEngineReport(): Promise<void> {
  console.log("\nAnyToAny — local conversion engines\n");
  console.log("No file is uploaded. These tools run locally on your device.\n");
  const engines = await inspectEngines();
  for (const engine of engines) {
    const status = engine.available ? "AVAILABLE" : "NOT FOUND";
    console.log(
      `${status.padEnd(11)} ${engine.label}${engine.version ? ` — ${engine.version}` : ""}`,
    );
    console.log(`            ${engine.purpose}`);
  }
  console.log("\nInstall only the engines for the file families you intend to convert.");
}
