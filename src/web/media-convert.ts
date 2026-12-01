import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type { BrowserTarget } from "./browser-catalog.js";
import type { BrowserConversionResult, BrowserConvertOptions } from "./browser-convert.js";
import {
  registerBrowserConversionEngineCleanup,
  runBrowserConversionTask,
} from "./conversion-queue.js";

const MEDIA_LIMIT_BYTES = 75 * 1024 * 1024;
const browserMemoryGb =
  typeof navigator === "undefined"
    ? 4
    : Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4);
const MAX_MEDIA_OUTPUT_BYTES =
  browserMemoryGb <= 2
    ? 32 * 1024 * 1024
    : browserMemoryGb <= 4
      ? 64 * 1024 * 1024
      : 128 * 1024 * 1024;
const MAX_FRAME_ARCHIVE_BYTES = Math.max(8 * 1024 * 1024, Math.floor(MAX_MEDIA_OUTPUT_BYTES / 2));

let enginePromise: Promise<FFmpeg> | null = null;
let nextMediaJobId = 1;

const AUDIO_TARGETS: BrowserTarget[] = [
  {
    id: "audio-mp3",
    label: "MP3",
    extension: "mp3",
    mimeType: "audio/mpeg",
    description: "Compressed audio with broad player compatibility.",
    engine: "media",
    quality: true,
    category: "Popular audio",
  },
  {
    id: "audio-wav",
    label: "WAV",
    extension: "wav",
    mimeType: "audio/wav",
    description: "Uncompressed PCM audio.",
    engine: "media",
    quality: false,
    category: "Popular audio",
  },
  {
    id: "audio-flac",
    label: "FLAC",
    extension: "flac",
    mimeType: "audio/flac",
    description: "Lossless compressed audio.",
    engine: "media",
    quality: false,
    category: "Popular audio",
  },
  {
    id: "audio-m4a",
    label: "M4A / AAC",
    extension: "m4a",
    mimeType: "audio/mp4",
    description: "Efficient AAC audio in an MP4 container.",
    engine: "media",
    quality: true,
    category: "Popular audio",
  },
  {
    id: "audio-ogg",
    label: "OGG",
    extension: "ogg",
    mimeType: "audio/ogg",
    description: "Vorbis audio in an OGG container.",
    engine: "media",
    quality: true,
    category: "Open formats",
  },
  {
    id: "audio-opus",
    label: "Opus",
    extension: "opus",
    mimeType: "audio/ogg",
    description: "Efficient Opus audio.",
    engine: "media",
    quality: true,
    category: "Open formats",
  },
  {
    id: "audio-aiff",
    label: "AIFF",
    extension: "aiff",
    mimeType: "audio/aiff",
    description: "Uncompressed PCM audio.",
    engine: "media",
    quality: false,
    category: "Professional audio",
  },
  {
    id: "audio-caf",
    label: "CAF",
    extension: "caf",
    mimeType: "audio/x-caf",
    description: "Core Audio container.",
    engine: "media",
    quality: false,
    category: "Professional audio",
  },
  {
    id: "audio-ac3",
    label: "AC-3",
    extension: "ac3",
    mimeType: "audio/ac3",
    description: "Dolby Digital bitstream where the browser codec build supports it.",
    engine: "media",
    quality: true,
    category: "Surround audio",
  },
  {
    id: "audio-mp2",
    label: "MP2",
    extension: "mp2",
    mimeType: "audio/mpeg",
    description: "MPEG audio layer II.",
    engine: "media",
    quality: true,
    category: "Professional audio",
  },
  {
    id: "audio-waveform",
    label: "Waveform image",
    extension: "png",
    mimeType: "image/png",
    description: "Create a visual waveform image from the audio signal.",
    engine: "media",
    category: "Visualise audio",
  },
];

