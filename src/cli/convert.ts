import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { strFromU8 } from "fflate";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { getPresentationSlideOrder } from "../core/presentation.js";
import { type ConversionOptions, INPUT_EXTENSIONS } from "../core/types.js";
import {
  detectFormatByExtension,
  type FileFamily,
  isRouteCompatible,
} from "../core/universal-catalog.js";
import { unzipWithinLimits, validateZipArchive } from "../core/zip-safety.js";
import { runArchiveCommand } from "./archive.js";
import { convertTabularFile, isTabularInput } from "./data.js";
import { runDocumentCommand } from "./document.js";
import { runEbookCommand } from "./ebook.js";
import { runImageMagickCommand } from "./image.js";
import { runMediaCommand } from "./media.js";
import { commitStagedOutput, createOutputStagingDirectory } from "./output.js";
import { runPdfCommand } from "./pdf.js";
import { requireExecutable, runLocal } from "./process.js";
import { decodeXmlText, runTextCommand } from "./text.js";

const IMAGE_OUTPUTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "avif",
  "gif",
  "tif",
  "tiff",
  "bmp",
  "svg",
  "jxl",
  "jp2",
  "ppm",
  "psd",
  "ico",
  "icns",
  "exr",
  "hdr",
  "tga",
  "dds",
  "qoi",
]);
const VIDEO_OUTPUTS = new Set([
  "mp4",
  "m4v",
  "mov",
  "mkv",
  "webm",
  "avi",
  "mpg",
  "mpeg",
  "flv",
  "ts",
  "3gp",
  "wmv",
  "ogv",
  "gif",
]);
const AUDIO_OUTPUTS = new Set([
  "mp3",
  "wav",
  "flac",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "aiff",
  "ac3",
  "eac3",
  "mp2",
  "wma",
  "mka",
  "au",
  "caf",
]);
const DOCUMENT_OUTPUTS = new Set([
  "pdf",
  "docx",
  "odt",
  "rtf",
  "txt",
  "md",
  "markdown",
  "html",
  "htm",
  "xhtml",
  "doc",
  "pptx",
  "ppt",
  "odp",
  "xlsx",
  "xls",
  "ods",
  "csv",
  "tsv",
]);
const ARCHIVE_OUTPUTS = new Set([
  "zip",
  "7z",
  "tar",
  "tar.gz",
  "tar.bz2",
  "tar.xz",
  "tgz",
  "tbz2",
  "txz",
  "iso",
]);
const EBOOK_OUTPUTS = new Set([
  "epub",
  "mobi",
  "azw3",
  "fb2",
  "lit",
  "lrf",
  "pdb",
  "pdf",
  "txt",
  "rtf",
  "docx",
  "htmlz",
]);
const SUBTITLE_OUTPUTS = new Set(["srt", "vtt", "ass", "ssa"]);
const MAX_OFFICE_INPUT_BYTES = 100 * 1024 * 1024;
const MAX_OFFICE_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_EXTRACTED_DOCUMENT_BYTES = 32 * 1024 * 1024;
const MAX_PDF_INPUT_BYTES = 250 * 1024 * 1024;
const OFFICE_ZIP_LIMITS = {
  maxEntries: 5_000,
  maxCompressedBytes: MAX_OFFICE_INPUT_BYTES,
  maxExpandedBytes: MAX_OFFICE_EXPANDED_BYTES,
  maxEntryBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 200,
};
const PLAIN_TEXT_INPUTS = new Set([
  "txt",
  "md",
  "markdown",
  "rst",
  "org",
  "html",
  "htm",
  "xhtml",
  "xml",
  "tex",
  "latex",
  "yaml",
  "yml",
  "toml",
  "ini",
  "sql",
  "srt",
  "vtt",
  "ass",
  "ssa",
  "sbv",
]);

function extension(value: string): string {
  return value.toLowerCase().replace(/^\./, "");
}

