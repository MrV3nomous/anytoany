import { mkdtemp, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { strFromU8 } from "fflate";
import { getPresentationSlideOrder } from "../core/presentation.js";
import { unzipWithinLimits, validateZipArchive } from "../core/zip-safety.js";
import { runDocumentCommand } from "./document.js";
import { commitStagedOutput, createOutputStagingDirectory } from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const MAX_TEXT_INPUT_BYTES = 128 * 1024 * 1024;
const MAX_SPREADSHEET_INPUT_BYTES = 100 * 1024 * 1024;
const MAX_PDF_INPUT_BYTES = 500 * 1024 * 1024;
const MAX_EXTRACTED_TEXT_BYTES = 32 * 1024 * 1024;
const OFFICE_ZIP_LIMITS = {
  maxEntries: 5_000,
  maxCompressedBytes: MAX_SPREADSHEET_INPUT_BYTES,
  maxExpandedBytes: 256 * 1024 * 1024,
  maxEntryBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 200,
};

export function decodeXmlText(value: string): string {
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

async function inspectBinary(input: string): Promise<string> {
  const info = await stat(input);
  const handle = await open(input, "r");
  const sample = Buffer.alloc(Math.min(info.size, 2 * 1024 * 1024));
  try {
    await handle.read(sample, 0, sample.length, 0);
  } finally {
    await handle.close();
  }
  const printable = [...sample]
    .map((byte) =>
      byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)
        ? String.fromCharCode(byte)
        : "\0",
    )
    .join("");
  const strings = [...new Set(printable.match(/[\x20-\x7E]{5,}/g) ?? [])].slice(0, 500);
  const preview = sample.toString("utf8").replaceAll(String.fromCharCode(0), "");
  const ratio = sample.length
    ? [...sample].filter(
        (byte) => byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126),
      ).length / sample.length
    : 0;
  return [
    "AnyToAny file inspection",
    `Name: ${path.basename(input)}`,
    `Extension: ${path.extname(input).toLowerCase() || "none"}`,
    `Bytes: ${info.size}`,
    `Sampled bytes: ${sample.length}`,
    `Text-like sample: ${Math.round(ratio * 100)}% printable bytes`,
    `Header (hex): ${
      sample
        .subarray(0, 64)
        .toString("hex")
        .match(/.{1,2}/g)
        ?.join(" ") ?? "empty"
    }`,
    "",
    ratio > 0.88
      ? `UTF-8 text preview:\n${preview.slice(0, 16000)}`
      : "UTF-8 preview is omitted because this appears to be binary data.",
    "",
    "Readable embedded strings:",
    strings.join("\n") || "No printable strings were found in the sample.",
    "",
    "This is a diagnostic view, not a semantic decode. Use a matching codec or parser for faithful conversion.",
  ].join("\n");
}

async function extractDocx(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_SPREADSHEET_INPUT_BYTES)
    throw new Error("DOCX input exceeds the 100 MB extraction safety limit.");
  validateZipArchive(new Uint8Array(await readFile(input)), OFFICE_ZIP_LIMITS);
  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ path: input });
  return result.value;
}

async function extractSpreadsheet(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_SPREADSHEET_INPUT_BYTES)
    throw new Error("Spreadsheet input exceeds the 100 MB extraction safety limit.");
  const bytes = await readFile(input);
  if ([".xlsx", ".xlsm", ".ods", ".ots"].includes(path.extname(input).toLowerCase()))
    validateZipArchive(new Uint8Array(bytes), OFFICE_ZIP_LIMITS);
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(bytes, {
    type: "buffer",
    cellDates: true,
    raw: false,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellNF: false,
    bookFiles: false,
    bookVBA: false,
  });
  if (workbook.SheetNames.length > 200)
    throw new Error("Workbook exceeds the 200-sheet extraction safety limit.");
  let cellCount = 0;
  for (const name of workbook.SheetNames) {
    const reference = workbook.Sheets[name]?.["!ref"];
    if (!reference) continue;
    const range = XLSX.utils.decode_range(reference);
    cellCount += (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1);
    if (!Number.isSafeInteger(cellCount) || cellCount > 1_000_000)
      throw new Error("Workbook exceeds the 1,000,000-cell extraction safety limit.");
  }
  const output = workbook.SheetNames.map(
    (name) => `## ${name}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name], { FS: "\t" })}`,
  ).join("\n\n");
  if (Buffer.byteLength(output) > MAX_EXTRACTED_TEXT_BYTES)
    throw new Error("Extracted spreadsheet text exceeds the 32 MB safety limit.");
  return output;
}