const VIDEO_TARGETS: BrowserTarget[] = [
  {
    id: "video-mp4",
    label: "MP4",
    extension: "mp4",
    mimeType: "video/mp4",
    description: "H.264 video with AAC audio.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Popular video",
  },
  {
    id: "video-webm",
    label: "WebM",
    extension: "webm",
    mimeType: "video/webm",
    description: "VP9 video with Opus audio.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Open formats",
  },
  {
    id: "video-mkv",
    label: "Matroska",
    extension: "mkv",
    mimeType: "video/x-matroska",
    description: "Flexible Matroska video container.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Other containers",
  },
  {
    id: "video-mov",
    label: "QuickTime MOV",
    extension: "mov",
    mimeType: "video/quicktime",
    description: "H.264 video in a QuickTime container.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Other containers",
  },
  {
    id: "video-avi",
    label: "AVI",
    extension: "avi",
    mimeType: "video/x-msvideo",
    description: "Legacy AVI video container.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Other containers",
  },
  {
    id: "video-mpeg",
    label: "MPEG",
    extension: "mpg",
    mimeType: "video/mpeg",
    description: "MPEG-2 video.",
    engine: "media",
    quality: true,
    category: "Other containers",
  },
  {
    id: "video-gif",
    label: "Animated GIF",
    extension: "gif",
    mimeType: "image/gif",
    description: "Render the video frames as an animated GIF.",
    engine: "media",
    quality: true,
    resize: true,
    category: "Visual exports",
  },
  {
    id: "video-frames",
    label: "Video frames (ZIP)",
    extension: "zip",
    mimeType: "application/zip",
    description: "Extract one frame per second and package the images.",
    engine: "media",
    category: "Visual exports",
  },
  ...AUDIO_TARGETS.filter((target) => target.id !== "audio-waveform").map((target) => ({
    ...target,
    id: `extract-${target.id}`,
    label: `Extract audio · ${target.label}`,
    description: `Extract the video's audio stream and encode it as ${target.label}.`,
  })),
  {
    id: "extract-subtitle-srt",
    label: "Extract subtitles · SRT",
    extension: "srt",
    mimeType: "application/x-subrip",
    description:
      "Extract the first embedded subtitle stream as SubRip. The video must contain subtitles.",
    engine: "media",
    category: "Extract subtitles",
  },
  {
    id: "extract-subtitle-vtt",
    label: "Extract subtitles · VTT",
    extension: "vtt",
    mimeType: "text/vtt",
    description:
      "Extract the first embedded subtitle stream as WebVTT. The video must contain subtitles.",
    engine: "media",
    category: "Extract subtitles",
  },
];

async function getEngine(): Promise<FFmpeg> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const [{ FFmpeg: FFmpegEngine }, coreAsset, wasmAsset] = await Promise.all([
        import("@ffmpeg/ffmpeg"),
        import("@ffmpeg/core?url"),
        import("@ffmpeg/core/wasm?url"),
      ]);
      const engine = new FFmpegEngine();
      await engine.load({ coreURL: coreAsset.default, wasmURL: wasmAsset.default });
      return engine;
    })().catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

function mimeFor(target: BrowserTarget): string {
  if (target.id === "audio-mp3") return "audio/mpeg";
  if (target.id === "audio-waveform") return "image/png";
  if (target.id === "video-frames") return "application/zip";
  if (target.id === "extract-subtitle-srt") return "application/x-subrip";
  if (target.id === "extract-subtitle-vtt") return "text/vtt";
  return target.mimeType;
}

function outputName(fileName: string, extension: string): string {
  const stem = fileName.replace(/\.[^.]+$/, "") || "converted";
  return `${stem}.${extension}`;
}

