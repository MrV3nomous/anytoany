import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import {
  type ConversionOptions,
  type MetadataMode,
  OUTPUT_FORMATS,
  type OutputFormat,
} from "../core/types.js";
import { runArchiveCommand } from "./archive.js";
import { runCatalogCommand } from "./catalog.js";
import { convertFile, getCliInputExtensions, runConvertCommand } from "./convert.js";
import { runDocumentCommand } from "./document.js";
import { runEbookCommand } from "./ebook.js";
import { printEngineReport } from "./engines.js";
import { runImageMagickCommand } from "./image.js";
import { runMediaCommand } from "./media.js";
import { runPdfCommand } from "./pdf.js";
import { runTextCommand } from "./text.js";

const [firstCommand, ...subcommandArgs] = process.argv.slice(2);
const universalCommands: Record<string, (args: string[]) => Promise<void>> = {
  catalog: runCatalogCommand,
  image: runImageMagickCommand,
  media: runMediaCommand,
  archive: runArchiveCommand,
  document: runDocumentCommand,
  pdf: runPdfCommand,
  ebook: runEbookCommand,
  text: runTextCommand,
  convert: runConvertCommand,
};

if (firstCommand === "engines") {
  await printEngineReport();
} else if (firstCommand && universalCommands[firstCommand]) {
  try {
    await universalCommands[firstCommand](subcommandArgs);
  } catch (error) {
    console.error(`\nAnyToAny: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
} else {
  const program = new Command();

  function positiveInteger(value: string): number {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
      throw new InvalidArgumentError("Expected a whole number between 1 and 100,000.");
    }
    return parsed;
  }

  function qualityValue(value: string): number {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new InvalidArgumentError("Expected a whole number between 1 and 100.");
    }
    return parsed;
  }

  async function commonInputRoot(inputPaths: string[]): Promise<string> {
    const roots: string[] = [];
    for (const inputPath of inputPaths) {
      try {
        const resolved = path.resolve(inputPath);
        const info = await stat(resolved);
        roots.push(info.isDirectory() ? resolved : path.dirname(resolved));
      } catch {}
    }
    if (!roots.length) return process.cwd();

    let common = roots[0];
    for (const candidate of roots.slice(1)) {
      while (
        path.relative(common, candidate) === ".." ||
        path.relative(common, candidate).startsWith(`..${path.sep}`) ||
        path.isAbsolute(path.relative(common, candidate))
      ) {
        const parent = path.dirname(common);
        if (parent === common) break;
        common = parent;
      }
    }
    return common;
  }

  async function collectImageFiles(
    inputPaths: string[],
    recursive: boolean,
    excludedDirectory: string,
  ): Promise<string[]> {
    const supportedExtensions = getCliInputExtensions();
    const collected = new Set<string>();
    const excluded = path.resolve(excludedDirectory);

    async function visit(filePath: string): Promise<void> {
      const resolvedPath = path.resolve(filePath);
      const relativeToExcluded = path.relative(excluded, resolvedPath);
      const isInsideExcluded =
        relativeToExcluded === "" ||
        (relativeToExcluded !== ".." &&
          !relativeToExcluded.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(relativeToExcluded));
      if (resolvedPath === excluded || isInsideExcluded) return;
      const info = await stat(filePath);
      if (info.isFile()) {
        if (supportedExtensions.has(path.extname(filePath).toLowerCase()))
          collected.add(path.resolve(filePath));
        return;
      }
      if (!info.isDirectory()) return;

      const entries = await readdir(filePath, { withFileTypes: true });
      for (const entry of entries) {
        const childPath = path.join(filePath, entry.name);
        if (entry.isFile()) {
          if (supportedExtensions.has(path.extname(entry.name).toLowerCase()))
            collected.add(path.resolve(childPath));
        } else if (entry.isDirectory() && recursive) {
          await visit(childPath);
        }
      }
    }

    for (const inputPath of inputPaths) {
      try {
        await visit(path.resolve(inputPath));
      } catch (error) {
        console.error(
          `[INPUT ERROR] ${inputPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return [...collected].sort((a, b) => a.localeCompare(b));
  }

  program
    .name("anytoany")
    .description(
      "Local-first file conversion toolkit. The root command handles common images; use convert, text, image, media, archive, document, pdf, ebook, catalog or engines for other file families.",
    )
    .argument("<inputs...>", "One or more image files or folders")
    .requiredOption(
      "-o, --output <directory>",
      "Destination directory; required so output is never saved implicitly",
    )
    .requiredOption("-f, --format <format>", `Output format: ${OUTPUT_FORMATS.join(", ")}`)
    .option("-r, --recursive", "Include images in nested folders", false)
    .option("--width <pixels>", "Resize to fit within this width", positiveInteger)
    .option("--height <pixels>", "Resize to fit within this height", positiveInteger)
    .option("-q, --quality <1-100>", "Quality for lossy formats", qualityValue, 85)
    .option("--metadata <mode>", "preserve or strip metadata", "strip")
    .option("--no-compression", "Disable encoder compression where supported")
    .option("--overwrite", "Replace existing output files", false)
    .addHelpText(
      "after",
      `\nExamples:\n  anytoany ./photos --output ./converted --format webp\n  anytoany media ./video.mov --output ./out --format mp4\n  anytoany archive repack ./backup.rar --output ./backup.7z --format 7z\n  anytoany document convert ./report.docx --output ./out --format pdf\n  anytoany engines\n  anytoany catalog --routes\n  anytoany ./photos --recursive --output ./converted --format jpg --width 1600 --quality 88\n  anytoany ./photo.heic --output ./converted --format png\n`,
    )
    .action(async (inputs: string[], rawOptions: Record<string, unknown>) => {
      const format = String(rawOptions.format).toLowerCase() as OutputFormat;
      if (!OUTPUT_FORMATS.includes(format)) {
        console.error(`Unsupported output format. Choose one of: ${OUTPUT_FORMATS.join(", ")}`);
        process.exitCode = 2;
        return;
      }

      const metadata = String(rawOptions.metadata).toLowerCase() as MetadataMode;
      if (metadata !== "preserve" && metadata !== "strip") {
        console.error("--metadata must be either preserve or strip.");
        process.exitCode = 2;
        return;
      }

      const options: ConversionOptions = {
        format,
        quality: Number(rawOptions.quality),
        width: rawOptions.width as number | undefined,
        height: rawOptions.height as number | undefined,
        compression: rawOptions.compression !== false,
        metadata,
      };

      const outputDirectory = path.resolve(String(rawOptions.output));
      const files = await collectImageFiles(inputs, rawOptions.recursive === true, outputDirectory);
      if (!files.length) {
        console.log("No supported image files were found.");
        return;
      }

      console.log(`\nAnyToAny — ${files.length} file(s) queued`);
      console.log("Halder Digital Studio · Created by Soumik Halder");
      console.log(`Output: ${outputDirectory}`);
      console.log(
        `Format: ${format.toUpperCase()} | Quality: ${options.quality} | Metadata: ${metadata}`,
      );
      console.log(
        "Images are processed locally. Existing files are skipped unless --overwrite is used.\n",
      );

      const root = await commonInputRoot(inputs);
      let converted = 0;
      let skipped = 0;
      let failed = 0;

      for (let index = 0; index < files.length; index += 1) {
        const source = files[index];
        const relativeDirectory = path.relative(root, path.dirname(source));
        const safeRelativeDirectory =
          relativeDirectory === ".." ||
          relativeDirectory.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relativeDirectory)
            ? ""
            : relativeDirectory;
        const result = await convertFile(
          source,
          outputDirectory,
          options,
          rawOptions.overwrite === true,
          safeRelativeDirectory,
        );
        const prefix = `[${index + 1}/${files.length}]`;
        if (result.status === "converted") {
          converted += 1;
          const saving =
            result.sourceBytes && result.outputBytes
              ? ` (${Math.round((1 - result.outputBytes / result.sourceBytes) * 100)}% size change)`
              : "";
          console.log(
            `${prefix} OK      ${path.basename(source)} → ${path.basename(result.outputPath)}${saving}`,
          );
        } else if (result.status === "skipped") {
          skipped += 1;
          console.log(
            `${prefix} SKIPPED ${path.basename(source)} — ${result.message ?? "Skipped"}`,
          );
        } else {
          failed += 1;
          console.error(
            `${prefix} FAILED  ${path.basename(source)} — ${result.message ?? "Unknown error"}`,
          );
        }
      }

      console.log(`\nFinished: ${converted} converted, ${skipped} skipped, ${failed} failed.`);
      console.log(`Output directory: ${outputDirectory}`);
      if (failed > 0) process.exitCode = 1;
    });

  await program.parseAsync(process.argv);
}
