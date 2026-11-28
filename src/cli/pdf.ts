import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import heicConvert from "heic-convert";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { requireExecutable, runLocal } from "./process.js";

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

async function assertOutputAvailable(output: string, overwrite: boolean): Promise<void> {
  try {
    await access(output);
    if (!overwrite) throw new Error(`Output exists: ${output}. Use --overwrite to replace it.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function rasterizeImageForPdf(inputPath: string): Promise<Uint8Array> {
  const source = await readFile(inputPath);
  const extension = path.extname(inputPath).toLowerCase();
  let decoded = source;
  if ([".heic", ".heif", ".hif", ".heifs"].includes(extension)) {
    const heifPng = await heicConvert({ buffer: source, format: "PNG" });
    decoded = Buffer.from(heifPng);
  }
  return sharp(decoded, { animated: false, failOn: "warning", limitInputPixels: 100_000_000 })
    .rotate()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function imagesToPdf(
  inputs: string[],
  output: string,
  pageSize: "a4" | "letter",
  margin: number,
  overwrite: boolean,
): Promise<void> {
  await assertOutputAvailable(output, overwrite);
  const pageDimensions = pageSize === "a4" ? ([595.28, 841.89] as const) : ([612, 792] as const);
  const document = await PDFDocument.create();
  document.setTitle(path.basename(output, ".pdf"));
  for (const input of inputs) {
    const imageBytes = await rasterizeImageForPdf(input);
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
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, await document.save({ useObjectStreams: true }));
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
      await imagesToPdf(
        inputs.map((input) => path.resolve(input)),
        output,
        pageSize,
        Number(options.margin),
        options.overwrite === true,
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
      await assertOutputAvailable(output, options.overwrite === true);
      const merged = await PDFDocument.create();
      let totalInputBytes = 0;
      for (const input of inputs) {
        const bytes = await readFile(path.resolve(input));
        totalInputBytes += bytes.byteLength;
        if (totalInputBytes > 500 * 1024 * 1024)
          throw new Error("PDF merge is limited to 500 MB of source files per operation.");
        const source = await PDFDocument.load(bytes);
        const copied = await merged.copyPages(source, source.getPageIndices());
        for (const page of copied) merged.addPage(page);
      }
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, await merged.save({ useObjectStreams: true }));
      console.log(`Merged ${inputs.length} PDF(s): ${output}`);
    });

  command
    .command("split")
    .description("Write each PDF page to an individual PDF file")
    .argument("<input>", "Input PDF")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .option("--overwrite", "Replace existing page files", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const sourcePath = path.resolve(input);
      const outputDir = path.resolve(String(options.output));
      const source = await PDFDocument.load(await readFile(sourcePath));
      await mkdir(outputDir, { recursive: true });
      const pageCount = source.getPageCount();
      for (let index = 0; index < pageCount; index += 1) {
        const part = await PDFDocument.create();
        const [page] = await part.copyPages(source, [index]);
        part.addPage(page);
        const pageNumber = String(index + 1).padStart(4, "0");
        const output = path.join(
          outputDir,
          `${path.basename(sourcePath, path.extname(sourcePath))}-page-${pageNumber}.pdf`,
        );
        await assertOutputAvailable(output, options.overwrite === true);
        await writeFile(output, await part.save({ useObjectStreams: true }));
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
      const output = path.resolve(String(options.output));
      await assertOutputAvailable(output, options.overwrite === true);
      const pdftotext = await requireExecutable(
        ["pdftotext.exe", "pdftotext"],
        "Poppler pdftotext",
        ["-v"],
      );
      await mkdir(path.dirname(output), { recursive: true });
      const args = ["-enc", "UTF-8"];
      if (options.layout) args.push("-layout");
      args.push(path.resolve(input), output);
      await runLocal(pdftotext, args, 5 * 60 * 1000, 32 * 1024 * 1024);
      console.log(`Extracted PDF text: ${output}`);
    });

  command
    .command("images")
    .description("Render PDF pages into PNG or JPEG images")
    .argument("<input>", "Input PDF")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .option("-f, --format <format>", "png or jpg", "png")
    .option("--dpi <dpi>", "Rendering resolution", dpiValue, 150)
    .action(async (input: string, options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase();
      if (format !== "png" && format !== "jpg")
        throw new Error("PDF page image format must be png or jpg.");
      const pdftoppm = await requireExecutable(["pdftoppm.exe", "pdftoppm"], "Poppler pdftoppm", [
        "-v",
      ]);
      const outputDir = path.resolve(String(options.output));
      await mkdir(outputDir, { recursive: true });
      const prefix = path.join(outputDir, `${path.basename(input, path.extname(input))}-page`);
      const args = [format === "png" ? "-png" : "-jpeg", "-r", String(options.dpi)];
      if (format === "jpg") args.push("-jpegopt", "quality=90");
      args.push(path.resolve(input), prefix);
      await runLocal(pdftoppm, args, 20 * 60 * 1000, 64 * 1024 * 1024);
      console.log(`Rendered PDF pages to: ${outputDir}`);
    });

  await command.parseAsync(argv, { from: "user" });
}