function audioArguments(targetId: string, quality: number): string[] {
  const bitrate = `${Math.max(64, Math.min(320, Math.round(64 + quality * 2.56)))}k`;
  if (targetId.endsWith("audio-mp3")) return ["-vn", "-c:a", "libmp3lame", "-b:a", bitrate];
  if (targetId.endsWith("audio-wav")) return ["-vn", "-c:a", "pcm_s16le"];
  if (targetId.endsWith("audio-flac")) return ["-vn", "-c:a", "flac"];
  if (targetId.endsWith("audio-m4a")) return ["-vn", "-c:a", "aac", "-b:a", bitrate];
  if (targetId.endsWith("audio-ogg")) return ["-vn", "-c:a", "libvorbis", "-b:a", bitrate];
  if (targetId.endsWith("audio-opus")) return ["-vn", "-c:a", "libopus", "-b:a", bitrate];
  if (targetId.endsWith("audio-aiff")) return ["-vn", "-c:a", "pcm_s16be"];
  if (targetId.endsWith("audio-caf")) return ["-vn", "-c:a", "pcm_s16le", "-f", "caf"];
  if (targetId.endsWith("audio-ac3")) return ["-vn", "-c:a", "ac3", "-b:a", "448k"];
  if (targetId.endsWith("audio-mp2")) return ["-vn", "-c:a", "mp2", "-b:a", bitrate];
  return [];
}

function videoArguments(targetId: string, options: BrowserConvertOptions): string[] {
  const width = options.width ? String(options.width) : "-2";
  const height = options.height ? String(options.height) : "-2";
  const scale =
    options.width || options.height
      ? ["-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease`]
      : [];
  const crf = String(Math.max(16, Math.min(38, Math.round(38 - (options.quality / 100) * 22))));
  if (targetId === "video-mp4")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      crf,
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
    ];
  if (targetId === "video-webm")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-crf",
      crf,
      "-b:v",
      "0",
      "-c:a",
      "libopus",
      "-b:a",
      "128k",
    ];
  if (targetId === "video-mkv")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      crf,
      "-c:a",
      "aac",
      "-b:a",
      "160k",
    ];
  if (targetId === "video-mov")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      crf,
      "-c:a",
      "aac",
      "-b:a",
      "160k",
    ];
  if (targetId === "video-avi")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "mpeg4",
      "-q:v",
      "4",
      "-c:a",
      "libmp3lame",
      "-q:a",
      "3",
    ];
  if (targetId === "video-mpeg")
    return [
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scale,
      "-c:v",
      "mpeg2video",
      "-q:v",
      "4",
      "-c:a",
      "mp2",
      "-b:a",
      "192k",
    ];
  if (targetId === "video-gif") {
    const gifWidth = options.width ? String(options.width) : options.height ? "-2" : "640";
    const gifHeight = options.height ? String(options.height) : "-2";
    const gifScale =
      options.width && options.height
        ? `scale=${gifWidth}:${gifHeight}:force_original_aspect_ratio=decrease`
        : `scale=${gifWidth}:${gifHeight}`;
    return ["-map", "0:v:0", "-vf", `fps=12,${gifScale}:flags=lanczos`, "-loop", "0"];
  }
  return [];
}

export function getNativeMediaTargets(family: "video" | "audio"): BrowserTarget[] {
  return family === "video" ? VIDEO_TARGETS : AUDIO_TARGETS;
}

