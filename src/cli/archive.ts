import { access, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { requireExecutable, runLocal } from "./process.js";

const CREATE_FORMATS: Record<string, { type: string; extension: string; wrappedTar?: string }> = {
  zip: { type: "zip", extension: ".zip" },
  "7z": { type: "7z", extension: ".7z" },
  tar: { type: "tar", extension: ".tar" },
  "tar.gz": { type: "tar.gz", extension: ".tar.gz", wrappedTar: "gzip" },
  tgz: { type: "tar.gz", extension: ".tar.gz", wrappedTar: "gzip" },
  "tar.bz2": { type: "tar.bz2", extension: ".tar.bz2", wrappedTar: "bzip2" },
  tbz2: { type: "tar.bz2", extension: ".tar.bz2", wrappedTar: "bzip2" },
  "tar.xz": { type: "tar.xz", extension: ".tar.xz", wrappedTar: "xz" },
  txz: { type: "tar.xz", extension: ".tar.xz", wrappedTar: "xz" },
};

interface ArchiveLimits {
  entries: number;
  bytes: number;
}

function parseArchiveListing(text: string): ArchiveLimits {
  const separator = text.indexOf("----------");
  const listing = separator >= 0 ? text.slice(separator + "----------".length) : text;
  const blocks = listing.split(/\r?\n(?=Path = )/g).filter((block) => /^Path = /m.test(block));
  const entries = blocks.length;
  let totalBytes = 0;
  for (const block of blocks) {
    const entryPath = block.match(/^Path = (.*)$/m)?.[1]?.trim();
    if (!entryPath) continue;
    if (
      path.isAbsolute(entryPath) ||
      /^[a-z]:/i.test(entryPath) ||
      entryPath.startsWith("\\") ||
      entryPath.startsWith("/")
    ) {
      throw new Error(
        `Archive contains an absolute path (${entryPath}). Extraction was blocked for safety.`,
      );
    }
    const segments = entryPath.replace(/\\/g, "/").split("/");
    if (segments.includes(".."))
      throw new Error(
        `Archive contains a parent-directory path (${entryPath}). Extraction was blocked for safety.`,
      );
    if (/^(Symbolic Link|Hard Link) = /m.test(block))
      throw new Error(
        `Archive contains a link entry (${entryPath}). Link extraction is blocked for safety.`,
      );
    const size = Number(block.match(/^Size = (\d+)$/m)?.[1] ?? 0);
    if (Number.isFinite(size)) totalBytes += size;
  }
  return { entries, bytes: totalBytes };
}

async function verifyArchive(
  archiver: string,
  input: string,
  maxEntries: number,
  maxGb: number,
): Promise<void> {
  const listing = await runLocal(archiver, ["l", "-slt", input], 120_000, 64 * 1024 * 1024);
  const limits = parseArchiveListing(listing.stdout);
  if (limits.entries > maxEntries)
    throw new Error(
      `Archive contains ${limits.entries.toLocaleString()} entries; safety limit is ${maxEntries.toLocaleString()}.`,
    );
  const maxBytes = maxGb * 1024 * 1024 * 1024;
  if (limits.bytes > maxBytes)
    throw new Error(
      `Archive expands to ${(limits.bytes / 1024 / 1024 / 1024).toFixed(2)} GB; configured safety limit is ${maxGb} GB.`,
    );
}

async function ensureOutputAvailable(output: string, overwrite: boolean): Promise<void> {
  try {
    await access(output);
    if (!overwrite)
      throw new Error(`Output already exists: ${output}. Use --overwrite to replace it.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function createIso(
  inputs: string[],
  output: string,
  overwrite: boolean,
  cwd?: string,
): Promise<void> {
  const xorriso = await requireExecutable(["xorriso.exe", "xorriso"], "xorriso", ["-version"]);
  await mkdir(path.dirname(output), { recursive: true });
  await ensureOutputAvailable(output, overwrite);
  if (overwrite) await rm(output, { force: true });
  await runLocal(
    xorriso,
    ["-as", "mkisofs", "-o", output, "-J", "-R", ...inputs],
    60 * 60 * 1000,
    32 * 1024 * 1024,
    cwd,
  );
}

async function createArchive(
  archiver: string,
  inputs: string[],
  output: string,
  format: string,
  overwrite: boolean,
  cwd?: string,
): Promise<void> {
  const spec = CREATE_FORMATS[format];
  if (!spec)
    throw new Error(
      `Cannot create ${format}. Writable archive formats: ${Object.keys(CREATE_FORMATS).join(", ")}. RAR and ISO output are not created by 7-Zip.`,
    );
  await mkdir(path.dirname(output), { recursive: true });
  await ensureOutputAvailable(output, overwrite);
  if (overwrite) await rm(output, { force: true });

  if (spec.wrappedTar) {
    const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "anytoany-tar-"));
    const temporaryTar = path.join(temporaryDirectory, "archive.tar");
    try {
      await runLocal(
        archiver,
        ["a", "-ttar", temporaryTar, ...inputs],
        60 * 60 * 1000,
        32 * 1024 * 1024,
        cwd,
      );
      const compressedType =
        spec.wrappedTar === "gzip" ? "-tgzip" : spec.wrappedTar === "bzip2" ? "-tbzip2" : "-txz";
      await runLocal(
        archiver,
        ["a", compressedType, output, temporaryTar],
        60 * 60 * 1000,
        32 * 1024 * 1024,
        cwd,
      );
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  } else {
    await runLocal(
      archiver,
      ["a", `-t${spec.type}`, output, ...inputs],
      60 * 60 * 1000,
      32 * 1024 * 1024,
      cwd,
    );
  }
}

export async function runArchiveCommand(argv: string[]): Promise<void> {
  const command = new Command("archive");
  command.description("List, safely extract, create and repack supported archives locally.");

  command
    .command("extract")
    .description("Extract an archive or supported ISO/disc image")
    .argument("<input>", "Archive or disk image")
    .requiredOption("-o, --output <directory>", "Explicit extraction directory")
    .option("--max-entries <count>", "Maximum extracted entries", "100000")
    .option("--max-gb <gigabytes>", "Maximum estimated expanded size", "10")
    .option("--overwrite", "Overwrite files already present in the destination", false)
    .action(async (input: string, options: Record<string, string | boolean>) => {
      const source = path.resolve(input);
      const output = path.resolve(String(options.output));
      const maxEntries = Number(options.maxEntries),
        maxGb = Number(options.maxGb);
      if (
        !Number.isSafeInteger(maxEntries) ||
        maxEntries < 1 ||
        !Number.isFinite(maxGb) ||
        maxGb <= 0
      )
        throw new Error("Archive limits must be positive values.");
      const archiver = await requireExecutable(["7z.exe", "7zz.exe", "7z", "7zz"], "7-Zip", ["-h"]);
      await verifyArchive(archiver, source, maxEntries, maxGb);
      await mkdir(output, { recursive: true });
      await runLocal(
        archiver,
        ["x", source, `-o${output}`, options.overwrite === true ? "-aoa" : "-aos"],
        4 * 60 * 60 * 1000,
        64 * 1024 * 1024,
      );
      console.log(`Extracted locally to: ${output}`);
    });

  command
    .command("create")
    .description("Create ZIP, 7z, TAR, compressed TAR or ISO from files/folders")
    .argument("<inputs...>", "Files and/or folders to include")
    .requiredOption("-o, --output <file>", "Explicit output archive path")
    .requiredOption(
      "-f, --format <format>",
      `One of: ${[...Object.keys(CREATE_FORMATS), "iso"].join(", ")}`,
    )
    .option("--overwrite", "Replace an existing output", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const resolvedInputs = inputs.map((input) => path.resolve(input));
      for (const input of resolvedInputs) await stat(input);
      const output = path.resolve(String(options.output));
      for (const input of resolvedInputs) {
        if (input === output)
          throw new Error("The archive output cannot overwrite one of its source inputs.");
        try {
          const inputInfo = await stat(input);
          if (inputInfo.isDirectory()) {
            const relative = path.relative(input, output);
            if (
              relative &&
              !relative.startsWith(`..${path.sep}`) &&
              relative !== ".." &&
              !path.isAbsolute(relative)
            ) {
              throw new Error(
                "Choose an archive output outside the source folder to avoid including the output inside itself.",
              );
            }
          }
        } catch (error) {
          if (error instanceof Error && error.message.startsWith("Choose an archive output"))
            throw error;
          throw error;
        }
      }
      const format = String(options.format).toLowerCase();
      if (format === "iso") {
        await createIso(resolvedInputs, output, options.overwrite === true);
      } else {
        const archiver = await requireExecutable(["7z.exe", "7zz.exe", "7z", "7zz"], "7-Zip", [
          "-h",
        ]);
        await createArchive(archiver, resolvedInputs, output, format, options.overwrite === true);
      }
      console.log(`Created archive/disk image: ${output}`);
    });

  command
    .command("repack")
    .description("Convert an archive into another writable archive format or an ISO disk image")
    .argument("<input>", "Source archive")
    .requiredOption("-o, --output <file>", "Explicit output archive path")
    .requiredOption(
      "-f, --format <format>",
      `One of: ${[...Object.keys(CREATE_FORMATS), "iso"].join(", ")}`,
    )
    .option("--overwrite", "Replace an existing output", false)
    .option("--max-entries <count>", "Maximum extracted entries", "100000")
    .option("--max-gb <gigabytes>", "Maximum estimated expanded size", "10")
    .action(async (input: string, options: Record<string, unknown>) => {
      const archiver = await requireExecutable(["7z.exe", "7zz.exe", "7z", "7zz"], "7-Zip", ["-h"]);
      const source = path.resolve(input),
        output = path.resolve(String(options.output));
      if (source === output) throw new Error("Input and output paths must be different.");
      const targetFormat = String(options.format).toLowerCase();
      if (targetFormat !== "iso" && !CREATE_FORMATS[targetFormat]) {
        throw new Error(
          `Unsupported archive output: ${targetFormat}. Choose ${[...Object.keys(CREATE_FORMATS), "iso"].join(", ")}.`,
        );
      }
      const maxEntries = Number(options.maxEntries),
        maxGb = Number(options.maxGb);
      if (
        !Number.isSafeInteger(maxEntries) ||
        maxEntries < 1 ||
        !Number.isFinite(maxGb) ||
        maxGb <= 0
      )
        throw new Error("Archive limits must be positive values.");
      await verifyArchive(archiver, source, maxEntries, maxGb);
      await ensureOutputAvailable(output, options.overwrite === true);
      const tempRoot = await mkdtemp(path.join(os.tmpdir(), "anytoany-archive-"));
      try {
        const extracted = path.join(tempRoot, "content");
        await mkdir(extracted, { recursive: true });
        await runLocal(
          archiver,
          ["x", source, `-o${extracted}`, "-y"],
          4 * 60 * 60 * 1000,
          64 * 1024 * 1024,
        );
        await mkdir(path.dirname(output), { recursive: true });
        if (targetFormat === "iso") {
          await createIso(["."], output, options.overwrite === true, extracted);
        } else {
          await createArchive(
            archiver,
            ["."],
            output,
            targetFormat,
            options.overwrite === true,
            extracted,
          );
        }
      } finally {
        await rm(tempRoot, { recursive: true, force: true });
      }
      console.log(`Repacked archive: ${output}`);
    });

  await command.parseAsync(argv, { from: "user" });
}
