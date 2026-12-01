import { access, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import {
  commitStagedOutput,
  createOutputStagingDirectory,
  reserveBatchOutputPath,
} from "./output.js";
import { requireExecutable, runLocal } from "./process.js";

const VIDEO_INPUTS = new Set([
  ".mp4",
  ".m4v",
  ".mov",
  ".qt",
  ".mkv",
  ".mk3d",
  ".webm",
  ".avi",
  ".wmv",
  ".asf",
  ".flv",
  ".f4v",
  ".mpg",
  ".mpeg",
  ".m1v",
  ".m2v",
  ".vob",
  ".ts",
  ".mts",
  ".m2ts",
  ".3gp",
  ".3g2",
  ".amv",
  ".bik",
  ".cavs",
  ".fli",
  ".flc",
  ".gxf",
  ".ivf",
  ".mjpeg",
  ".ogv",
  ".dv",
  ".mxf",
  ".mj2",
  ".rm",
  ".rmvb",
  ".roq",
  ".swf",
  ".nut",
  ".y4m",
]);
const AUDIO_INPUTS = new Set([
  ".mp3",
  ".wav",
  ".wave",
  ".flac",
  ".aac",
  ".m4a",
  ".m4b",
  ".ogg",
  ".oga",
  ".opus",
  ".aiff",
  ".aif",
  ".caf",
  ".au",
  ".snd",
  ".wma",
  ".ape",
  ".wv",
  ".tta",
  ".tak",
  ".mpc",
  ".mp2",
  ".alac",
  ".ac3",
  ".eac3",
  ".dts",
  ".amr",
  ".mid",
  ".midi",
  ".kar",
  ".ra",
  ".ram",
  ".voc",
  ".mka",
  ".m4p",
  ".3ga",
]);

const VIDEO_OUTPUTS: Record<string, string[]> = {
  mp4: [
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "23",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
  ],
  m4v: ["-c:v", "libx264", "-preset", "medium", "-crf", "23", "-c:a", "aac", "-b:a", "192k"],
  mov: ["-c:v", "libx264", "-preset", "medium", "-crf", "23", "-c:a", "aac", "-b:a", "192k"],
  mkv: ["-c:v", "libx264", "-preset", "medium", "-crf", "23", "-c:a", "aac", "-b:a", "192k"],
  webm: ["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-c:a", "libopus", "-b:a", "128k"],
  avi: ["-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame", "-q:a", "3"],
  mpg: ["-c:v", "mpeg2video", "-q:v", "4", "-c:a", "mp2", "-b:a", "192k"],
  mpeg: ["-c:v", "mpeg2video", "-q:v", "4", "-c:a", "mp2", "-b:a", "192k"],
  flv: ["-c:v", "flv", "-b:v", "2M", "-c:a", "libmp3lame", "-b:a", "192k"],
  ts: [
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "23",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-f",
    "mpegts",
  ],
  "3gp": ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "aac", "-b:a", "128k", "-f", "3gp"],
  wmv: ["-c:v", "wmv2", "-b:v", "2M", "-c:a", "wmav2", "-b:a", "192k"],
  ogv: ["-c:v", "libtheora", "-q:v", "7", "-c:a", "libvorbis", "-q:a", "5"],
  gif: ["-loop", "0"],
};
const AUDIO_OUTPUTS: Record<string, string[]> = {
  mp3: ["-vn", "-c:a", "libmp3lame", "-b:a", "192k"],
  wav: ["-vn", "-c:a", "pcm_s16le"],
  flac: ["-vn", "-c:a", "flac"],
  m4a: ["-vn", "-c:a", "aac", "-b:a", "192k"],
  aac: ["-vn", "-c:a", "aac", "-b:a", "192k"],
  ogg: ["-vn", "-c:a", "libvorbis", "-b:a", "192k"],
  opus: ["-vn", "-c:a", "libopus", "-b:a", "160k"],
  aiff: ["-vn", "-c:a", "pcm_s16be"],
  ac3: ["-vn", "-c:a", "ac3", "-b:a", "448k"],
  eac3: ["-vn", "-c:a", "eac3", "-b:a", "448k"],
  mp2: ["-vn", "-c:a", "mp2", "-b:a", "192k"],
  wma: ["-vn", "-c:a", "wmav2", "-b:a", "192k"],
  mka: ["-vn", "-c:a", "flac", "-f", "matroska"],
  au: ["-vn", "-c:a", "pcm_s16be", "-f", "au"],
  caf: ["-vn", "-c:a", "pcm_s16le", "-f", "caf"],
};

