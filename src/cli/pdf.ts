import { access, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import heicConvert from "heic-convert";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { commitStagedOutput, createOutputStagingDirectory } from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const MAX_PDF_SOURCE_BYTES = 250 * 1024 * 1024;
const MAX_PDF_IMAGE_COUNT = 250;
const MAX_PDF_PAGE_COUNT = 1_000;
const MAX_PDF_OUTPUT_BYTES = 512 * 1024 * 1024;

function dpiValue(value: string): number {
  const dpi = Number(value);
  if (!Number.isInteger(dpi) || dpi < 72 || dpi > 600)
    throw new InvalidArgumentError("DPI must be between 72 and 600.");
  return dpi;
}

function marginValue(value: string): number {
  const margin = Number(value);
  if (!Number.isFinite(margin) || margin < 0 || margin > 144)
    throw new InvalidArgumentError("Margin must be between 0 and 144 points.");
  return margin;
}

function pageLimitValue(value: string): number {
  const pages = Number(value);
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > 10_000)
    throw new InvalidArgumentError("Maximum pages must be an integer between 1 and 10,000.");
  return pages;
}

async function assertOutputAvailable(output: string, overwrite: boolean): Promise<void> {
  try {
    await access(output);
    if (!overwrite) throw new Error(`Output exists: ${output}. Use --overwrite to replace it.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function withStagedFile(
  output: string,
  overwrite: boolean,
  producer: (stagedPath: string) => Promise<void>,
): Promise<number> {
  const destination = path.resolve(output);
  await mkdir(path.dirname(destination), { recursive: true });
  await assertOutputAvailable(destination, overwrite);
  const stagingDirectory = await createOutputStagingDirectory(path.dirname(destination));
  const stagedPath = path.join(stagingDirectory, path.basename(destination));
  try {
    await producer(stagedPath);
    return await commitStagedOutput(stagedPath, destination, overwrite);
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

async function getPdfPageCount(input: string): Promise<number> {
  const info = await stat(input);
  if (!info.isFile() || info.size > MAX_PDF_SOURCE_BYTES)
    throw new Error("PDF operations are limited to regular source files no larger than 250 MB.");
  const pdfinfo = await requireExecutable(["pdfinfo.exe", "pdfinfo"], "Poppler pdfinfo", ["-v"]);
  const result = await runLocal(pdfinfo, [path.resolve(input)], 60_000, 4 * 1024 * 1024);
  const pageCount = Number(result.stdout.match(/^Pages:\s+(\d+)/im)?.[1]);
  if (!Number.isSafeInteger(pageCount) || pageCount < 1)
    throw new Error("Poppler could not determine the PDF page count.");
  return pageCount;
}

async function rasterizeImageForPdf(inputPath: string): Promise<Uint8Array> {
  const info = await stat(inputPath);
  if (!info.isFile()) throw new Error(`Not a regular image file: ${inputPath}`);
  if (info.size > MAX_PDF_SOURCE_BYTES)
    throw new Error(`${path.basename(inputPath)} exceeds the 250 MB PDF source limit.`);
  const source = await readFile(inputPath);
  const extension = path.extname(inputPath).toLowerCase();
  let decoded = source;
  if ([".heic", ".heif", ".hif", ".heifs"].includes(extension)) {
    const heifPng = await heicConvert({ buffer: source, format: "PNG" });
    decoded = Buffer.from(heifPng);
  }
  return sharp(decoded, { animated: false, failOn: "warning", limitInputPixels: 50_000_000 })
    .rotate()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function imagesToPdf(
  inputs: string[],
  output: string,
  pageSize: "a4" | "letter",
  margin: number,
): Promise<void> {
  if (!inputs.length) throw new Error("At least one image is required to create a PDF.");
  if (inputs.length > MAX_PDF_IMAGE_COUNT)
    throw new Error(
      `PDF creation is limited to ${MAX_PDF_IMAGE_COUNT.toLocaleString()} image pages.`,
    );
  const pageDimensions = pageSize === "a4" ? ([595.28, 841.89] as const) : ([612, 792] as const);
  const document = await PDFDocument.create();
  document.setTitle(path.basename(output, ".pdf"));
  let totalSourceBytes = 0;
  let totalRasterBytes = 0;
  for (const input of inputs) {
    const info = await stat(input);
    totalSourceBytes += info.size;
    if (totalSourceBytes > MAX_PDF_SOURCE_BYTES)
      throw new Error("PDF creation is limited to 250 MB of combined source images.");
    const imageBytes = await rasterizeImageForPdf(input);
    totalRasterBytes += imageBytes.byteLength;
    if (totalRasterBytes > 512 * 1024 * 1024)
      throw new Error("PDF image processing exceeds the 512 MB combined raster safety limit.");
    const image = await document.embedPng(imageBytes);
    const [pageWidth, pageHeight] = pageDimensions;
    const maxWidth = Math.max(1, pageWidth - margin * 2);
    const maxHeight = Math.max(1, pageHeight - margin * 2);
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    const page = document.addPage([pageWidth, pageHeight]);
    page.drawImage(image, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    });
  }
  const pdfBytes = await document.save({ useObjectStreams: true });
  if (pdfBytes.byteLength > 512 * 1024 * 1024)
    throw new Error("Generated PDF exceeds the 512 MB output safety limit.");
  await writeFile(output, pdfBytes);
}

export async function runPdfCommand(argv: string[]): Promise<void> {
  const command = new Command("pdf");
  command.description("Local PDF utilities. No file is uploaded to an AnyToAny server.");

  command
    .command("create")
    .description("Create a multi-page PDF from image files, one image per page")
    .argument("<images...>", "Input images")
    .requiredOption("-o, --output <file>", "Explicit output PDF path")
    .option("--page-size <size>", "a4 or letter", "a4")
    .option("--margin <points>", "Page margin in points", marginValue, 24)
    .option("--overwrite", "Replace existing output", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const pageSize = String(options.pageSize).toLowerCase();
      if (pageSize !== "a4" && pageSize !== "letter")
        throw new Error("--page-size must be a4 or letter.");
      const output = path.resolve(String(options.output));
      await withStagedFile(output, options.overwrite === true, (stagedPath) =>
        imagesToPdf(
          inputs.map((input) => path.resolve(input)),
          stagedPath,
          pageSize,
          Number(options.margin),
        ),
      );
      console.log(`Created PDF from ${inputs.length} image(s): ${output}`);
    });

  command
    .command("merge")
    .description("Merge multiple PDF files in the supplied order")
    .argument("<inputs...>", "Input PDF files")
    .requiredOption("-o, --output <file>", "Explicit output PDF path")
    .option("--overwrite", "Replace existing output", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const output = path.resolve(String(options.output));
      await withStagedFile(output, options.overwrite === true, async (stagedPath) => {
        const merged = await PDFDocument.create();
        let totalInputBytes = 0;
        let totalPages = 0;
        for (const input of inputs) {
          const inputPath = path.resolve(input);
          const inputInfo = await stat(inputPath);
          if (!inputInfo.isFile()) throw new Error(`Not a regular PDF file: ${inputPath}`);
          totalInputBytes += inputInfo.size;
          if (totalInputBytes > MAX_PDF_SOURCE_BYTES)
            throw new Error("PDF merge is limited to 250 MB of source files per operation.");
          const bytes = await readFile(inputPath);
          const source = await PDFDocument.load(bytes);
          totalPages += source.getPageCount();
          if (totalPages > MAX_PDF_PAGE_COUNT)
            throw new Error(`PDF merge is limited to ${MAX_PDF_PAGE_COUNT} pages per operation.`);
          const copied = await merged.copyPages(source, source.getPageIndices());
          for (const page of copied) merged.addPage(page);
        }
        const mergedBytes = await merged.save({ useObjectStreams: true });
        if (mergedBytes.byteLength > 512 * 1024 * 1024)
          throw new Error("Merged PDF exceeds the 512 MB output safety limit.");
        await writeFile(stagedPath, mergedBytes);
      });
      console.log(`Merged ${inputs.length} PDF(s): ${output}`);
    });

  command
    .command("split")
    .description("Write each PDF page to an individual PDF file")
    .argument("<input>", "Input PDF")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .option("--overwrite", "Replace existing page files", false)
    .option("--max-pages <count>", "Maximum pages to split", pageLimitValue, 1_000)
    .action(async (input: string, options: Record<string, unknown>) => {
      const sourcePath = path.resolve(input);
      const sourceInfo = await stat(sourcePath);
      if (!sourceInfo.isFile() || sourceInfo.size > MAX_PDF_SOURCE_BYTES)
        throw new Error("PDF splitting is limited to regular files no larger than 250 MB.");
      const outputDir = path.resolve(String(options.output));
      const source = await PDFDocument.load(await readFile(sourcePath));
      const pageCount = source.getPageCount();
      if (pageCount > MAX_PDF_PAGE_COUNT)
        throw new Error(`PDF splitting is limited to ${MAX_PDF_PAGE_COUNT} pages.`);
      if (pageCount > Number(options.maxPages))
        throw new Error(
          `The PDF has ${pageCount} pages; the configured split limit is ${options.maxPages}.`,
        );
      await mkdir(outputDir, { recursive: true });
      const overwrite = options.overwrite === true;
      const outputs = Array.from({ length: pageCount }, (_, index) => {
        const pageNumber = String(index + 1).padStart(4, "0");
        return path.join(
          outputDir,
          `${path.basename(sourcePath, path.extname(sourcePath))}-page-${pageNumber}.pdf`,
        );
      });
      for (const output of outputs) await assertOutputAvailable(output, overwrite);
      const stagingDirectory = await createOutputStagingDirectory(outputDir);
      try {
        let stagedBytes = 0;
        for (let index = 0; index < pageCount; index += 1) {
          const part = await PDFDocument.create();
          const [page] = await part.copyPages(source, [index]);
          part.addPage(page);
          const savedPage = await part.save({ useObjectStreams: true });
          stagedBytes += savedPage.byteLength;
          if (stagedBytes > MAX_PDF_OUTPUT_BYTES)
            throw new Error("The combined split PDF output exceeds the 512 MB safety limit.");
          await writeFile(path.join(stagingDirectory, path.basename(outputs[index])), savedPage);
        }
        for (const output of outputs)
          await commitStagedOutput(
            path.join(stagingDirectory, path.basename(output)),
            output,
            overwrite,
          );
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
      console.log(`Split ${pageCount} page(s) into: ${outputDir}`);
    });

  command
    .command("text")
    .description("Extract selectable text from a PDF (scanned pages need OCR, not included yet)")
    .argument("<input>", "Input PDF")
    .requiredOption("-o, --output <file>", "Explicit output TXT path")
    .option("--layout", "Try to preserve text layout", true)
    .option("--overwrite", "Replace an existing output", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const sourceInfo = await stat(path.resolve(input));
      if (!sourceInfo.isFile() || sourceInfo.size > MAX_PDF_SOURCE_BYTES)
        throw new Error("PDF text extraction is limited to regular files no larger than 250 MB.");
      const output = path.resolve(String(options.output));
      const pdftotext = await requireExecutable(
        ["pdftotext.exe", "pdftotext"],
        "Poppler pdftotext",
        ["-v"],
      );
      await withStagedFile(output, options.overwrite === true, async (stagedPath) => {
        const args = ["-enc", "UTF-8"];
        if (options.layout) args.push("-layout");
        args.push(path.resolve(input), stagedPath);
        await runLocal(pdftotext, args, 5 * 60 * 1000, 32 * 1024 * 1024);
      });
      console.log(`Extracted PDF text: ${output}`);
    });

  command
    .command("images")
    .description("Render PDF pages into PNG or JPEG images")
    .argument("<input>", "Input PDF")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .option("-f, --format <format>", "png or jpg", "png")
    .option("--dpi <dpi>", "Rendering resolution", dpiValue, 150)
    .option("--max-pages <count>", "Maximum pages to render", pageLimitValue, 1_000)
    .option("--overwrite", "Replace existing page images", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase();
      if (format !== "png" && format !== "jpg")
        throw new Error("PDF page image format must be png or jpg.");
      const source = path.resolve(input);
      const outputDir = path.resolve(String(options.output));
      const pageCount = await getPdfPageCount(source);
      if (pageCount > MAX_PDF_PAGE_COUNT)
        throw new Error(`PDF page rendering is limited to ${MAX_PDF_PAGE_COUNT} pages.`);
      if (pageCount > Number(options.maxPages))
        throw new Error(
          `The PDF has ${pageCount} pages; the configured render limit is ${options.maxPages}.`,
        );
      const pdftoppm = await requireExecutable(["pdftoppm.exe", "pdftoppm"], "Poppler pdftoppm", [
        "-v",
      ]);
      await mkdir(outputDir, { recursive: true });
      const stagingDirectory = await createOutputStagingDirectory(outputDir);
      try {
        const prefix = path.join(
          stagingDirectory,
          `${path.basename(source, path.extname(source))}-page`,
        );
        const args = [format === "png" ? "-png" : "-jpeg", "-r", String(options.dpi)];
        if (format === "jpg") args.push("-jpegopt", "quality=90");
        args.push(source, prefix);
        await runLocal(pdftoppm, args, 20 * 60 * 1000, 64 * 1024 * 1024);
        const generated = (await readdir(stagingDirectory))
          .filter((name) => new RegExp(`-page-\\d+\\.${format}$`, "i").test(name))
          .sort(
            (a, b) => Number(a.match(/-(\d+)\./)?.[1] ?? 0) - Number(b.match(/-(\d+)\./)?.[1] ?? 0),
          );
        if (generated.length !== pageCount)
          throw new Error(`Poppler rendered ${generated.length} of ${pageCount} PDF pages.`);
        let renderedBytes = 0;
        for (const name of generated) {
          renderedBytes += (await stat(path.join(stagingDirectory, name))).size;
          if (renderedBytes > MAX_PDF_OUTPUT_BYTES)
            throw new Error("The combined rendered images exceed the 512 MB safety limit.");
          await assertOutputAvailable(path.join(outputDir, name), options.overwrite === true);
        }
        for (const name of generated) {
          const output = path.join(outputDir, name);
          await commitStagedOutput(
            path.join(stagingDirectory, name),
            output,
            options.overwrite === true,
          );
        }
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
      console.log(`Rendered PDF pages to: ${outputDir}`);
    });

  await command.parseAsync(argv, { from: "user" });
}