async function convertMediaInBrowserQueued(
  file: File,
  target: BrowserTarget,
  options: BrowserConvertOptions,
  onProgress?: (current: number, total: number) => void,
): Promise<BrowserConversionResult> {
  if (file.size > MEDIA_LIMIT_BYTES)
    throw new Error(
      "Browser media conversion is limited to 75 MB per file. Use the CLI for larger media.",
    );
  const engine = await getEngine();
  const jobPrefix = `job-${nextMediaJobId++}`;
  const extension = file.name.toLowerCase().match(/\.([a-z0-9.]+)$/)?.[1] ?? "bin";
  const safeExtension = extension.replace(/[^a-z0-9.]/g, "") || "bin";
  const inputName = `${jobPrefix}-source.${safeExtension}`;
  const isFrames = target.id === "video-frames";
  const isWaveform = target.id === "audio-waveform";
  const outputExtension = isFrames ? "zip" : isWaveform ? "png" : target.extension;
  const outputFileName = `${jobPrefix}-output.${outputExtension}`;
  const framePrefix = `${jobPrefix}-frame-`;
  const framePattern = `${framePrefix}%04d.jpg`;
  const logLines: string[] = [];
  const logHandler = ({ message }: { message: string }) => {
    if (!message?.trim()) return;
    logLines.push(message.trim());
    if (logLines.length > 12) logLines.shift();
  };
  const progressHandler = ({ progress, time }: { progress: number; time: number }) => {
    const duration = Number.isFinite(time) && time > 0 ? time / 1_000_000 : 0;
    try {
      onProgress?.(
        duration,
        duration > 0 ? Math.max(duration, duration / Math.max(progress, 0.01)) : 100,
      );
    } catch {
      return;
    }
  };
  engine.on("progress", progressHandler);
  engine.on("log", logHandler);
  try {
    await engine.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
    let args: string[];
    if (isWaveform) {
      args = [
        "-i",
        inputName,
        "-filter_complex",
        "showwavespic=s=1600x440:colors=0x3454D1",
        "-frames:v",
        "1",
        outputFileName,
      ];
    } else if (isFrames) {
      args = [
        "-i",
        inputName,
        "-vf",
        "fps=1,scale=1280:-2:force_original_aspect_ratio=decrease",
        "-frames:v",
        "240",
        framePattern,
      ];
      const frameOutputIndex = args.lastIndexOf(framePattern);
      if (frameOutputIndex >= 0)
        args.splice(frameOutputIndex, 0, "-fs", String(MAX_FRAME_ARCHIVE_BYTES));
      const code = await engine.exec(args);
      if (code !== 0) throw new Error("FFmpeg could not extract frames from this video.");
      const { zipSync } = await import("fflate");
      const entries: Record<string, Uint8Array> = {};
      let frameBytes = 0;
      for (let index = 1; index <= 240; index += 1) {
        const frameName = `${framePrefix}${String(index).padStart(4, "0")}.jpg`;
        let data: Uint8Array | null = null;
        try {
          const frame = await engine.readFile(frameName);
          if (frame instanceof Uint8Array && frame.length) data = frame;
        } catch {
          break;
        }
        if (!data) break;
        frameBytes += data.byteLength;
        if (frameBytes >= MAX_FRAME_ARCHIVE_BYTES)
          throw new Error(
            `Extracted frames exceed this device's ${Math.round(MAX_FRAME_ARCHIVE_BYTES / 1024 / 1024)} MB browser safety limit.`,
          );
        entries[`frame-${String(index).padStart(4, "0")}.jpg`] = data;
        await engine.deleteFile(frameName).catch(() => undefined);
      }
      if (!Object.keys(entries).length) throw new Error("No video frames could be extracted.");
      const archive = zipSync(entries, { level: 3 });
      if (archive.byteLength > MAX_FRAME_ARCHIVE_BYTES)
        throw new Error(
          `The frame archive exceeds this device's ${Math.round(MAX_FRAME_ARCHIVE_BYTES / 1024 / 1024)} MB browser safety limit.`,
        );
      const archiveBuffer = archive.buffer.slice(
        archive.byteOffset,
        archive.byteOffset + archive.byteLength,
      ) as ArrayBuffer;
      const blob = new Blob([archiveBuffer], { type: "application/zip" });
      return {
        fileName: outputName(file.name, outputExtension),
        mimeType: "application/zip",
        blob,
        sourceBytes: file.size,
        outputBytes: blob.size,
      };
    } else if (target.id.startsWith("extract-subtitle-")) {
      const subtitleCodec = target.id.endsWith("srt") ? "srt" : "webvtt";
      args = ["-i", inputName, "-map", "0:s:0", "-c:s", subtitleCodec, outputFileName];
    } else if (target.id.startsWith("extract-")) {
      args = [
        "-i",
        inputName,
        "-map",
        "0:a:0",
        ...audioArguments(target.id, options.quality),
        outputFileName,
      ];
    } else if (target.id.startsWith("audio-")) {
      args = ["-i", inputName, ...audioArguments(target.id, options.quality), outputFileName];
    } else {
      args = ["-i", inputName, ...videoArguments(target.id, options), outputFileName];
    }
    const outputArgument = isFrames ? framePattern : outputFileName;
    const outputIndex = args.lastIndexOf(outputArgument);
    if (outputIndex >= 0)
      args.splice(
        outputIndex,
        0,
        "-fs",
        String(isFrames ? MAX_FRAME_ARCHIVE_BYTES : MAX_MEDIA_OUTPUT_BYTES),
      );
    const exitCode = await engine.exec(args);
    if (exitCode !== 0) {
      const details = logLines.slice(-4).join(" ").replace(/\s+/g, " ").slice(0, 700);
      throw new Error(
        target.id.startsWith("extract-subtitle-")
          ? `No compatible embedded subtitle stream was found, or this FFmpeg build cannot export it.${details ? ` ${details}` : ""}`
          : [
              "The browser FFmpeg engine could not decode this input or encode the selected format.",
              details || "Try another target or use the CLI with your installed FFmpeg build.",
            ].join(" "),
      );
    }
    const output = await engine.readFile(outputFileName);
    if (!(output instanceof Uint8Array) || !output.length)
      throw new Error("FFmpeg returned an empty result.");
    if (output.byteLength >= MAX_MEDIA_OUTPUT_BYTES)
      throw new Error(
        `The media output reached this device's ${Math.round(MAX_MEDIA_OUTPUT_BYTES / 1024 / 1024)} MB browser safety limit. Use the CLI for larger media.`,
      );
    const outputBuffer = output.slice().buffer as ArrayBuffer;
    const blob = new Blob([outputBuffer], { type: mimeFor(target) });
    return {
      fileName: outputName(file.name, outputExtension),
      mimeType: mimeFor(target),
      blob,
      sourceBytes: file.size,
      outputBytes: blob.size,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      /memory access out of bounds|out of memory|wasm.*memory|worker.*(?:crash|terminated|stopped)|runtimeerror/i.test(
        message,
      )
    ) {
      const current = enginePromise;
      enginePromise = null;
      try {
        if (current && (await current) === engine) engine.terminate();
      } catch {
        try {
          engine.terminate();
        } catch (terminationError) {
          void terminationError;
        }
      }
    }
    throw error;
  } finally {
    engine.off("progress", progressHandler);
    engine.off("log", logHandler);
    for (const name of [inputName, outputFileName]) {
      try {
        await engine.deleteFile(name);
      } catch (cleanupError) {
        void cleanupError;
      }
    }
    if (isFrames) {
      for (let index = 1; index <= 240; index += 1) {
        try {
          await engine.deleteFile(`${framePrefix}${String(index).padStart(4, "0")}.jpg`);
        } catch (cleanupError) {
          void cleanupError;
        }
      }
    }
  }
}

async function releaseMediaEngine(): Promise<void> {
  const current = enginePromise;
  enginePromise = null;
  if (!current) return;
  try {
    const engine = await current;
    engine.terminate();
  } catch {
    return;
  }
}

registerBrowserConversionEngineCleanup("media", releaseMediaEngine);

export function convertMediaInBrowser(
  file: File,
  target: BrowserTarget,
  options: BrowserConvertOptions,
  onProgress?: (current: number, total: number) => void,
): Promise<BrowserConversionResult> {
  return runBrowserConversionTask(
    () => convertMediaInBrowserQueued(file, target, options, onProgress),
    "media",
  );
}
