import { access, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import {
  commitStagedOutput,
  createOutputStagingDirectory,
  reserveBatchOutputPath,
} from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const DOCUMENT_OUTPUTS = new Set([
  "pdf",
  "docx",
  "odt",
  "rtf",
  "txt",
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

export async function runDocumentCommand(argv: string[]): Promise<void> {
  const command = new Command("document");
  command.description(
    "Convert office documents, spreadsheets, presentations and selectable-text PDFs using LibreOffice.",
  );
  command
    .command("convert")
    .description(
      "Convert a document to a supported office/document format; PDF sources can be imported to DOCX or DOC",
    )
    .argument("<inputs...>", "One or more input documents")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .requiredOption("-f, --format <format>", `Target format: ${[...DOCUMENT_OUTPUTS].join(", ")}`)
    .option("--overwrite", "Replace existing outputs", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase().replace(/^\./, "");
      if (!DOCUMENT_OUTPUTS.has(format)) throw new Error(`Unsupported document output: ${format}`);
      const soffice = await requireExecutable(
        ["soffice.com", "soffice.exe", "soffice"],
        "LibreOffice",
        ["--version"],
      );
      const outputDir = path.resolve(String(options.output));
      await mkdir(outputDir, { recursive: true });
      let converted = 0,
        skipped = 0,
        failed = 0;
      const reservedOutputs = new Set<string>();
      for (let index = 0; index < inputs.length; index += 1) {
        const source = path.resolve(inputs[index]);
        const sourceExt = path.extname(source);
        const output = reserveBatchOutputPath(
          outputDir,
          `${path.basename(source, sourceExt)}.${format}`,
          reservedOutputs,
        );
        let profile: string | null = null;
        try {
          const sourceInfo = await stat(source);
          if (!sourceInfo.isFile() || sourceInfo.size > 512 * 1024 * 1024)
            throw new Error("Document inputs are limited to regular files no larger than 512 MB.");
          profile = await mkdtemp(path.join(os.tmpdir(), "anytoany-lo-profile-"));
          if (path.resolve(output) === path.resolve(source))
            throw new Error(
              "Input and output resolve to the same file. Choose another output directory or format.",
            );
          try {
            await access(output);
            if (!options.overwrite) {
              skipped += 1;
              console.log(
                `[${index + 1}/${inputs.length}] SKIPPED ${path.basename(source)} — output exists`,
              );
              continue;
            }
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
          const stagingDirectory = await createOutputStagingDirectory(outputDir);
          const stagedOutput = path.join(stagingDirectory, path.basename(output));
          try {
            const profileUrl = pathToFileURL(profile).href;
            const pdfToWord =
              sourceExt.toLowerCase() === ".pdf" && (format === "docx" || format === "doc");
            const outputFilter = format === "docx" ? "MS Word 2007 XML" : "MS Word 97";
            const conversionArgs = [
              "--headless",
              "--nologo",
              "--nodefault",
              "--nolockcheck",
              `-env:UserInstallation=${profileUrl}`,
            ];
            if (pdfToWord) conversionArgs.push("--infilter=writer_pdf_import");
            conversionArgs.push(
              "--convert-to",
              pdfToWord ? `${format}:${outputFilter}` : format,
              "--outdir",
              stagingDirectory,
              source,
            );
            await runLocal(soffice, conversionArgs, 30 * 60 * 1000, 32 * 1024 * 1024);
            const stagedInfo = await stat(stagedOutput);
            if (!stagedInfo.isFile() || stagedInfo.size > 1024 * 1024 * 1024)
              throw new Error("Document output is limited to regular files no larger than 1 GB.");
            await commitStagedOutput(stagedOutput, output, options.overwrite === true);
            converted += 1;
          } finally {
            await rm(stagingDirectory, { recursive: true, force: true });
          }
          console.log(
            `[${index + 1}/${inputs.length}] OK ${path.basename(source)} → ${path.basename(output)}`,
          );
        } catch (error) {
          failed += 1;
          console.error(
            `[${index + 1}/${inputs.length}] FAILED ${path.basename(source)} — ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          if (profile) await rm(profile, { recursive: true, force: true });
        }
      }
      console.log(`\nFinished: ${converted} converted, ${skipped} skipped, ${failed} failed.`);
      console.log(`Output: ${outputDir}`);
      if (failed) process.exitCode = 1;
    });
  await command.parseAsync(argv, { from: "user" });
}