async function extractPresentation(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_SPREADSHEET_INPUT_BYTES)
    throw new Error("PowerPoint extraction is limited to regular files no larger than 100 MB.");
  const archive = unzipWithinLimits(new Uint8Array(await readFile(input)), OFFICE_ZIP_LIMITS);
  const names = getPresentationSlideOrder(
    archive["ppt/presentation.xml"] ? strFromU8(archive["ppt/presentation.xml"]) : "",
    archive["ppt/_rels/presentation.xml.rels"]
      ? strFromU8(archive["ppt/_rels/presentation.xml.rels"])
      : "",
    Object.keys(archive),
  );
  if (!names.length) throw new Error("No PowerPoint slide XML was found.");
  if (names.length > 1_000) throw new Error("PowerPoint extraction is limited to 1,000 slides.");
  const output = names
    .map((name, index) => {
      const xml = strFromU8(archive[name]);
      const paragraphs = [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
        .map((paragraph) =>
          [...paragraph[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
            .map((match) => decodeXmlText(match[1]))
            .join(""),
        )
        .filter(Boolean);
      const text = paragraphs.join("\n");
      return `Slide ${index + 1}\n${text || "[No text found]"}`;
    })
    .join("\n\n");
  if (Buffer.byteLength(output) > MAX_EXTRACTED_TEXT_BYTES)
    throw new Error("PowerPoint extraction exceeds the 32 MB text safety limit.");
  return output;
}

async function extractPdf(input: string, language: string, ocr: boolean): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_PDF_INPUT_BYTES)
    throw new Error("PDF extraction is limited to regular files no larger than 500 MB.");
  const pdftotext = await requireExecutable(["pdftotext.exe", "pdftotext"], "Poppler pdftotext", [
    "-v",
  ]);
  const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-text-"));
  const textPath = path.join(temp, "extract.txt");
  try {
    await runLocal(
      pdftotext,
      ["-enc", "UTF-8", "-layout", path.resolve(input), textPath],
      5 * 60 * 1000,
      32 * 1024 * 1024,
    );
    const textInfo = await stat(textPath);
    if (textInfo.size > MAX_EXTRACTED_TEXT_BYTES)
      throw new Error("Extracted PDF text exceeds the 32 MB safety limit.");
    const text = await readFile(textPath, "utf8");
    if (text.trim() || !ocr) return text;
    const pdfinfo = await requireExecutable(["pdfinfo.exe", "pdfinfo"], "Poppler pdfinfo", ["-v"]);
    const pdfDetails = await runLocal(pdfinfo, [path.resolve(input)], 60_000, 4 * 1024 * 1024);
    const pageCount = Number(pdfDetails.stdout.match(/^Pages:\s+(\d+)/im)?.[1]);
    if (!Number.isSafeInteger(pageCount) || pageCount < 1)
      throw new Error("Poppler could not determine the PDF page count for OCR.");
    if (pageCount > 200)
      throw new Error("PDF OCR is limited to 200 pages per file to protect memory and disk space.");
    const pdftoppm = await requireExecutable(["pdftoppm.exe", "pdftoppm"], "Poppler pdftoppm", [
      "-v",
    ]);
    const tesseract = await requireExecutable(["tesseract.exe", "tesseract"], "Tesseract OCR", [
      "--version",
    ]);
    const prefix = path.join(temp, "page");
    await runLocal(
      pdftoppm,
      [
        "-f",
        "1",
        "-l",
        String(pageCount),
        "-scale-to",
        "4096",
        "-png",
        path.resolve(input),
        prefix,
      ],
      30 * 60 * 1000,
      64 * 1024 * 1024,
    );
    const pages = (await readdir(temp))
      .filter((name) => /^page-\d+\.png$/i.test(name))
      .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
    if (pages.length !== pageCount)
      throw new Error("PDF page rendering did not produce the expected number of OCR images.");
    const output: string[] = [];
    let outputBytes = 0;
    for (let index = 0; index < pages.length; index += 1) {
      const pagePath = path.join(temp, pages[index]);
      try {
        const result = await runLocal(
          tesseract,
          [pagePath, "stdout", "-l", language],
          10 * 60 * 1000,
          16 * 1024 * 1024,
        );
        outputBytes += Buffer.byteLength(result.stdout);
        if (outputBytes > MAX_EXTRACTED_TEXT_BYTES)
          throw new Error("OCR text exceeds the 32 MB extraction safety limit.");
        output.push(`Page ${index + 1}\n${result.stdout.trim()}`);
      } finally {
        await rm(pagePath, { force: true });
      }
    }
    return output.join("\n\n");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function extractImage(input: string, language: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_TEXT_INPUT_BYTES)
    throw new Error("Image OCR is limited to regular files no larger than 128 MB.");
  const tesseract = await requireExecutable(["tesseract.exe", "tesseract"], "Tesseract OCR", [
    "--version",
  ]);
  const result = await runLocal(
    tesseract,
    [path.resolve(input), "stdout", "-l", language],
    20 * 60 * 1000,
    32 * 1024 * 1024,
  );
  return result.stdout;
}

async function extractMediaMetadata(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > 1024 * 1024 * 1024)
    throw new Error("Media inspection is limited to regular files no larger than 1 GB.");
  const ffprobe = await requireExecutable(["ffprobe.exe", "ffprobe"], "FFprobe", ["-version"]);
  const result = await runLocal(
    ffprobe,
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", path.resolve(input)],
    60_000,
    16 * 1024 * 1024,
  );
  return JSON.stringify(JSON.parse(result.stdout), null, 2);
}

