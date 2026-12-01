import { access, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { UNIVERSAL_FORMAT_CATALOG } from "../core/universal-catalog.js";
import {
  commitStagedOutput,
  createOutputStagingDirectory,
  reserveBatchOutputPath,
} from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const IMAGE_EXTENSIONS = new Set(
  UNIVERSAL_FORMAT_CATALOG.filter((format) => format.family === "image").flatMap(
    (format) => format.extensions,
  ),
);

const EXTENSION_CODERS: Record<string, string[]> = {
  ".jpg": ["JPEG"],
  ".jpeg": ["JPEG"],
  ".jpe": ["JPEG"],
  ".jfif": ["JPEG"],
  ".jif": ["JPEG"],
  ".png": ["PNG"],
  ".apng": ["APNG", "PNG"],
  ".webp": ["WEBP"],
  ".avif": ["AVIF"],
  ".gif": ["GIF"],
  ".tif": ["TIFF"],
  ".tiff": ["TIFF"],
  ".bmp": ["BMP"],
  ".dib": ["BMP"],
  ".svg": ["SVG"],
  ".heic": ["HEIC", "HEIF"],
  ".heif": ["HEIF", "HEIC"],
  ".hif": ["HEIF", "HEIC"],
  ".jxl": ["JXL"],
  ".jp2": ["JP2", "J2K"],
  ".j2k": ["J2K", "JP2"],
  ".j2c": ["J2K", "JP2"],
  ".jpc": ["JPC", "JP2"],
  ".jpf": ["JPF", "JP2"],
  ".jpx": ["JPX", "JP2"],
  ".jpm": ["JPM", "JP2"],
  ".mj2": ["MJ2", "JP2"],
  ".pbm": ["PBM", "PNM"],
  ".pgm": ["PGM", "PNM"],
  ".ppm": ["PPM", "PNM"],
  ".pnm": ["PNM"],
  ".pfm": ["PFM", "PNM"],
  ".pam": ["PAM", "PNM"],
  ".hdr": ["HDR", "RGB"],
  ".pic": ["PIC", "HDR"],
  ".exr": ["EXR"],
  ".tga": ["TGA"],
  ".pcx": ["PCX"],
  ".dds": ["DDS"],
  ".qoi": ["QOI"],
  ".ico": ["ICO"],
  ".icns": ["ICNS"],
  ".psd": ["PSD"],
  ".psb": ["PSD"],
  ".xcf": ["XCF"],
  ".ras": ["SUN", "RAS"],
  ".xbm": ["XBM"],
  ".xpm": ["XPM"],
  ".jng": ["JNG"],
  ".mng": ["MNG"],
  ".wbmp": ["WBMP"],
  ".pict": ["PICT"],
  ".pct": ["PICT"],
  ".sgi": ["SGI"],
  ".art": ["ART"],
  ".avs": ["AVS"],
  ".brf": ["BRF"],
  ".cals": ["CALS"],
  ".cin": ["CIN"],
  ".cur": ["CUR"],
  ".cut": ["CUT"],
  ".dpx": ["DPX"],
  ".fax": ["FAX"],
  ".gray": ["GRAY"],
  ".graya": ["GRAYA"],
  ".jbig": ["JBIG"],
  ".mac": ["MAC"],
  ".map": ["MAP"],
  ".mat": ["MAT"],
  ".miff": ["MIFF"],
  ".mono": ["MONO"],
  ".otb": ["OTB"],
  ".palm": ["PALM"],
  ".pes": ["PES"],
  ".pgx": ["PGX"],
  ".pix": ["PIX"],
  ".ptif": ["PTIF"],
  ".sixel": ["SIXEL"],
  ".sun": ["SUN"],
  ".tim": ["TIM"],
  ".viff": ["VIFF"],
  ".wmf": ["WMF"],
  ".wmz": ["WMZ"],
  ".wpg": ["WPG"],
  ".xwd": ["XWD"],
  ".yuv": ["YUV"],
  ".rgb": ["RGB", "SGI"],
  ".rgba": ["RGBA", "SGI"],
  ".ff": ["FF", "FARBFELD"],
  ".fit": ["FITS"],
  ".fits": ["FITS"],
  ".fts": ["FITS"],
  ".dcm": ["DCM", "DICOM"],
  ".dicom": ["DCM", "DICOM"],
  ".svs": ["TIFF"],
  ".mrxs": ["MRXS"],
  ".ndpi": ["NDPI"],
  ".scn": ["SCN"],
  ".dng": ["DNG", "RAW"],
  ".cr2": ["CR2", "RAW"],
  ".cr3": ["CR3", "RAW"],
  ".nef": ["NEF", "RAW"],
  ".arw": ["ARW", "RAW"],
  ".orf": ["ORF", "RAW"],
  ".raf": ["RAF", "RAW"],
  ".rw2": ["RW2", "RAW"],
};

interface MagickFormatCapabilities {
  read: Set<string>;
  write: Set<string>;
}

async function getMagickCapabilities(magick: string): Promise<MagickFormatCapabilities> {
  const result = await runLocal(magick, ["identify", "-list", "format"], 30_000, 16 * 1024 * 1024);
  const read = new Set<string>();
  const write = new Set<string>();
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9][A-Z0-9+_-]*)\*?\s+([r-])([w-])[+-]?\s+/i);
    if (!match) continue;
    const coder = match[1].toUpperCase();
    if (match[2].toLowerCase() === "r") read.add(coder);
    if (match[3].toLowerCase() === "w") write.add(coder);
  }
  return { read, write };
}

