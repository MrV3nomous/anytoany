import { access, mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import { commitStagedOutput, createOutputStagingDirectory } from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const EBOOK_OUTPUTS = new Set([
  "epub",
  "pdf",
  "mobi",
  "azw3",
  "txt",
  "rtf",
  "docx",
  "htmlz",
  "lit",
  "fb2",
  "pdb",
  "cbz",
]);

export async function runEbookCommand(argv: string[]): Promise<void> {
  const command = new Command("ebook");
  command.description("Convert supported non-DRM e-book formats with Calibre.");
  command
    .command("convert")
    .argument("<input>", "Input e-book")
    .requiredOption("-o, --output <file>", "Explicit output file")
    .requiredOption("-f, --format <format>", `Output: ${[...EBOOK_OUTPUTS].join(", ")}`)
    .option("--overwrite", "Replace existing output", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase().replace(/^\./, "");
      if (!EBOOK_OUTPUTS.has(format)) throw new Error(`Unsupported e-book target: ${format}`);
      const output = path.resolve(String(options.output));
      const inputPath = path.resolve(input);
      if (inputPath === output)
        throw new Error(
          "Input and output cannot be the same path. Choose a different output filename.",
        );
      const inputInfo = await stat(inputPath);
      if (!inputInfo.isFile() || inputInfo.size > 1024 * 1024 * 1024)
        throw new Error("E-book conversion is limited to regular input files no larger than 1 GB.");
      try {
        await access(output);
        if (!options.overwrite) throw new Error(`Output exists: ${output}. Use --overwrite.`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const calibre = await requireExecutable(
        ["ebook-convert.exe", "ebook-convert"],
        "Calibre ebook-convert",
        ["--version"],
      );
      await mkdir(path.dirname(output), { recursive: true });
      const stagingDirectory = await createOutputStagingDirectory(path.dirname(output));
      const stagedOutput = path.join(stagingDirectory, path.basename(output));
      try {
        await runLocal(calibre, [inputPath, stagedOutput], 30 * 60 * 1000, 32 * 1024 * 1024);
        const outputInfo = await stat(stagedOutput);
        if (!outputInfo.isFile() || outputInfo.size > 1024 * 1024 * 1024)
          throw new Error("E-book output is limited to regular files no larger than 1 GB.");
        await commitStagedOutput(stagedOutput, output, options.overwrite === true);
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
      console.log(`Converted e-book: ${output}`);
      console.log(
        "DRM-protected files are not supported. Verify fonts, images, footnotes and layout after conversion.",
      );
    });
  await command.parseAsync(argv, { from: "user" });
}