function familyFor(value: string): FileFamily | "unknown" {
  const name = `source.${value}`;
  if (value === "txt" || value === "md" || value === "html") return "document";
  return detectFormatByExtension(name)?.family ?? "unknown";
}

async function ensureDifferentPaths(input: string, output: string): Promise<void> {
  if (path.resolve(input) === path.resolve(output))
    throw new Error("Input and output paths must be different.");
  try {
    await access(output);
    throw new Error(`Output already exists: ${output}. Use --overwrite to replace it.`);
  } catch (error) {
    if (error instanceof Error && !((error as NodeJS.ErrnoException).code === "ENOENT"))
      throw error;
  }
}

async function writeTextPdf(text: string, output: string): Promise<void> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 46;
  const fontSize = 9;
  const maxLineCharacters = 108;
  if (Buffer.byteLength(text) > 4 * 1024 * 1024)
    throw new Error("Text-to-PDF conversion is limited to 4 MB of UTF-8 text.");
  const lines = text.split(/\r?\n/).flatMap((line) => {
    if (line.length <= maxLineCharacters) return [line];
    const wrapped: string[] = [];
    let current = "";
    for (const word of line.split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxLineCharacters && current) {
        wrapped.push(current);
        current = word;
      } else current = candidate;
    }
    if (current) wrapped.push(current);
    return wrapped;
  });
  if (lines.length > 52_000)
    throw new Error("Generated PDF would exceed the 1,000-page safety limit.");
  let page = document.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  for (const line of lines) {
    if (y < margin) {
      page = document.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    const options = { x: margin, y, size: fontSize, font, color: rgb(0.12, 0.13, 0.15) };
    try {
      page.drawText(line, options);
    } catch {
      page.drawText(line.replace(/[^\x20-\x7E]/g, "?"), options);
    }
    y -= 13;
  }
  const bytes = await document.save();
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripHtmlToText(value: string): string {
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
        `${"#".repeat(Number(level))} ${stripHtmlToText(content)}\n\n`,
    )
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/(strong|b)>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/(em|i)>/gi, "*$2*")
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_, href: string, content: string) => `[${stripHtmlToText(content)}](${href})`,
    )
    .replace(
      /<li\b[^>]*>([\s\S]*?)<\/li>/gi,
      (_, content: string) => `- ${stripHtmlToText(content)}\n`,
    )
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

function markdownToHtml(value: string, title: string): string {
  const escaped = escapeHtml(value);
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body>${blocks.join("\n")}</body></html>`;
}

async function convertDocxWithMammoth(
  input: string,
  output: string,
  format: "html" | "md" | "pdf",
): Promise<void> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_OFFICE_INPUT_BYTES)
    throw new Error("DOCX conversion is limited to regular files no larger than 100 MB.");
  const mammoth = await import("mammoth");
  const buffer = await readFile(input);
  validateZipArchive(new Uint8Array(buffer), OFFICE_ZIP_LIMITS);
  if (format === "html" || format === "md") {
    const converted = await mammoth.convertToHtml({ buffer });
    const title = path.basename(input);
    const outputText =
      format === "md"
        ? htmlToMarkdown(converted.value)
        : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body>${converted.value}</body></html>`;
    if (Buffer.byteLength(outputText) > MAX_EXTRACTED_DOCUMENT_BYTES)
      throw new Error("DOCX text export exceeds the 32 MB output safety limit.");
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, outputText, "utf8");
    return;
  }
  const extracted = await mammoth.extractRawText({ buffer });
  await writeTextPdf(extracted.value, output);
}