function audioBitrateValue(value: string): string {
  const match = value
    .trim()
    .toLowerCase()
    .match(/^(\d{2,4})k$/);
  const bitrate = match ? Number(match[1]) : NaN;
  if (!Number.isInteger(bitrate) || bitrate < 32 || bitrate > 1536) {
    throw new InvalidArgumentError(
      "Audio bitrate must be between 32k and 1536k (for example, 192k).",
    );
  }
  return `${bitrate}k`;
}

function boundedInt(value: string, min: number, max: number, label: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max)
    throw new InvalidArgumentError(`${label} must be an integer between ${min} and ${max}.`);
  return parsed;
}

async function collectInputs(
  inputs: string[],
  recursive: boolean,
  probeAll: boolean,
  outputDirectory: string,
): Promise<string[]> {
  const found = new Set<string>();
  const excluded = path.resolve(outputDirectory);
  const isInsideOutput = (target: string): boolean => {
    const relative = path.relative(excluded, path.resolve(target));
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  async function visit(target: string, allowUnlistedFile: boolean): Promise<void> {
    const info = await stat(target);
    if (info.isFile()) {
      const extension = path.extname(target).toLowerCase();
      if (allowUnlistedFile || VIDEO_INPUTS.has(extension) || AUDIO_INPUTS.has(extension))
        found.add(path.resolve(target));
      return;
    }
    if (!info.isDirectory() || isInsideOutput(target)) return;
    const entries = await readdir(target, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(target, entry.name);
      if (isInsideOutput(full)) continue;
      if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if (probeAll || VIDEO_INPUTS.has(extension) || AUDIO_INPUTS.has(extension))
          found.add(path.resolve(full));
      } else if (entry.isDirectory() && recursive) await visit(full, false);
    }
  }
  for (const input of inputs) {
    try {
      await visit(path.resolve(input), true);
    } catch (error) {
      console.error(`[INPUT] ${input}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

async function probeStreams(ffprobe: string, input: string): Promise<Set<string>> {
  const result = await runLocal(
    ffprobe,
    ["-v", "error", "-show_entries", "stream=codec_type", "-of", "json", input],
    30_000,
    4 * 1024 * 1024,
  );
  const parsed = JSON.parse(result.stdout) as { streams?: Array<{ codec_type?: string }> };
  return new Set((parsed.streams ?? []).map((stream) => stream.codec_type ?? ""));
}

async function runFrameExtraction(argv: string[]): Promise<void> {
  const command = new Command("media frames");
  command
    .description("Extract a sequence of still images from a video, locally.")
    .argument("<input>", "Input video file")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .option("-f, --format <format>", "jpg or png", "jpg")
    .option(
      "--fps <rate>",
      "Frames per second to extract",
      (value) => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 60)
          throw new InvalidArgumentError("FPS must be greater than 0 and no more than 60.");
        return parsed;
      },
      1,
    )
    .option(
      "--max-frames <count>",
      "Maximum frames to write",
      (value) => boundedInt(value, 1, 10000, "Maximum frames"),
      1000,
    )
    .option("--width <pixels>", "Optional maximum width", (value) =>
      boundedInt(value, 1, 16384, "Width"),
    )
    .option("--height <pixels>", "Optional maximum height", (value) =>
      boundedInt(value, 1, 16384, "Height"),
    )
    .option("--overwrite", "Replace existing frame files", false)
    .action(async (input: string, options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase();
      if (format !== "jpg" && format !== "png") throw new Error("Frame output must be jpg or png.");
      const inputPath = path.resolve(input);
      const inputInfo = await stat(inputPath);
      if (!inputInfo.isFile()) throw new Error("The video input must be a regular file.");
      const ffmpeg = await requireExecutable(["ffmpeg.exe", "ffmpeg"], "FFmpeg", ["-version"]);
      const outputDir = path.resolve(String(options.output));
      const stagingDirectory = await createOutputStagingDirectory(outputDir);
      const stem = path.basename(inputPath, path.extname(inputPath));
      const stagedPrefix = path.join(stagingDirectory, `${stem}-%05d.${format}`);
      try {
        const args = [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-threads",
          "2",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-an",
          "-vf",
        ];
        let filter = `fps=${String(options.fps)}`;
        if (options.width || options.height) {
          const width = options.width ? String(options.width) : "-2";
          const height = options.height ? String(options.height) : "-2";
          filter += `,scale=${width}:${height}:force_original_aspect_ratio=decrease`;
        }
        args.push(
          filter,
          "-frames:v",
          String(options.maxFrames),
          "-fs",
          String(1024 * 1024 * 1024),
        );
        if (format === "jpg") args.push("-q:v", "2");
        args.push(stagedPrefix);
        await runLocal(ffmpeg, args, 60 * 60 * 1000, 64 * 1024 * 1024);
        const generated = (await readdir(stagingDirectory))
          .filter((name) =>
            new RegExp(
              `^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{5}\\.${format}$`,
              "i",
            ).test(name),
          )
          .sort(
            (a, b) =>
              Number(a.match(/-(\d{5})\./)?.[1] ?? 0) - Number(b.match(/-(\d{5})\./)?.[1] ?? 0),
          );
        if (!generated.length) throw new Error("FFmpeg did not produce any video frames.");
        if (generated.length > Number(options.maxFrames))
          throw new Error("FFmpeg produced more frames than the requested limit.");
        let totalBytes = 0;
        const destinations: Array<{ staged: string; destination: string }> = [];
        for (const name of generated) {
          const staged = path.join(stagingDirectory, name);
          const info = await stat(staged);
          totalBytes += info.size;
          if (totalBytes >= 1024 * 1024 * 1024)
            throw new Error("Extracted frames reached the 1 GB output safety limit.");
          const destination = path.join(outputDir, name);
          if (!options.overwrite) {
            try {
              await access(destination);
              throw new Error(
                `Frame already exists: ${destination}. Use --overwrite to replace it.`,
              );
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
          }
          destinations.push({ staged, destination });
        }
        for (const item of destinations)
          await commitStagedOutput(item.staged, item.destination, options.overwrite === true);
        console.log(`Extracted ${generated.length} video frame(s) to: ${outputDir}`);
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
    });
  await command.parseAsync(argv, { from: "user" });
}

export async function runMediaCommand(argv: string[]): Promise<void> {
  if (argv[0] === "frames") {
    await runFrameExtraction(argv.slice(1));
    return;
  }
  const command = new Command("media");
  command
    .description("Transcode local video/audio files with FFmpeg.")
    .argument("<inputs...>", "Media files and/or folders")
    .requiredOption("-o, --output <directory>", "Explicit output directory")
    .requiredOption(
      "-f, --format <format>",
      "Output format (mp4, mkv, mov, webm, avi, mpg, mpeg, flv, ts, 3gp, wmv, ogv, gif, mp3, wav, flac, m4a, aac, ogg, opus, aiff, ac3, eac3, mp2, wma, mka, au, caf)",
    )
    .option("-r, --recursive", "Scan nested folders", false)
    .option(
      "--probe-all",
      "Probe every file in scanned folders with FFprobe; slower but accepts unlisted file extensions",
      false,
    )
    .option("--width <pixels>", "Fit video to this width", (value) =>
      boundedInt(value, 1, 16384, "Width"),
    )
    .option("--height <pixels>", "Fit video to this height", (value) =>
      boundedInt(value, 1, 16384, "Height"),
    )
    .option(
      "--quality <1-100>",
      "Video quality (higher is better)",
      (value) => boundedInt(value, 1, 100, "Quality"),
      75,
    )
    .option(
      "--audio-bitrate <bitrate>",
      "Audio bitrate, e.g. 128k, 192k, 320k",
      audioBitrateValue,
      "192k",
    )
    .option("--metadata <mode>", "preserve or strip", "strip")
    .option("--overwrite", "Replace existing outputs", false)
    .action(async (inputs: string[], options: Record<string, unknown>) => {
      const format = String(options.format).toLowerCase().replace(/^\./, "");
      const videoArgs = VIDEO_OUTPUTS[format];
      const audioArgs = AUDIO_OUTPUTS[format];
      if (!videoArgs && !audioArgs) throw new Error(`Unsupported media output format: ${format}`);
      if (options.metadata !== "preserve" && options.metadata !== "strip")
        throw new Error("--metadata must be preserve or strip.");
      const outputDir = path.resolve(String(options.output));
      const files = await collectInputs(
        inputs,
        options.recursive === true,
        options.probeAll === true,
        outputDir,
      );
      if (!files.length) {
        console.log("No recognised video/audio files found.");
        return;
      }
      const ffmpeg = await requireExecutable(["ffmpeg.exe", "ffmpeg"], "FFmpeg", ["-version"]);
      const ffprobe = await requireExecutable(["ffprobe.exe", "ffprobe"], "FFprobe", ["-version"]);
      await mkdir(outputDir, { recursive: true });
      let converted = 0,
        skipped = 0,
        failed = 0;
      console.log(
        `\nAnyToAny media conversion · ${files.length} file(s) · ${format.toUpperCase()}`,
      );
      console.log("Halder Digital Studio · Created by Soumik Halder");
      const reservedOutputs = new Set<string>();
      for (let index = 0; index < files.length; index += 1) {
        const input = files[index];
        const outputFamily = videoArgs ? "video" : "audio";
        const outputPath = reserveBatchOutputPath(
          outputDir,
          `${path.parse(input).name}.${format}`,
          reservedOutputs,
        );
        try {
          if (path.resolve(outputPath) === path.resolve(input))
            throw new Error(
              "Input and output resolve to the same file. Choose another output directory or format.",
            );
          const streamTypes = await probeStreams(ffprobe, input);
          const sourceFamily = streamTypes.has("video")
            ? "video"
            : streamTypes.has("audio")
              ? "audio"
              : "unknown";
          if (sourceFamily === "unknown")
            throw new Error("FFprobe could not find an audio or video stream in this input.");
          if (sourceFamily === "audio" && outputFamily === "video")
            throw new Error(
              "Audio-to-video is not a direct format conversion. Add a visual track/waveform in a separate workflow.",
            );
          if (outputFamily === "video" && !streamTypes.has("video"))
            throw new Error("The input has no video stream.");
          if (outputFamily === "audio" && !streamTypes.has("audio"))
            throw new Error("The input has no audio stream to extract or convert.");
          try {
            await access(outputPath);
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
          const stagedOutput = path.join(stagingDirectory, path.basename(outputPath));
          try {
            const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", input];
            if (outputFamily === "video") {
              args.push("-map", "0:v:0");
              if (format === "gif") args.push("-an");
              else args.push("-map", "0:a?");
            } else {
              args.push("-map", "0:a:0");
            }
            args.push("-threads", "2", "-fs", String(4 * 1024 * 1024 * 1024));
            const codecArgs = [...(videoArgs ?? audioArgs ?? [])];
            if (outputFamily === "video" && format === "gif") {
              const width = options.width ? String(options.width) : options.height ? "-2" : "640";
              const height = options.height ? String(options.height) : "-2";
              const scale =
                options.width && options.height
                  ? `scale=${width}:${height}:force_original_aspect_ratio=decrease`
                  : `scale=${width}:${height}`;
              args.push("-vf", `fps=12,${scale}:flags=lanczos`);
            } else if (outputFamily === "video" && (options.width || options.height)) {
              const width = options.width ? String(options.width) : "-2";
              const height = options.height ? String(options.height) : "-2";
              const scale =
                options.width && options.height
                  ? `scale=${width}:${height}:force_original_aspect_ratio=decrease`
                  : `scale=${width}:${height}`;
              args.push("-vf", scale);
            }
            if (outputFamily === "video" && videoArgs) {
              const quality = Number(options.quality);
              const crf = Math.min(51, Math.round(18 + (100 - quality) * 0.4));
              const crfIndex = codecArgs.indexOf("-crf");
              const quantizerIndex = codecArgs.indexOf("-q:v");
              const bitrateIndex = codecArgs.indexOf("-b:v");
              if (crfIndex >= 0) {
                codecArgs[crfIndex + 1] = String(crf);
              } else if (quantizerIndex >= 0) {
                const quantizer =
                  format === "ogv"
                    ? Math.max(0, Math.min(10, Math.round(10 - ((quality - 1) / 99) * 10)))
                    : Math.max(1, Math.min(31, Math.round(31 - ((quality - 1) / 99) * 30)));
                codecArgs[quantizerIndex + 1] = String(quantizer);
              } else if (bitrateIndex >= 0) {
                const bitrateMbps = 0.25 + (quality / 100) * 9.75;
                codecArgs[bitrateIndex + 1] = `${bitrateMbps.toFixed(2)}M`;
              }
            }
            if (outputFamily === "audio" && audioArgs) {
              const bitrateIndex = codecArgs.indexOf("-b:a");
              if (bitrateIndex >= 0) codecArgs[bitrateIndex + 1] = String(options.audioBitrate);
            }
            args.push(
              ...codecArgs,
              ...(options.metadata === "preserve"
                ? ["-map_metadata", "0"]
                : ["-map_metadata", "-1"]),
            );
            args.push("-y", stagedOutput);
            await runLocal(ffmpeg, args, 4 * 60 * 60 * 1000, 64 * 1024 * 1024);
            const outputInfo = await stat(stagedOutput);
            if (outputInfo.size >= 4 * 1024 * 1024 * 1024)
              throw new Error("Media outputs reached the 4 GiB output safety limit.");
            await commitStagedOutput(stagedOutput, outputPath, options.overwrite === true);
            converted += 1;
            console.log(
              `[${index + 1}/${files.length}] OK ${path.basename(input)} → ${path.basename(outputPath)}`,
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