async function extractArchive(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > 512 * 1024 * 1024)
    throw new Error("Archive inspection is limited to regular files no larger than 512 MB.");
  const sevenZip = await requireExecutable(["7z.exe", "7zz.exe", "7z", "7zz"], "7-Zip", ["-h"]);
  const result = await runLocal(
    sevenZip,
    ["l", "-slt", path.resolve(input)],
    5 * 60 * 1000,
    32 * 1024 * 1024,
  );
  return result.stdout;
}

async function extractText(input: string, language: string, ocr: boolean): Promise<string> {
  const extension = path.extname(input).toLowerCase();
  if (
    [
      ".txt",
      ".md",
      ".markdown",
      ".rst",
      ".org",
      ".html",
      ".htm",
      ".xhtml",
      ".xml",
      ".json",
      ".jsonl",
      ".ndjson",
      ".yaml",
      ".yml",
      ".toml",
      ".ini",
      ".csv",
      ".tsv",
      ".sql",
      ".srt",
      ".vtt",
      ".ass",
      ".ssa",
      ".tex",
    ].includes(extension)
  ) {
    const info = await stat(input);
    if (!info.isFile() || info.size > MAX_TEXT_INPUT_BYTES)
      throw new Error("Text extraction is limited to regular files no larger than 128 MB.");
    const value = await readFile(input, "utf8");
    if ([".html", ".htm", ".xhtml"].includes(extension))
      return value
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .trim();
    return value;
  }
  if ([".docx"].includes(extension)) return extractDocx(input);
  if ([".xlsx", ".xls", ".xlsm", ".xlt", ".ods", ".ots", ".numbers"].includes(extension))
    return extractSpreadsheet(input);
  if ([".pptx", ".pptm", ".ppsx"].includes(extension)) return extractPresentation(input);
  if (
    [
      ".doc",
      ".odt",
      ".ott",
      ".rtf",
      ".wps",
      ".wpd",
      ".pages",
      ".ppt",
      ".pptm",
      ".pps",
      ".odp",
      ".otp",
      ".key",
    ].includes(extension)
  ) {
    const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-office-text-"));
    try {
      await runDocumentCommand([
        "convert",
        path.resolve(input),
        "--output",
        temp,
        "--format",
        "txt",
        "--overwrite",
      ]);
      return await readFile(
        path.join(temp, `${path.basename(input, path.extname(input))}.txt`),
        "utf8",
      );
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  if (extension === ".pdf") return extractPdf(input, language, ocr);
  if (
    [
      ".jpg",
      ".jpeg",
      ".png",
      ".tif",
      ".tiff",
      ".bmp",
      ".webp",
      ".gif",
      ".heic",
      ".heif",
      ".avif",
    ].includes(extension)
  )
    return extractImage(input, language);
  if (
    [
      ".mp3",
      ".wav",
      ".flac",
      ".m4a",
      ".aac",
      ".ogg",
      ".opus",
      ".mp4",
      ".mov",
      ".mkv",
      ".webm",
      ".avi",
      ".mpeg",
      ".mpg",
    ].includes(extension)
  )
    return extractMediaMetadata(input);
  if ([".epub", ".mobi", ".azw3", ".fb2", ".lit", ".lrf", ".pdb"].includes(extension)) {
    const calibre = await requireExecutable(
      ["ebook-convert.exe", "ebook-convert"],
      "Calibre ebook-convert",
      ["--version"],
    );
    const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-ebook-text-"));
    const output = path.join(temp, "extract.txt");
    try {
      await runLocal(calibre, [path.resolve(input), output], 30 * 60 * 1000, 32 * 1024 * 1024);
      return await readFile(output, "utf8");
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  if ([".zip", ".7z", ".rar", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".iso"].includes(extension))
    return extractArchive(input);
  if (
    [
      ".obj",
      ".mtl",
      ".gltf",
      ".gcode",
      ".dxf",
      ".step",
      ".stp",
      ".iges",
      ".igs",
      ".3mf",
      ".srt",
      ".vtt",
      ".ass",
      ".ssa",
      ".sbv",
      ".ttml",
    ].includes(extension)
  ) {
    const info = await stat(input);
    if (!info.isFile() || info.size > MAX_TEXT_INPUT_BYTES)
      throw new Error("Text-based engineering and subtitle inspection is limited to 128 MB.");
    const bytes = await readFile(input);
    const decoded = bytes.toString("utf8");
    if (!decoded.includes("\u0000") && decoded.trim()) return decoded;
  }
  return inspectBinary(input);
}

export async function runTextCommand(argv: string[]): Promise<void> {
  const command = new Command("text");
  command
    .description("Extract readable content or create a diagnostic text view from local files.")
    .argument("<input>", "Source file")
    .requiredOption("-o, --output <file>", "Explicit TXT output path")
    .option("--language <code>", "Tesseract language code", "eng")
    .option("--ocr", "OCR scanned PDF pages when selectable text is absent", false)
    .option("--overwrite", "Replace an existing output", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const source = path.resolve(input);
      const output = path.resolve(String(options.output));
      if (source === output) throw new Error("The text output cannot overwrite the source file.");
      try {
        await readFile(output);
        if (!options.overwrite)
          throw new Error(`Output exists: ${output}. Use --overwrite to replace it.`);
      } catch (error) {
        if (error instanceof Error && !((error as NodeJS.ErrnoException).code === "ENOENT"))
          throw error;
      }
      let text: string;
      try {
        text = await extractText(source, String(options.language), options.ocr === true);
      } catch (error) {
        const diagnostic = await inspectBinary(source);
        const reason = error instanceof Error ? error.message : String(error);
        text = `${diagnostic}\n\nSemantic extraction was unavailable: ${reason}`;
      }
      const stagingDirectory = await createOutputStagingDirectory(path.dirname(output));
      const stagedOutput = path.join(stagingDirectory, path.basename(output));
      try {
        await writeFile(stagedOutput, text.endsWith("\n") ? text : `${text}\n`, "utf8");
        await commitStagedOutput(stagedOutput, output, options.overwrite === true);
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
      console.log(`Text output saved: ${output}`);
      console.log(
        "Format-aware extraction is used where a parser or codec is available. Otherwise, AnyToAny writes a diagnostic TXT report instead of failing without an output.",
      );
    });
  await command.parseAsync(argv, { from: "user" });
}