async function extractPresentationText(input: string): Promise<string> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_OFFICE_INPUT_BYTES)
    throw new Error("PowerPoint text export is limited to regular files no larger than 100 MB.");
  const files = unzipWithinLimits(new Uint8Array(await readFile(input)), OFFICE_ZIP_LIMITS);
  const slides = getPresentationSlideOrder(
    files["ppt/presentation.xml"] ? strFromU8(files["ppt/presentation.xml"]) : "",
    files["ppt/_rels/presentation.xml.rels"]
      ? strFromU8(files["ppt/_rels/presentation.xml.rels"])
      : "",
    Object.keys(files),
  );
  if (!slides.length) throw new Error("No readable PowerPoint slide XML was found.");
  if (slides.length > 1_000) throw new Error("PowerPoint text export is limited to 1,000 slides.");
  const output = slides
    .map((name, index) => {
      const xml = strFromU8(files[name]);
      const paragraphs = [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
        .map((paragraph) =>
          [...paragraph[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
            .map((match) => decodeXmlText(match[1]))
            .join(""),
        )
        .filter(Boolean);
      const text = paragraphs.join("\n");
      return `## Slide ${index + 1}\n\n${text || "[No text found on this slide]"}`;
    })
    .join("\n\n");
  if (Buffer.byteLength(output) > MAX_EXTRACTED_DOCUMENT_BYTES)
    throw new Error("PowerPoint text export exceeds the 32 MB output safety limit.");
  return output;
}

async function extractOdtContent(input: string): Promise<{ markdown: string; plain: string }> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_OFFICE_INPUT_BYTES)
    throw new Error("OpenDocument conversion is limited to regular files no larger than 100 MB.");
  const files = unzipWithinLimits(new Uint8Array(await readFile(input)), OFFICE_ZIP_LIMITS);
  const content = files["content.xml"];
  if (!content) throw new Error("The OpenDocument package does not contain content.xml.");
  const xml = strFromU8(content);
  const paragraphs = [...xml.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/gi)]
    .map((match) => {
      const element = match[1].toLowerCase();
      const level = Number(match[2].match(/text:outline-level=["'](\d+)["']/i)?.[1] ?? 2);
      const value = match[3]
        .replace(/<text:line-break\s*\/>/gi, "\n")
        .replace(/<text:tab\s*\/>/gi, "\t")
        .replace(/<text:s\s*\/>/gi, " ")
        .replace(/<text:s\b[^>]*text:c=["'](\d+)["'][^>]*\/>/gi, (_, count: string) =>
          " ".repeat(Math.min(20, Number(count))),
        )
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .trim();
      return { element, level: Math.max(1, Math.min(6, level)), value };
    })
    .filter((entry) => entry.value);
  const markdown = paragraphs
    .map((entry) =>
      entry.element === "h" ? `${"#".repeat(entry.level)} ${entry.value}` : entry.value,
    )
    .join("\n\n");
  const plain = paragraphs.map((entry) => entry.value).join("\n\n");
  if (Buffer.byteLength(markdown) > MAX_EXTRACTED_DOCUMENT_BYTES)
    throw new Error("OpenDocument text export exceeds the 32 MB output safety limit.");
  return { markdown, plain };
}

async function convertPdfToTextDocument(
  input: string,
  output: string,
  format: "md" | "html",
): Promise<void> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_PDF_INPUT_BYTES)
    throw new Error("PDF text conversion is limited to regular files no larger than 250 MB.");
  const pdfinfo = await requireExecutable(["pdfinfo.exe", "pdfinfo"], "Poppler pdfinfo", ["-v"]);
  const details = await runLocal(pdfinfo, [path.resolve(input)], 60_000, 4 * 1024 * 1024);
  const pageCount = Number(details.stdout.match(/^Pages:\s+(\d+)/im)?.[1]);
  if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 1_000)
    throw new Error(
      "PDF text conversion requires a readable PDF containing no more than 1,000 pages.",
    );
  const pdftotext = await requireExecutable(["pdftotext.exe", "pdftotext"], "Poppler pdftotext", [
    "-v",
  ]);
  const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-pdf-text-"));
  const textPath = path.join(temp, "extract.txt");
  try {
    await runLocal(
      pdftotext,
      ["-enc", "UTF-8", "-layout", path.resolve(input), textPath],
      5 * 60 * 1000,
      32 * 1024 * 1024,
    );
    const textInfo = await stat(textPath);
    if (textInfo.size > MAX_EXTRACTED_DOCUMENT_BYTES)
      throw new Error("PDF text export exceeds the 32 MB output safety limit.");
    const text = await readFile(textPath, "utf8");
    const outputText = format === "md" ? text : markdownToHtml(text, path.basename(input));
    if (Buffer.byteLength(outputText) > MAX_EXTRACTED_DOCUMENT_BYTES)
      throw new Error("PDF document export exceeds the 32 MB output safety limit.");
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, outputText, "utf8");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function tabularTextForPdf(input: string): Promise<string> {
  const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-table-pdf-"));
  const textPath = path.join(temp, "table.txt");
  try {
    await convertTabularFile(input, textPath);
    return await readFile(textPath, "utf8");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function convertPdfToPdf(input: string, output: string): Promise<void> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_PDF_INPUT_BYTES)
    throw new Error("PDF re-saving is limited to regular files no larger than 250 MB.");
  const source = await PDFDocument.load(await readFile(input));
  if (source.getPageCount() > 1_000) throw new Error("PDF re-saving is limited to 1,000 pages.");
  const bytes = await source.save({ useObjectStreams: true });
  if (bytes.byteLength > 512 * 1024 * 1024)
    throw new Error("Re-saved PDF exceeds the 512 MB output safety limit.");
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
}

async function convertVideoToImage(input: string, output: string, format: string): Promise<void> {
  const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-frame-"));
  try {
    await runMediaCommand([
      "frames",
      input,
      "--output",
      temp,
      "--format",
      format === "jpeg" ? "jpg" : format,
      "--fps",
      "1",
      "--max-frames",
      "1",
    ]);
    const images = (await readdir(temp)).filter((name) => /\.(jpg|jpeg|png)$/i.test(name));
    if (!images.length) throw new Error("FFmpeg did not extract a video frame.");
    await mkdir(path.dirname(output), { recursive: true });
    await rename(path.join(temp, images[0]), output);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function convertPdfToImage(input: string, output: string, format: string): Promise<void> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_PDF_INPUT_BYTES)
    throw new Error("PDF page rendering is limited to regular files no larger than 250 MB.");
  if (!["jpg", "jpeg", "png"].includes(format))
    throw new Error("PDF page output currently supports JPG or PNG in the generic converter.");
  const pdftoppm = await requireExecutable(["pdftoppm.exe", "pdftoppm"], "Poppler pdftoppm", [
    "-v",
  ]);
  await mkdir(path.dirname(output), { recursive: true });
  const temp = await mkdtemp(path.join(os.tmpdir(), "anytoany-pdf-image-"));
  const prefix = path.join(temp, "page");
  try {
    const args = [format === "png" ? "-png" : "-jpeg", "-f", "1", "-l", "1", "-r", "150"];
    args.push(path.resolve(input), prefix);
    await runLocal(pdftoppm, args, 10 * 60 * 1000, 32 * 1024 * 1024);
    const images = await readdir(temp);
    const image = images.find((name) => /\.(png|jpg)$/i.test(name));
    if (!image) throw new Error("Poppler did not render the first PDF page.");
    await rename(path.join(temp, image), output);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function performGenericConversion(
  input: string,
  output: string,
  overwrite: boolean,
): Promise<void> {
  const source = path.resolve(input);
  const destination = path.resolve(output);
  const inputExtension =
    path
      .basename(source)
      .toLowerCase()
      .match(/\.([a-z0-9.]+)$/)?.[1] ?? "";
  const outputExtension = extension(path.basename(destination).match(/\.([a-z0-9.]+)$/)?.[1] ?? "");
  if (!outputExtension) throw new Error("The output path must include a target extension.");
  if (source === destination) throw new Error("Input and output paths must be different.");
  const sourceInfo = await stat(source);
  if (!sourceInfo.isFile()) throw new Error("The input path is not a regular file.");
  const sourceFamily = familyFor(inputExtension);
  const targetFamily = familyFor(outputExtension);
  const directory = path.dirname(destination);

  if (outputExtension === "txt") {
    await runTextCommand([
      source,
      "--output",
      destination,
      ...(sourceFamily === "pdf" ? ["--ocr"] : []),
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    return;
  }
  if (sourceFamily === "document" && inputExtension === "docx" && outputExtension === "html") {
    await convertDocxWithMammoth(source, destination, "html");
    return;
  }
  if (
    sourceFamily === "document" &&
    inputExtension === "docx" &&
    ["md", "markdown"].includes(outputExtension)
  ) {
    await convertDocxWithMammoth(source, destination, "md");
    return;
  }
  if (sourceFamily === "document" && inputExtension === "docx" && outputExtension === "pdf") {
    await convertDocxWithMammoth(source, destination, "pdf");
    return;
  }
  if (
    sourceFamily === "document" &&
    ["odt", "ott"].includes(inputExtension) &&
    ["md", "markdown", "html", "pdf"].includes(outputExtension)
  ) {
    const extracted = await extractOdtContent(source);
    if (["md", "markdown"].includes(outputExtension)) {
      await mkdir(directory, { recursive: true });
      await writeFile(destination, extracted.markdown, "utf8");
    } else if (outputExtension === "html") {
      await mkdir(directory, { recursive: true });
      await writeFile(
        destination,
        markdownToHtml(extracted.markdown, path.basename(source)),
        "utf8",
      );
    } else {
      await writeTextPdf(extracted.plain, destination);
    }
    return;
  }
  if (
    sourceFamily === "presentation" &&
    ["pptx", "pptm", "ppsx"].includes(inputExtension) &&
    ["md", "markdown", "html", "pdf"].includes(outputExtension)
  ) {
    const markdown = await extractPresentationText(source);
    if (["md", "markdown"].includes(outputExtension)) {
      await mkdir(directory, { recursive: true });
      await writeFile(destination, markdown, "utf8");
    } else if (outputExtension === "html") {
      await mkdir(directory, { recursive: true });
      await writeFile(destination, markdownToHtml(markdown, path.basename(source)), "utf8");
    } else {
      await writeTextPdf(markdown.replace(/^## /gm, ""), destination);
    }
    return;
  }
  if (sourceFamily === "pdf" && ["md", "markdown", "html"].includes(outputExtension)) {
    await convertPdfToTextDocument(source, destination, outputExtension === "html" ? "html" : "md");
    return;
  }
  if (
    PLAIN_TEXT_INPUTS.has(inputExtension) &&
    ["md", "markdown", "html", "htm", "xhtml"].includes(outputExtension)
  ) {
    if (sourceInfo.size > MAX_EXTRACTED_DOCUMENT_BYTES)
      throw new Error("Text and markup conversion is limited to 32 MB per input file.");
    const sourceText = await readFile(source, "utf8");
    const htmlInput = ["html", "htm", "xhtml"].includes(inputExtension);
    const markdownInput = ["md", "markdown"].includes(inputExtension);
    const outputText = ["md", "markdown"].includes(outputExtension)
      ? htmlInput
        ? htmlToMarkdown(sourceText)
        : sourceText
      : htmlInput
        ? sourceText
        : markdownInput
          ? markdownToHtml(sourceText, path.basename(source))
          : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(path.basename(source))}</title></head><body><pre>${escapeHtml(sourceText)}</pre></body></html>`;
    await mkdir(directory, { recursive: true });
    await writeFile(destination, outputText, "utf8");
    return;
  }
  if (outputExtension === "pdf" && PLAIN_TEXT_INPUTS.has(inputExtension)) {
    if (sourceInfo.size > 4 * 1024 * 1024)
      throw new Error("Text-to-PDF conversion is limited to 4 MB of UTF-8 source text.");
    let text = await readFile(source, "utf8");
    if (["html", "htm", "xhtml"].includes(inputExtension)) {
      text = text
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/[ \t]+/g, " ")
        .trim();
    }
    await writeTextPdf(text, destination);
    return;
  }
  if (
    ["spreadsheet", "data"].includes(sourceFamily) &&
    isTabularInput(source) &&
    outputExtension === "pdf"
  ) {
    await writeTextPdf(await tabularTextForPdf(source), destination);
    return;
  }
  if (
    ["spreadsheet", "data"].includes(sourceFamily) &&
    isTabularInput(source) &&
    ["xlsx", "xls", "ods", "csv", "tsv", "json", "html", "md", "txt"].includes(outputExtension)
  ) {
    await mkdir(directory, { recursive: true });
    await convertTabularFile(source, destination);
    return;
  }
  if (sourceFamily === "image" && IMAGE_OUTPUTS.has(outputExtension)) {
    await runImageMagickCommand([
      source,
      "--output",
      directory,
      "--format",
      outputExtension,
      "--overwrite",
      "--metadata",
      "preserve",
    ]);
    const generated = path.join(
      directory,
      `${path.basename(source, path.extname(source))}.${outputExtension}`,
    );
    if (generated !== destination) await rename(generated, destination);
    return;
  }
  if (sourceFamily === "image" && outputExtension === "pdf") {
    await runPdfCommand([
      "create",
      source,
      "--output",
      destination,
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    return;
  }
  if (
    (sourceFamily === "video" || sourceFamily === "audio") &&
    (VIDEO_OUTPUTS.has(outputExtension) || AUDIO_OUTPUTS.has(outputExtension))
  ) {
    if (sourceFamily === "audio" && VIDEO_OUTPUTS.has(outputExtension))
      throw new Error(
        "Audio-to-video requires a visualisation track. Use an explicit `.png` or `.jpg` output path to create a waveform image; audio-to-video needs a separate visual composition workflow.",
      );
    await runMediaCommand([
      source,
      "--output",
      directory,
      "--format",
      outputExtension,
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    const generated = path.join(
      directory,
      `${path.basename(source, path.extname(source))}.${outputExtension}`,
    );
    if (generated !== destination) await rename(generated, destination);
    return;
  }
  if (sourceFamily === "video" && ["jpg", "jpeg", "png"].includes(outputExtension)) {
    await convertVideoToImage(source, destination, outputExtension);
    return;
  }
  if (sourceFamily === "subtitle" && SUBTITLE_OUTPUTS.has(outputExtension)) {
    const ffmpeg = await requireExecutable(["ffmpeg.exe", "ffmpeg"], "FFmpeg", ["-version"]);
    const subtitleCodecs: Record<string, string> = {
      srt: "srt",
      vtt: "webvtt",
      ass: "ass",
      ssa: "ass",
    };
    await mkdir(directory, { recursive: true });
    await runLocal(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        source,
        "-map",
        "0:s:0",
        "-c:s",
        subtitleCodecs[outputExtension],
        destination,
      ],
      5 * 60 * 1000,
      32 * 1024 * 1024,
    );
    return;
  }
  if (sourceFamily === "video" && SUBTITLE_OUTPUTS.has(outputExtension)) {
    const ffmpeg = await requireExecutable(["ffmpeg.exe", "ffmpeg"], "FFmpeg", ["-version"]);
    const subtitleCodecs: Record<string, string> = {
      srt: "srt",
      vtt: "webvtt",
      ass: "ass",
      ssa: "ass",
    };
    await mkdir(directory, { recursive: true });
    await runLocal(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        source,
        "-map",
        "0:s:0",
        "-c:s",
        subtitleCodecs[outputExtension],
        destination,
      ],
      5 * 60 * 1000,
      32 * 1024 * 1024,
    );
    return;
  }
  if (sourceFamily === "audio" && IMAGE_OUTPUTS.has(outputExtension)) {
    if (!["png", "jpg", "jpeg"].includes(outputExtension))
      throw new Error("Audio waveform output supports PNG/JPG only.");
    const ffmpeg = await requireExecutable(["ffmpeg.exe", "ffmpeg"], "FFmpeg", ["-version"]);
    await mkdir(directory, { recursive: true });
    await runLocal(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        source,
        "-filter_complex",
        "showwavespic=s=1800x500:colors=0x263b61",
        "-frames:v",
        "1",
        destination,
      ],
      30 * 60 * 1000,
      32 * 1024 * 1024,
    );
    return;
  }
  if (sourceFamily === "pdf" && outputExtension === "pdf") {
    await convertPdfToPdf(source, destination);
    return;
  }
  if (sourceFamily === "pdf" && IMAGE_OUTPUTS.has(outputExtension)) {
    await convertPdfToImage(source, destination, outputExtension);
    return;
  }
  if (sourceFamily === "archive" && ARCHIVE_OUTPUTS.has(outputExtension)) {
    await runArchiveCommand([
      "repack",
      source,
      "--output",
      destination,
      "--format",
      outputExtension,
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    return;
  }
  if (sourceFamily === "disk-image" && ["zip", "7z", "tar", "tar.gz"].includes(outputExtension)) {
    await runArchiveCommand([
      "repack",
      source,
      "--output",
      destination,
      "--format",
      outputExtension,
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    return;
  }
  if (sourceFamily === "ebook" && EBOOK_OUTPUTS.has(outputExtension)) {
    await runEbookCommand([
      source,
      "--output",
      destination,
      "--format",
      outputExtension,
      ...(overwrite ? ["--overwrite"] : []),
    ]);
    return;
  }
  if (
    ["document", "spreadsheet", "presentation", "pdf"].includes(sourceFamily) &&
    DOCUMENT_OUTPUTS.has(outputExtension)
  ) {
    await runDocumentCommand([
      "convert",
      source,
      "--output",
      directory,
      "--format",
      outputExtension,
      "--overwrite",
    ]);
    const generated = path.join(
      directory,
      `${path.basename(source, path.extname(source))}.${outputExtension}`,
    );
    if (generated !== destination) await rename(generated, destination);
    return;
  }
  if (sourceFamily === "unknown") {
    throw new Error(
      `The source extension .${inputExtension || "(none)"} is not registered. Use TXT to create a diagnostic inspection report.`,
    );
  }
  if (targetFamily === "unknown") {
    throw new Error(
      `The target extension .${outputExtension} is not registered. Choose a supported output format.`,
    );
  }
  if (!isRouteCompatible(sourceFamily, targetFamily)) {
    throw new Error(
      `No meaningful conversion route is registered for ${sourceFamily} → ${targetFamily}. Choose a compatible target or use --format txt for extraction/inspection.`,
    );
  }
  throw new Error(
    `The ${sourceFamily} → ${targetFamily} route requires an adapter not available in this CLI build. Run "npm run cli -- engines" to inspect local engines.`,
  );
}

async function runGenericConversion(
  input: string,
  output: string,
  overwrite: boolean,
): Promise<void> {
  const source = path.resolve(input);
  const destination = path.resolve(output);
  const outputExtension = extension(path.basename(destination).match(/\.([a-z0-9.]+)$/)?.[1] ?? "");
  if (!outputExtension) throw new Error("The output path must include a target extension.");
  if (source === destination) throw new Error("Input and output paths must be different.");
  const sourceInfo = await stat(source);
  if (!sourceInfo.isFile()) throw new Error("The input path is not a regular file.");
  if (!overwrite) await ensureDifferentPaths(source, destination);
  const stagingDirectory = await createOutputStagingDirectory(path.dirname(destination));
  const stagedPath = path.join(stagingDirectory, `converted.${outputExtension}`);
  try {
    await performGenericConversion(source, stagedPath, overwrite);
    await commitStagedOutput(stagedPath, destination, overwrite);
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

export async function runConvertCommand(argv: string[]): Promise<void> {
  const command = new Command("convert");
  command
    .description(
      "Convert a local file to a compatible output format, or choose TXT for extraction/inspection.",
    )
    .argument("<input>", "Source file")
    .requiredOption("-o, --output <file>", "Explicit output file path including extension")
    .option("--overwrite", "Replace an existing output", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      await runGenericConversion(input, String(options.output), options.overwrite === true);
    });
  await command.parseAsync(argv, { from: "user" });
}

export interface CliImageConversionResult {
  status: "converted" | "skipped" | "failed";
  outputPath: string;
  sourceBytes?: number;
  outputBytes?: number;
  message?: string;
}

export function getCliInputExtensions(): Set<string> {
  return new Set(INPUT_EXTENSIONS);
}

export async function convertFile(
  inputPath: string,
  outputDirectory: string,
  options: ConversionOptions,
  overwrite = false,
  relativeDirectory = "",
): Promise<CliImageConversionResult> {
  const sourcePath = path.resolve(inputPath);
  const destinationDirectory = path.resolve(outputDirectory, relativeDirectory);
  const outputPath = path.join(
    destinationDirectory,
    `${path.basename(sourcePath, path.extname(sourcePath))}.${options.format}`,
  );

  try {
    const sourceInfo = await stat(sourcePath);
    if (!sourceInfo.isFile()) {
      return { status: "failed", outputPath, message: "Input path is not a file." };
    }
    if (path.resolve(sourcePath) === path.resolve(outputPath)) {
      return {
        status: "failed",
        outputPath,
        message: "Input and output resolve to the same file.",
      };
    }
    try {
      await access(outputPath);
      if (!overwrite) {
        return {
          status: "skipped",
          outputPath,
          sourceBytes: sourceInfo.size,
          message: "Output already exists.",
        };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    if (sourceInfo.size > 512 * 1024 * 1024)
      throw new Error("Image inputs are limited to 512 MB per file in the CLI.");
    const magick = await requireExecutable(["magick.exe", "magick"], "ImageMagick", ["-version"]);
    await mkdir(destinationDirectory, { recursive: true });
    const stagingDirectory = await createOutputStagingDirectory(destinationDirectory);
    const stagedPath = path.join(stagingDirectory, path.basename(outputPath));
    const args = [
      "-limit",
      "memory",
      "512MiB",
      "-limit",
      "map",
      "1GiB",
      "-limit",
      "disk",
      "2GiB",
      "-limit",
      "thread",
      "2",
      "-limit",
      "area",
      "100MP",
      `${sourcePath}[0]`,
      "-auto-orient",
    ];
    if (options.width || options.height) {
      const width = options.width ? String(options.width) : "16384";
      const height = options.height ? String(options.height) : "16384";
      args.push("-resize", `${width}x${height}>`);
    }
    if (options.compression) args.push("-quality", String(options.quality));
    if (options.metadata === "strip") args.push("-strip");
    args.push(stagedPath);
    try {
      await runLocal(magick, args, 30 * 60 * 1000, 32 * 1024 * 1024);
      const outputInfo = await stat(stagedPath);
      if (outputInfo.size > 512 * 1024 * 1024)
        throw new Error("Image outputs are limited to 512 MB per file in the CLI.");
      const outputBytes = await commitStagedOutput(stagedPath, outputPath, overwrite);
      return {
        status: "converted",
        outputPath,
        sourceBytes: sourceInfo.size,
        outputBytes,
      };
    } finally {
      await rm(stagingDirectory, { recursive: true, force: true });
    }
  } catch (error) {
    return {
      status: "failed",
      outputPath,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