function supportedInputExtension(
  extension: string,
  capabilities: MagickFormatCapabilities,
): boolean {
  const coders = EXTENSION_CODERS[extension] ?? [extension.slice(1).toUpperCase()];
  return coders.some((coder) => capabilities.read.has(coder));
}

function supportedOutputExtension(
  extension: string,
  capabilities: MagickFormatCapabilities,
): boolean {
  const coders = EXTENSION_CODERS[extension] ?? [extension.slice(1).toUpperCase()];
  return coders.some((coder) => capabilities.write.has(coder));
}

function dimensionValue(value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 16_384)
    throw new InvalidArgumentError("Dimension must be a whole number from 1 to 16,384.");
  return number;
}

async function collectImages(
  inputs: string[],
  recursive: boolean,
  capabilities: MagickFormatCapabilities,
  outputDirectory: string,
): Promise<string[]> {
  const found = new Set<string>();
  const excludedDirectory = path.resolve(outputDirectory);
  const isInsideOutput = (target: string): boolean => {
    const relative = path.relative(excludedDirectory, path.resolve(target));
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  async function visit(input: string): Promise<void> {
    const info = await stat(input);
    if (info.isFile()) {
      const extension = path.extname(input).toLowerCase();
      if (IMAGE_EXTENSIONS.has(extension) && supportedInputExtension(extension, capabilities))
        found.add(path.resolve(input));
      return;
    }
    if (!info.isDirectory() || isInsideOutput(input)) return;
    const entries = await readdir(input, { withFileTypes: true });
    for (const entry of entries) {
      const candidate = path.join(input, entry.name);
      if (isInsideOutput(candidate)) continue;
      if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if (IMAGE_EXTENSIONS.has(extension) && supportedInputExtension(extension, capabilities))
          found.add(path.resolve(candidate));
      } else if (entry.isDirectory() && recursive) await visit(candidate);
    }
  }
  for (const input of inputs) {
    try {
      await visit(path.resolve(input));
    } catch (error) {
      console.error(`[INPUT] ${input}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

export async function runImageMagickCommand(argv: string[]): Promise<void> {
  if (argv[0] === "formats") {
    const magick = await requireExecutable(["magick.exe", "magick"], "ImageMagick", ["-version"]);
    const capabilities = await getMagickCapabilities(magick);
    console.log("\nAnyToAny — ImageMagick codec capabilities\n");
    for (const format of UNIVERSAL_FORMAT_CATALOG.filter((entry) => entry.family === "image")) {
      for (const extension of format.extensions) {
        const readable = supportedInputExtension(extension, capabilities);
        const writable = supportedOutputExtension(extension, capabilities);
        if (!readable && !writable) continue;
        const capabilitiesLabel = [readable ? "READ" : "", writable ? "WRITE" : ""]
          .filter(Boolean)
          .join(" + ");
        console.log(`${capabilitiesLabel.padEnd(12)} ${extension.padEnd(12)} ${format.label}`);
      }
    }
    console.log("\nThe installed ImageMagick build determines the actual available formats.");
    return;
  }

  const command = new Command("image");
  command.description(
    "Use the local ImageMagick codec registry for broad image-to-image conversion.",
  );
  command
    .argument("<inputs...>", "Image files and/or folders")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .requiredOption(
      "-f, --format <extension>",
      "Any output image extension supported for writing by the installed ImageMagick build",
    )
    .option("-r, --recursive", "Scan nested folders", false)
    .option("--width <pixels>", "Maximum output width", dimensionValue)
    .option("--height <pixels>", "Maximum output height", dimensionValue)
    .option(
      "-q, --quality <1-100>",
      "Output quality where supported",
      (value) => {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100)
          throw new InvalidArgumentError("Quality must be an integer between 1 and 100.");
        return parsed;
      },
      88,
    )
    .option("--metadata <mode>", "preserve or strip", "strip")
    .option("--overwrite", "Replace existing outputs", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const extension = `.${String(options.format).toLowerCase().replace(/^\./, "")}`;
      if (!IMAGE_EXTENSIONS.has(extension))
        throw new Error(
          `The catalogue does not classify ${extension} as an image output. Use an image-only target format.`,
        );
      if (options.metadata !== "preserve" && options.metadata !== "strip")
        throw new Error("--metadata must be preserve or strip.");
      const magick = await requireExecutable(["magick.exe", "magick"], "ImageMagick", ["-version"]);
      const capabilities = await getMagickCapabilities(magick);
      if (!supportedOutputExtension(extension, capabilities))
        throw new Error(
          `The installed ImageMagick build cannot write ${extension}. Run "magick -list format" to inspect its actual codecs.`,
        );
      const outputDir = path.resolve(String(options.output));
      const files = await collectImages(
        inputs,
        options.recursive === true,
        capabilities,
        outputDir,
      );
      if (!files.length) {
        console.log("No input images supported by the installed ImageMagick build were found.");
        return;
      }
      await mkdir(outputDir, { recursive: true });
      let converted = 0,
        skipped = 0,
        failed = 0;
      console.log(`\nAnyToAny — ImageMagick image conversion · ${files.length} file(s)`);
      console.log(`Output: ${extension} · Metadata: ${options.metadata}`);
      console.log("Halder Digital Studio · Created by Soumik Halder\n");
      const reservedOutputs = new Set<string>();
      for (let index = 0; index < files.length; index += 1) {
        const input = files[index];
        const output = reserveBatchOutputPath(
          outputDir,
          `${path.basename(input, path.extname(input))}${extension}`,
          reservedOutputs,
        );
        try {
          if (path.resolve(output) === path.resolve(input)) {
            throw new Error(
              "Input and output resolve to the same file. Choose a different output folder or format.",
            );
          }
          try {
            await access(output);
            if (!options.overwrite) {
              skipped += 1;
              console.log(
                `[${index + 1}/${files.length}] SKIPPED ${path.basename(input)} — output exists`,
              );
              continue;
            }
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
          const stagingDirectory = await createOutputStagingDirectory(outputDir);
          const stagedOutput = path.join(stagingDirectory, path.basename(output));
          try {
            const info = await stat(input);
            if (info.size > 512 * 1024 * 1024)
              throw new Error("Image inputs are limited to 512 MB per file in the CLI.");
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
              `${input}[0]`,
              "-auto-orient",
            ];
            if (options.width || options.height) {
              const width = options.width ? String(options.width) : "16384";
              const height = options.height ? String(options.height) : "16384";
              args.push("-resize", `${width}x${height}>`);
            }
            args.push("-quality", String(options.quality));
            if (options.metadata === "strip") args.push("-strip");
            args.push(stagedOutput);
            await runLocal(magick, args, 30 * 60 * 1000, 32 * 1024 * 1024);
            const outputInfo = await stat(stagedOutput);
            if (outputInfo.size > 512 * 1024 * 1024)
              throw new Error("Image outputs are limited to 512 MB per file in the CLI.");
            await commitStagedOutput(stagedOutput, output, options.overwrite === true);
            converted += 1;
            console.log(
              `[${index + 1}/${files.length}] OK ${path.basename(input)} → ${path.basename(output)}`,
            );
          } finally {
            await rm(stagingDirectory, { recursive: true, force: true });
          }
        } catch (error) {
          failed += 1;
          console.error(
            `[${index + 1}/${files.length}] FAILED ${path.basename(input)} — ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      console.log(`\nFinished: ${converted} converted, ${skipped} skipped, ${failed} failed.`);
      console.log(`Output: ${outputDir}`);
      if (failed) process.exitCode = 1;
    });
  await command.parseAsync(argv, { from: "user" });
}
