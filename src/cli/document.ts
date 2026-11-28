import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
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
    "Convert office documents, spreadsheets and presentations using LibreOffice.",
  );
  command
    .command("convert")
    .description("Convert a document to a supported office/document format")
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
      for (let index = 0; index < inputs.length; index += 1) {
        const source = path.resolve(inputs[index]);
        const sourceExt = path.extname(source);
        const output = path.join(outputDir, `${path.basename(source, sourceExt)}.${format}`);
        const profile = await mkdtemp(path.join(os.tmpdir(), "anytoany-lo-profile-"));
        try {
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
            await rm(output, { force: true });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
          const profileUrl = pathToFileURL(profile).href;
          await runLocal(
            soffice,
            [
              "--headless",
              "--nologo",
              "--nodefault",
              "--nolockcheck",
              `-env:UserInstallation=${profileUrl}`,
              "--convert-to",
              format,
              "--outdir",
              outputDir,
              source,
            ],
            10 * 60 * 1000,
            32 * 1024 * 1024,
          );
          await access(output);
          converted += 1;
          console.log(
            `[${index + 1}/${inputs.length}] OK ${path.basename(source)} → ${path.basename(output)}`,
          );
        } catch (error) {
          failed += 1;
          console.error(
            `[${index + 1}/${inputs.length}] FAILED ${path.basename(source)} — ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          await rm(profile, { recursive: true, force: true });
        }
      }
      console.log(`\nFinished: ${converted} converted, ${skipped} skipped, ${failed} failed.`);
      console.log(`Output: ${outputDir}`);
      if (failed) process.exitCode = 1;
    });
  await command.parseAsync(argv, { from: "user" });
}
