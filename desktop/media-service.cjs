const { spawn } = require("node:child_process");
const { createReadStream, createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { once } = require("node:events");

const AUDIO_TARGETS = new Map([
  ["audio-mp3", { extension: "mp3", mimeType: "audio/mpeg", codec: ["-vn", "-c:a", "libmp3lame"] }],
  ["audio-wav", { extension: "wav", mimeType: "audio/wav", codec: ["-vn", "-c:a", "pcm_s16le"] }],
  ["audio-flac", { extension: "flac", mimeType: "audio/flac", codec: ["-vn", "-c:a", "flac"] }],
  ["audio-m4a", { extension: "m4a", mimeType: "audio/mp4", codec: ["-vn", "-c:a", "aac"] }],
  ["audio-ogg", { extension: "ogg", mimeType: "audio/ogg", codec: ["-vn", "-c:a", "libvorbis"] }],
  ["audio-opus", { extension: "opus", mimeType: "audio/ogg", codec: ["-vn", "-c:a", "libopus"] }],
  [
    "audio-aiff",
    { extension: "aiff", mimeType: "audio/aiff", codec: ["-vn", "-c:a", "pcm_s16be"] },
  ],
  [
    "audio-caf",
    { extension: "caf", mimeType: "audio/x-caf", codec: ["-vn", "-c:a", "pcm_s16le", "-f", "caf"] },
  ],
  ["audio-ac3", { extension: "ac3", mimeType: "audio/ac3", codec: ["-vn", "-c:a", "ac3"] }],
  ["audio-mp2", { extension: "mp2", mimeType: "audio/mpeg", codec: ["-vn", "-c:a", "mp2"] }],
  ["audio-waveform", { extension: "png", mimeType: "image/png", codec: [] }],
]);

const VIDEO_TARGETS = new Map([
  ["video-mp4", { extension: "mp4", mimeType: "video/mp4", container: "mp4" }],
  ["video-webm", { extension: "webm", mimeType: "video/webm", container: "webm" }],
  ["video-mkv", { extension: "mkv", mimeType: "video/x-matroska", container: "mkv" }],
  ["video-mov", { extension: "mov", mimeType: "video/quicktime", container: "mov" }],
  ["video-avi", { extension: "avi", mimeType: "video/x-msvideo", container: "avi" }],
  ["video-mpeg", { extension: "mpg", mimeType: "video/mpeg", container: "mpeg" }],
  ["video-gif", { extension: "gif", mimeType: "image/gif", container: "gif" }],
  ["video-frames", { extension: "zip", mimeType: "application/zip", container: "frames" }],
]);

const EXTRACT_AUDIO_TARGETS = new Map(
  [...AUDIO_TARGETS.entries()].map(([id, target]) => [`extract-${id}`, target]),
);

const SUBTITLE_TARGETS = new Map([
  ["extract-subtitle-srt", { extension: "srt", mimeType: "application/x-subrip", codec: "srt" }],
  ["extract-subtitle-vtt", { extension: "vtt", mimeType: "text/vtt", codec: "webvtt" }],
]);

function safeStem(value) {
  const stem = path.basename(value, path.extname(value));
  const cleaned = Array.from(stem, (character) => {
    const code = character.codePointAt(0) || 0;
    return code <= 31 || code === 127 ? "_" : character;
  })
    .join("")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return (cleaned || "converted").slice(0, 150);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function runCapture(executable, args, options = {}) {
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 30_000;
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true,
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    options.onSpawn?.(child);
    if (options.cancelled?.()) terminateProcess(child);
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`${path.basename(executable)} timed out.`));
    }, timeoutMs);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };
    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBytes) {
        child.kill();
        finish(new Error(`${path.basename(executable)} returned too much diagnostic output.`));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes <= maxBytes) stderr.push(chunk);
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => {
      if (settled) return;
      if (options.cancelled?.()) {
        finish(Object.assign(new Error("Operation cancelled."), { code: "CANCELLED" }));
        return;
      }
      const result = {
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      if (code !== 0) {
        finish(
          new Error(
            (
              result.stderr ||
              result.stdout ||
              `${path.basename(executable)} exited with code ${code}`
            )
              .trim()
              .slice(-1800),
          ),
        );
      } else finish(null, result);
    });
  });
}

function runProgressProcess(executable, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true,
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdoutBuffer = "";
    let stderrTail = "";
    let settled = false;
    const timeoutMs = options.timeoutMs ?? 24 * 60 * 60 * 1000;
    const timer = setTimeout(() => {
      terminateProcess(child);
      finish(new Error("Native media conversion exceeded the 24-hour safety timeout."));
    }, timeoutMs);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };
    options.onSpawn?.(child);
    if (options.cancelled?.()) terminateProcess(child);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk;
      let newline = stdoutBuffer.indexOf("\n");
      while (newline >= 0) {
        const line = stdoutBuffer.slice(0, newline).trim();
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        const separator = line.indexOf("=");
        if (separator > 0) {
          const key = line.slice(0, separator);
          const value = line.slice(separator + 1);
          if (key === "out_time_ms" || key === "out_time_us") {
            const microseconds = Number(value);
            if (Number.isFinite(microseconds) && microseconds >= 0) {
              const currentSeconds = microseconds / 1_000_000;
              const duration = options.durationSeconds;
              const percent = duration > 0 ? Math.min(99.5, (currentSeconds / duration) * 100) : 0;
              options.onProgress?.({ currentSeconds, durationSeconds: duration, percent });
            }
          }
        }
        newline = stdoutBuffer.indexOf("\n");
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderrTail = `${stderrTail}${chunk}`.slice(-12_000);
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => {
      if (settled) return;
      if (options.cancelled?.()) {
        finish(Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" }));
      } else if (code !== 0) {
        finish(
          new Error(
            stderrTail.trim().split(/\r?\n/).slice(-8).join(" ") ||
              `FFmpeg exited with code ${code}.`,
          ),
        );
      } else {
        finish(null, { stderr: stderrTail });
      }
    });
  });
}

function terminateProcess(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.unref();
  } else {
    child.kill("SIGTERM");
  }
}

function crc32File(filePath) {
  const table = crc32Table;
  let crc = 0xffffffff;
  return new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      for (let index = 0; index < chunk.length; index += 1) {
        crc = table[(crc ^ chunk[index]) & 0xff] ^ (crc >>> 8);
      }
    });
    stream.once("error", reject);
    stream.once("end", () => resolve((crc ^ 0xffffffff) >>> 0));
  });
}

const crc32Table = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1)
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

async function writeBuffer(stream, buffer) {
  if (!stream.write(buffer)) await once(stream, "drain");
}

async function writeStoredZip(filePaths, outputPath) {
  const stream = createWriteStream(outputPath, { flags: "wx" });
  const entries = [];
  let offset = 0;
  try {
    for (let index = 0; index < filePaths.length; index += 1) {
      const filePath = filePaths[index];
      const info = await fs.stat(filePath);
      if (info.size > 0xffffffff)
        throw new Error("A video frame is too large for the ZIP output format.");
      const name = `frame-${String(index + 1).padStart(4, "0")}.jpg`;
      const nameBytes = Buffer.from(name, "utf8");
      const crc = await crc32File(filePath);
      if (offset > 0xffffffff)
        throw new Error("The extracted frame archive exceeds the ZIP32 size limit.");
      const local = Buffer.alloc(30 + nameBytes.length);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0, 6);
      local.writeUInt16LE(0, 8);
      local.writeUInt16LE(0, 10);
      local.writeUInt16LE(0, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(info.size, 18);
      local.writeUInt32LE(info.size, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      local.writeUInt16LE(0, 28);
      nameBytes.copy(local, 30);
      await writeBuffer(stream, local);
      const entryOffset = offset;
      offset += local.length;
      for await (const chunk of createReadStream(filePath)) {
        if (offset + chunk.length > 0xffffffff)
          throw new Error("The extracted frame archive exceeds the ZIP32 size limit.");
        await writeBuffer(stream, chunk);
        offset += chunk.length;
      }
      entries.push({ nameBytes, crc, size: info.size, offset: entryOffset });
    }
    const centralOffset = offset;
    for (const entry of entries) {
      const central = Buffer.alloc(46 + entry.nameBytes.length);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0, 8);
      central.writeUInt16LE(0, 10);
      central.writeUInt16LE(0, 12);
      central.writeUInt16LE(0, 14);
      central.writeUInt32LE(entry.crc, 16);
      central.writeUInt32LE(entry.size, 20);
      central.writeUInt32LE(entry.size, 24);
      central.writeUInt16LE(entry.nameBytes.length, 28);
      central.writeUInt16LE(0, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(entry.offset, 42);
      entry.nameBytes.copy(central, 46);
      await writeBuffer(stream, central);
      offset += central.length;
    }
    const centralSize = offset - centralOffset;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(centralOffset, 16);
    end.writeUInt16LE(0, 20);
    await writeBuffer(stream, end);
    await new Promise((resolve, reject) => {
      stream.once("error", reject);
      stream.end(resolve);
    });
  } catch (error) {
    stream.destroy();
    await fs.rm(outputPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function mediaOutput(targetId) {
  if (AUDIO_TARGETS.has(targetId)) return AUDIO_TARGETS.get(targetId);
  if (EXTRACT_AUDIO_TARGETS.has(targetId)) return EXTRACT_AUDIO_TARGETS.get(targetId);
  if (VIDEO_TARGETS.has(targetId)) return VIDEO_TARGETS.get(targetId);
  if (SUBTITLE_TARGETS.has(targetId)) return SUBTITLE_TARGETS.get(targetId);
  throw new Error(`The native media engine does not support ${targetId}.`);
}

function bitrateForQuality(quality) {
  const bounded = Math.max(1, Math.min(100, Math.round(Number(quality) || 88)));
  return `${Math.round(64 + bounded * 2.56)}k`;
}

function scaleArguments(options) {
  const width = Number(options.width) || 0;
  const height = Number(options.height) || 0;
  if (!width && !height) return [];
  const boundedWidth = width ? Math.min(16384, Math.max(1, Math.round(width))) : -2;
  const boundedHeight = height ? Math.min(16384, Math.max(1, Math.round(height))) : -2;
  return ["-vf", `scale=${boundedWidth}:${boundedHeight}:force_original_aspect_ratio=decrease`];
}

function mimeForTarget(targetId, output) {
  if (targetId === "audio-waveform" || targetId === "extract-audio-waveform") return "image/png";
  if (targetId === "video-frames") return "application/zip";
  if (SUBTITLE_TARGETS.has(targetId)) return SUBTITLE_TARGETS.get(targetId).mimeType;
  if (targetId.startsWith("extract-")) return output.mimeType;
  return output.mimeType;
}

function extensionForTarget(targetId, output) {
  if (targetId === "audio-waveform" || targetId === "extract-audio-waveform") return "png";
  if (targetId === "video-frames") return "zip";
  return output.extension;
}

function createArguments(targetId, options, encoders) {
  const bitrate = bitrateForQuality(options.quality);
  const args = ["-hide_banner", "-nostdin", "-threads", "2", "-i"];
  const isVideo = targetId.startsWith("video-");
  const isAudio = targetId.startsWith("audio-") || targetId.startsWith("extract-audio-");
  const isAudioExtraction = targetId.startsWith("extract-audio-");
  const isSubtitle = targetId.startsWith("extract-subtitle-");
  const output = mediaOutput(targetId);

  if (targetId === "audio-waveform" || targetId === "extract-audio-waveform") {
    return [
      ...args,
      "INPUT",
      "-filter_complex",
      "[0:a:0]showwavespic=s=1600x440:colors=0x3454D1",
      "-frames:v",
      "1",
      "OUTPUT",
    ];
  }
  if (targetId === "video-frames") {
    const requestedWidth = Number(options.width) || 1280;
    const requestedHeight = Number(options.height) || 0;
    const width = Math.min(16384, Math.max(1, Math.round(requestedWidth)));
    const height = requestedHeight ? Math.min(16384, Math.max(1, Math.round(requestedHeight))) : -2;
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      `fps=1,scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      "-frames:v",
      "240",
      "OUTPUT_PATTERN",
    ];
  }
  if (isSubtitle) {
    const subtitle = SUBTITLE_TARGETS.get(targetId);
    return [...args, "INPUT", "-map", "0:s:0", "-c:s", subtitle.codec, "OUTPUT"];
  }
  if (isAudio || isAudioExtraction) {
    const codec = [...output.codec];
    if (codec.includes("libmp3lame") && !encoders.has("libmp3lame"))
      throw new Error("This FFmpeg build does not include the MP3 encoder.");
    if (codec.includes("libvorbis") && !encoders.has("libvorbis"))
      throw new Error("This FFmpeg build does not include the Vorbis encoder.");
    if (codec.includes("libopus") && !encoders.has("libopus"))
      throw new Error("This FFmpeg build does not include the Opus encoder.");
    if (
      codec.includes("-c:a") &&
      !["audio-wav", "audio-flac", "audio-aiff", "audio-caf"].includes(targetId)
    )
      codec.push("-b:a", bitrate);
    return [...args, "INPUT", ...(isAudioExtraction ? ["-map", "0:a:0"] : []), ...codec, "OUTPUT"];
  }
  if (!isVideo) throw new Error(`Unsupported native media target: ${targetId}`);
  if (targetId === "video-gif") {
    const scale = scaleArguments(options).slice(1);
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      `fps=12,${scale.length ? scale[0].replace(/^scale=/, "scale=") : "scale=640:-2"}`,
      "-loop",
      "0",
      "OUTPUT",
    ];
  }

  const videoCodec = encoders.has("h264_mf")
    ? "h264_mf"
    : encoders.has("libopenh264")
      ? "libopenh264"
      : encoders.has("libx264")
        ? "libx264"
        : "";
  const scaled = scaleArguments(options);
  if (targetId === "video-webm") {
    if (!encoders.has("libvpx-vp9") || !encoders.has("libopus")) {
      throw new Error(
        "The bundled FFmpeg build does not include the VP9/Opus encoders required for WebM.",
      );
    }
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scaled,
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-crf",
      String(
        Math.max(16, Math.min(38, Math.round(38 - ((Number(options.quality) || 88) / 100) * 22))),
      ),
      "-b:v",
      "0",
      "-c:a",
      "libopus",
      "-b:a",
      "128k",
      "OUTPUT",
    ];
  }
  if (["video-mp4", "video-mkv", "video-mov"].includes(targetId)) {
    if (!videoCodec)
      throw new Error(
        "This FFmpeg build does not provide an H.264 encoder. Use a different video output or install an FFmpeg build with H.264 support.",
      );
    const codecArgs =
      videoCodec === "h264_mf"
        ? ["-c:v", "h264_mf", "-b:v", `${Math.round(1000 + (Number(options.quality) || 88) * 90)}k`]
        : videoCodec === "libopenh264"
          ? [
              "-c:v",
              "libopenh264",
              "-b:v",
              `${Math.round(1000 + (Number(options.quality) || 88) * 90)}k`,
            ]
          : [
              "-c:v",
              "libx264",
              "-preset",
              "fast",
              "-crf",
              String(
                Math.max(
                  16,
                  Math.min(38, Math.round(38 - ((Number(options.quality) || 88) / 100) * 22)),
                ),
              ),
            ];
    const containerArgs = targetId === "video-mp4" ? ["-movflags", "+faststart"] : [];
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scaled,
      ...codecArgs,
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      ...containerArgs,
      "OUTPUT",
    ];
  }
  if (targetId === "video-avi") {
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scaled,
      "-c:v",
      "mpeg4",
      "-q:v",
      String(
        Math.max(2, Math.min(31, Math.round(31 - ((Number(options.quality) || 88) / 100) * 29))),
      ),
      "-c:a",
      encoders.has("libmp3lame") ? "libmp3lame" : "mp2",
      "-q:a",
      "3",
      "OUTPUT",
    ];
  }
  if (targetId === "video-mpeg") {
    return [
      ...args,
      "INPUT",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      ...scaled,
      "-c:v",
      "mpeg2video",
      "-q:v",
      "4",
      "-c:a",
      "mp2",
      "-b:a",
      "192k",
      "OUTPUT",
    ];
  }
  throw new Error(`Unsupported native video target: ${targetId}`);
}

function parseDuration(value) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

function createMediaService({ app, shell, sendProgress }) {
  const sourceFiles = new Map();
  const outputFiles = new Map();
  const jobs = new Map();
  const thumbnailCache = new Map();
  const outputThumbnailCache = new Map();
  const pendingThumbnails = new Map();
  const pendingOutputThumbnails = new Map();
  const thumbnailQueue = [];
  let activeThumbnailJobs = 0;
  let outputDirectoryPrepared = false;
  const outputDirectory = path.join(app.getPath("downloads"), "AnyToAny");
  let ffmpegPathPromise;
  let ffprobePathPromise;
  let encoderPromise;
  let libreOfficePathPromise;

  function bundledExecutable(name) {
    const folder = app.isPackaged
      ? path.join(process.resourcesPath, "ffmpeg")
      : path.resolve(__dirname, "../build/ffmpeg");
    return path.join(folder, `${name}.exe`);
  }

  async function resolveExecutable(name) {
    const bundled = bundledExecutable(name);
    try {
      await fs.access(bundled);
      return bundled;
    } catch {
      if (app.isPackaged) {
        throw new Error(
          `The bundled ${name}.exe is missing. Reinstall AnyToAny to repair the media engine.`,
        );
      }
      return `${name}.exe`;
    }
  }

  async function ffmpegPath() {
    if (!ffmpegPathPromise) ffmpegPathPromise = resolveExecutable("ffmpeg");
    return ffmpegPathPromise;
  }

  async function ffprobePath() {
    if (!ffprobePathPromise) ffprobePathPromise = resolveExecutable("ffprobe");
    return ffprobePathPromise;
  }

  async function findLibreOffice() {
    const candidates = [];
    const bundledDirectory = app.isPackaged
      ? path.join(process.resourcesPath, "libreoffice", "program")
      : path.resolve(__dirname, "../build/libreoffice/program");
    candidates.push(
      path.join(bundledDirectory, "soffice.com"),
      path.join(bundledDirectory, "soffice.exe"),
      path.join(bundledDirectory, "soffice"),
    );
    if (!app.isPackaged) {
      if (process.env.ANYTOANY_SOFFICE_PATH) candidates.push(process.env.ANYTOANY_SOFFICE_PATH);
      for (const root of [
        process.env.ProgramFiles,
        process.env["ProgramFiles(x86)"],
        process.env.LOCALAPPDATA,
      ]) {
        if (!root) continue;
        candidates.push(
          path.join(root, "LibreOffice", "program", "soffice.com"),
          path.join(root, "LibreOffice", "program", "soffice.exe"),
          path.join(root, "Programs", "LibreOffice", "program", "soffice.com"),
          path.join(root, "Programs", "LibreOffice", "program", "soffice.exe"),
          path.join(root, "LibreOffice", "program", "soffice"),
        );
      }
      const executableNames =
        process.platform === "win32" ? ["soffice.com", "soffice.exe"] : ["soffice", "libreoffice"];
      for (const directory of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
        for (const name of executableNames) candidates.push(path.join(directory, name));
      }
    }
    for (const candidate of [...new Set(candidates)]) {
      try {
        const info = await fs.stat(candidate);
        if (info.isFile()) return candidate;
      } catch {}
    }
    return null;
  }

  async function libreOfficePath() {
    if (!libreOfficePathPromise) {
      libreOfficePathPromise = findLibreOffice()
        .then((found) => {
          if (!found) {
            throw new Error(
              app.isPackaged
                ? "The bundled LibreOffice engine is missing. Reinstall AnyToAny to repair the desktop conversion engine."
                : "PDF to Word conversion needs LibreOffice with its Writer PDF Import filter. Run npm run desktop:prepare:libreoffice or install LibreOffice and add its program folder to PATH.",
            );
          }
          return found;
        })
        .catch((error) => {
          libreOfficePathPromise = null;
          throw error;
        });
    }
    return libreOfficePathPromise;
  }

  async function libreOfficeProfileDirectory() {
    const profileDirectory = path.join(app.getPath("userData"), "libreoffice-profile-26.8.3");
    await fs.mkdir(profileDirectory, { recursive: true });
    return profileDirectory;
  }

  async function hasPdfDocumentEngine() {
    return Boolean(await findLibreOffice());
  }

  async function getEncoders() {
    if (!encoderPromise) {
      encoderPromise = (async () => {
        const executable = await ffmpegPath();
        const { stdout, stderr } = await runCapture(executable, ["-hide_banner", "-encoders"], {
          timeoutMs: 60_000,
          maxBytes: 8 * 1024 * 1024,
          cwd: path.dirname(executable),
        });
        const encoders = new Set();
        for (const line of `${stdout}\n${stderr}`.split(/\r?\n/)) {
          const match = line.match(/^\s*[VAS.][A-Z.]{5}\s+([a-z0-9_]+)\s+/i);
          if (match) encoders.add(match[1]);
        }
        return encoders;
      })().catch((error) => {
        encoderPromise = null;
        throw error;
      });
    }
    return encoderPromise;
  }

  async function registerFile(filePath, name, expectedSize) {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath))
      throw new Error("The selected file path is invalid.");
    const canonicalPath = await fs.realpath(filePath);
    const info = await fs.stat(canonicalPath);
    if (!info.isFile()) throw new Error("The selected item is not a regular file.");
    if (!Number.isSafeInteger(info.size) || info.size < 0)
      throw new Error("The selected file size is not supported.");
    if (Number(expectedSize) !== info.size)
      throw new Error(
        "The selected file changed after it was added to the queue. Please add it again.",
      );
    const sourceId = crypto.randomUUID();
    sourceFiles.set(sourceId, {
      path: canonicalPath,
      name: path.basename(name || canonicalPath),
      size: info.size,
      modifiedAt: info.mtimeMs,
      lastAccess: Date.now(),
    });
    if (sourceFiles.size > 10_000) sourceFiles.delete(sourceFiles.keys().next().value);
    return { sourceId, name: path.basename(name || canonicalPath), size: info.size };
  }

  function unregisterFile(sourceId) {
    sourceFiles.delete(sourceId);
    thumbnailCache.delete(sourceId);
    return true;
  }

  async function getMediaInfo(source, job) {
    const executable = await ffprobePath();
    if (job?.cancelled)
      throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
    const { stdout } = await runCapture(
      executable,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,duration,width,height",
        "-of",
        "json",
        source.path,
      ],
      {
        timeoutMs: 120_000,
        maxBytes: 2 * 1024 * 1024,
        cwd: path.dirname(executable),
        onSpawn: (child) => {
          if (job) job.child = child;
        },
        cancelled: () => Boolean(job?.cancelled),
      },
    );
    if (job) job.child = null;
    const parsed = JSON.parse(stdout || "{}");
    const streamDurations = (parsed.streams || []).map((stream) => parseDuration(stream.duration));
    const duration = Math.max(parseDuration(parsed.format?.duration), ...streamDurations, 0);
    const types = new Set((parsed.streams || []).map((stream) => stream.codec_type));
    return {
      durationSeconds: duration,
      hasVideo: types.has("video"),
      hasAudio: types.has("audio"),
      hasSubtitle: types.has("subtitle"),
    };
  }

  async function captureImage(executable, inputPath, mode) {
    const args = ["-hide_banner", "-loglevel", "error", "-nostdin"];
    if (mode === "video") args.push("-ss", "00:00:01");
    args.push("-i", inputPath);
    if (mode === "video" || mode === "image") {
      args.push(
        "-frames:v",
        "1",
        "-vf",
        "scale=480:270:force_original_aspect_ratio=decrease",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
      );
    } else {
      args.push(
        "-t",
        "15",
        "-filter_complex",
        "showwavespic=s=480x180:colors=0x3454D1",
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "pipe:1",
      );
    }
    const { buffer } = await new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        windowsHide: true,
        cwd: path.dirname(executable),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const chunks = [];
      let bytes = 0;
      let stderr = "";
      const timer = setTimeout(() => child.kill(), 90_000);
      child.stdout.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > 3 * 1024 * 1024) child.kill();
        else chunks.push(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr = `${stderr}${chunk}`.slice(-3000);
      });
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (code !== 0 || !bytes) reject(new Error(stderr || "Could not create a media preview."));
        else resolve({ buffer: Buffer.concat(chunks) });
      });
    });
    return `data:${mode === "audio" ? "image/png" : "image/jpeg"};base64,${buffer.toString("base64")}`;
  }

  async function createThumbnailNow(sourceId) {
    const source = sourceFiles.get(sourceId);
    if (!source) return null;
    try {
      const executable = await ffmpegPath();
      const info = await getMediaInfo(source);
      if (info.hasVideo) return await captureImage(executable, source.path, "video");
      if (info.hasAudio) return await captureImage(executable, source.path, "audio");
      return null;
    } catch {
      return null;
    }
  }

  function drainThumbnailQueue() {
    while (jobs.size === 0 && activeThumbnailJobs < 1 && thumbnailQueue.length) {
      const task = thumbnailQueue.shift();
      if (!task) continue;
      activeThumbnailJobs += 1;
      void task
        .create()
        .then((preview) => {
          if (preview) {
            task.cache.set(task.key, preview);
            if (task.cache.size > 250) task.cache.delete(task.cache.keys().next().value);
          }
          task.resolve(preview);
        })
        .catch(() => task.resolve(null))
        .finally(() => {
          activeThumbnailJobs = Math.max(0, activeThumbnailJobs - 1);
          task.pending.delete(task.key);
          drainThumbnailQueue();
        });
    }
  }

  function queueThumbnail({ key, cache, pending, create }) {
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    const existing = pending.get(key);
    if (existing) return existing;
    if (thumbnailQueue.length >= 250) return Promise.resolve(null);
    let resolveTask;
    const promise = new Promise((resolve) => {
      resolveTask = resolve;
    });
    pending.set(key, promise);
    thumbnailQueue.push({ key, cache, pending, create, resolve: resolveTask });
    drainThumbnailQueue();
    return promise;
  }

  function createThumbnail(sourceId) {
    if (!sourceFiles.has(sourceId))
      return Promise.reject(
        new Error("This source file is no longer registered. Add it to the queue again."),
      );
    return queueThumbnail({
      key: sourceId,
      cache: thumbnailCache,
      pending: pendingThumbnails,
      create: () => createThumbnailNow(sourceId),
    });
  }

  async function ensureOutputDirectory() {
    await fs.mkdir(outputDirectory, { recursive: true });
    if (!outputDirectoryPrepared) {
      outputDirectoryPrepared = true;
      const stagingRoot = path.join(outputDirectory, ".anytoany-staging");
      const entries = await fs.readdir(stagingRoot, { withFileTypes: true }).catch(() => []);
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const entryPath = path.join(stagingRoot, entry.name);
        const info = await fs.stat(entryPath).catch(() => null);
        if (info && info.mtimeMs < cutoff) {
          await fs.rm(entryPath, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    }
    return outputDirectory;
  }

  async function ensureDiskSpace(directory, sourceBytes) {
    try {
      const info = await fs.statfs(directory);
      const freeBytes = Number(info.bavail) * Number(info.bsize);
      const reserveBytes = Math.max(
        1024 ** 3,
        Math.min(100 * 1024 ** 3, Math.ceil(sourceBytes * 1.25)),
      );
      if (Number.isFinite(freeBytes) && freeBytes < reserveBytes) {
        throw new Error(
          `Not enough free disk space. Keep at least ${formatBytes(reserveBytes)} available before converting this file.`,
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Not enough free disk space"))
        throw error;
    }
  }

  async function uniqueOutputPath(directory, fileName) {
    const extension = path.extname(fileName);
    const stem = path.basename(fileName, extension);
    let candidate = path.join(directory, fileName);
    let suffix = 2;
    while (true) {
      try {
        await fs.access(candidate);
        candidate = path.join(directory, `${stem} (${suffix++})${extension}`);
      } catch {
        return candidate;
      }
    }
  }

  async function convertMedia({ jobId, sourceId, targetId, options = {} }) {
    if (typeof jobId !== "string" || !/^[a-f0-9-]{20,64}$/i.test(jobId))
      throw new Error("The media job identifier is invalid.");
    if (jobs.has(jobId)) throw new Error("This media job is already running.");
    if (jobs.size)
      throw new Error(
        "Another native media conversion is already running. The desktop queue processes large media files one at a time to protect system memory.",
      );
    const source = sourceFiles.get(sourceId);
    if (!source)
      throw new Error("This source file is no longer registered. Add it to the queue again.");
    const job = {
      child: null,
      cancelled: false,
      sourceId,
      stagedOutput: null,
      finalPath: null,
      stagingDirectory: null,
    };
    jobs.set(jobId, job);
    try {
      const target = mediaOutput(targetId);
      const currentSourceInfo = await fs.stat(source.path);
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      if (
        !currentSourceInfo.isFile() ||
        currentSourceInfo.size !== source.size ||
        currentSourceInfo.mtimeMs !== source.modifiedAt
      ) {
        throw new Error(
          "The source file changed after it was added to the queue. Add it again before converting.",
        );
      }
      const executable = await ffmpegPath();
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const encoders = await getEncoders();
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const info = await getMediaInfo(source, job);
      job.child = null;
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      if (targetId.startsWith("video-") && !info.hasVideo)
        throw new Error("This file does not contain a video stream.");
      if (
        (targetId.startsWith("audio-") || targetId.startsWith("extract-audio-")) &&
        !info.hasAudio
      )
        throw new Error("This file does not contain an audio stream.");
      if (targetId.startsWith("extract-subtitle-") && !info.hasSubtitle)
        throw new Error("This file does not contain an embedded subtitle stream.");
      const extension = extensionForTarget(targetId, target);
      const fileName = `${safeStem(source.name)}.${extension}`;
      const directory = await ensureOutputDirectory();
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      await ensureDiskSpace(directory, source.size);
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      job.finalPath = await uniqueOutputPath(directory, fileName);
      job.stagingDirectory = path.join(directory, ".anytoany-staging", jobId);
      await fs.mkdir(job.stagingDirectory, { recursive: true });
      job.stagedOutput = path.join(job.stagingDirectory, fileName);
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      let args;
      if (targetId === "video-frames") {
        const framePattern = path.join(job.stagingDirectory, "frame-%04d.jpg");
        args = [
          "-hide_banner",
          "-nostdin",
          "-threads",
          "2",
          "-progress",
          "pipe:1",
          "-nostats",
          "-i",
          source.path,
          "-map",
          "0:v:0",
          "-an",
          "-vf",
          `fps=1,scale=${Number(options.width) || 1280}:${Number(options.height) || -2}:force_original_aspect_ratio=decrease`,
          "-frames:v",
          "240",
          framePattern,
        ];
        await runProgressProcess(executable, args, {
          cwd: path.dirname(executable),
          durationSeconds: info.durationSeconds,
          cancelled: () => job.cancelled,
          onSpawn: (child) => {
            job.child = child;
          },
          onProgress: (progress) => sendProgress({ jobId, ...progress }),
        });
        job.child = null;
        if (job.cancelled)
          throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
        const names = (await fs.readdir(job.stagingDirectory))
          .filter((name) => /^frame-\d{4}\.jpg$/i.test(name))
          .sort();
        if (!names.length) throw new Error("FFmpeg did not extract any video frames.");
        const framePaths = names.map((name) => path.join(job.stagingDirectory, name));
        await writeStoredZip(framePaths, job.stagedOutput);
      } else {
        const template = createArguments(targetId, options, encoders);
        args = template.map((argument) => {
          if (argument === "INPUT") return source.path;
          if (argument === "OUTPUT") return job.stagedOutput;
          if (argument === "OUTPUT_PATTERN")
            return path.join(job.stagingDirectory, "frame-%04d.jpg");
          return argument;
        });
        if (options.metadata === "preserve") args.splice(args.length - 1, 0, "-map_metadata", "0");
        else args.splice(args.length - 1, 0, "-map_metadata", "-1");
        if (
          (targetId.startsWith("audio-") || targetId.startsWith("extract-audio-")) &&
          targetId !== "audio-waveform"
        ) {
          const bitrateIndex = args.indexOf("-b:a");
          if (bitrateIndex >= 0) args[bitrateIndex + 1] = bitrateForQuality(options.quality);
        }
        args.splice(args.length - 1, 0, "-y", "-progress", "pipe:1", "-nostats");
        await runProgressProcess(executable, args, {
          cwd: path.dirname(executable),
          durationSeconds: info.durationSeconds,
          cancelled: () => job.cancelled,
          onSpawn: (child) => {
            job.child = child;
          },
          onProgress: (progress) => sendProgress({ jobId, ...progress }),
        });
        job.child = null;
      }
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const outputInfo = await fs.stat(job.stagedOutput);
      if (!outputInfo.isFile() || outputInfo.size <= 0)
        throw new Error("FFmpeg did not create a valid output file.");
      await fs.rename(job.stagedOutput, job.finalPath);
      if (job.cancelled) {
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      const outputId = crypto.randomUUID();
      outputFiles.set(outputId, { path: job.finalPath, mimeType: mimeForTarget(targetId, target) });
      if (outputFiles.size > 50_000) {
        const oldestOutputId = outputFiles.keys().next().value;
        outputFiles.delete(oldestOutputId);
        outputThumbnailCache.delete(oldestOutputId);
      }
      sendProgress({
        jobId,
        currentSeconds: info.durationSeconds,
        durationSeconds: info.durationSeconds,
        percent: 100,
        phase: "complete",
      });
      return {
        outputId,
        fileName: path.basename(job.finalPath),
        mimeType: mimeForTarget(targetId, target),
        sourceBytes: source.size,
        outputBytes: outputInfo.size,
        previewDataUrl: null,
        outputDirectoryLabel: "Downloads\\AnyToAny",
      };
    } catch (error) {
      if (job.stagedOutput) await fs.rm(job.stagedOutput, { force: true }).catch(() => undefined);
      if (job.finalPath && job.cancelled)
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
      if (job.cancelled && error?.code !== "CANCELLED") {
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      throw error;
    } finally {
      jobs.delete(jobId);
      if (job.stagingDirectory)
        await fs.rm(job.stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
      drainThumbnailQueue();
    }
  }

  async function convertPdfDocument({ jobId, sourceId, targetId }) {
    if (typeof jobId !== "string" || !/^[a-f0-9-]{20,64}$/i.test(jobId))
      throw new Error("The document job identifier is invalid.");
    if (jobs.has(jobId)) throw new Error("This document job is already running.");
    if (jobs.size)
      throw new Error(
        "Another native conversion is already running. AnyToAny processes large desktop conversions one at a time to protect system memory.",
      );
    const source = sourceFiles.get(sourceId);
    if (!source)
      throw new Error("This source file is no longer registered. Add it to the queue again.");
    const targets = new Map([
      [
        "pdf-docx",
        {
          extension: "docx",
          filter: "MS Word 2007 XML",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      ],
      ["pdf-doc", { extension: "doc", filter: "MS Word 97", mimeType: "application/msword" }],
    ]);
    const target = targets.get(targetId);
    if (!target) throw new Error(`Unsupported PDF document target: ${targetId}`);
    if (path.extname(source.name).toLowerCase() !== ".pdf")
      throw new Error("PDF to Word conversion accepts PDF files only.");
    const job = {
      child: null,
      cancelled: false,
      sourceId,
      stagedOutput: null,
      finalPath: null,
      stagingDirectory: null,
      profileDirectory: null,
    };
    jobs.set(jobId, job);
    try {
      const currentSourceInfo = await fs.stat(source.path);
      if (
        !currentSourceInfo.isFile() ||
        currentSourceInfo.size !== source.size ||
        currentSourceInfo.mtimeMs !== source.modifiedAt
      ) {
        throw new Error(
          "The source PDF changed after it was added to the queue. Add it again before converting.",
        );
      }
      if (currentSourceInfo.size > 512 * 1024 * 1024) {
        throw new Error(
          "PDF to Word conversion is limited to source PDFs up to 512 MB. Split larger documents and convert the parts separately.",
        );
      }
      const handle = await fs.open(source.path, "r");
      const signature = Buffer.alloc(8);
      try {
        const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
        if (bytesRead < 5 || signature.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new Error("This file does not contain a valid PDF signature.");
        }
      } finally {
        await handle.close();
      }
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const executable = await libreOfficePath();
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const directory = await ensureOutputDirectory();
      await ensureDiskSpace(directory, source.size);
      const stem = safeStem(source.name);
      const fileName = `${stem}.${target.extension}`;
      job.finalPath = await uniqueOutputPath(directory, fileName);
      job.stagingDirectory = path.join(directory, ".anytoany-staging", jobId);
      job.profileDirectory = await libreOfficeProfileDirectory();
      job.stagedOutput = path.join(job.stagingDirectory, fileName);
      await fs.mkdir(job.stagingDirectory, { recursive: true });
      sendProgress({
        jobId,
        currentSeconds: 0,
        durationSeconds: 1,
        percent: 2,
        phase: "opening-pdf",
      });
      sendProgress({
        jobId,
        currentSeconds: 0,
        durationSeconds: 1,
        percent: 5,
        phase: "starting-libreoffice",
        elapsedSeconds: 0,
      });
      const profileUrl = pathToFileURL(job.profileDirectory).href;
      const conversionStartedAt = Date.now();
      const progressHeartbeat = setInterval(() => {
        const elapsedSeconds = Math.floor((Date.now() - conversionStartedAt) / 1000);
        sendProgress({
          jobId,
          currentSeconds: 0,
          durationSeconds: 0,
          percent: 5,
          phase: "reconstructing-word-layout",
          elapsedSeconds,
        });
      }, 3000);
      try {
        await runCapture(
          executable,
          [
            "--headless",
            "--invisible",
            "--nologo",
            "--nodefault",
            "--norestore",
            "--nolockcheck",
            `-env:UserInstallation=${profileUrl}`,
            "--infilter=writer_pdf_import",
            "--convert-to",
            `${target.extension}:${target.filter}`,
            "--outdir",
            job.stagingDirectory,
            source.path,
          ],
          {
            timeoutMs: 30 * 60 * 1000,
            maxBytes: 8 * 1024 * 1024,
            cwd: path.dirname(executable),
            onSpawn: (child) => {
              job.child = child;
            },
            cancelled: () => job.cancelled,
          },
        );
      } finally {
        clearInterval(progressHeartbeat);
      }
      job.child = null;
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const outputInfo = await fs.stat(job.stagedOutput).catch(() => null);
      if (
        !outputInfo?.isFile() ||
        outputInfo.size <= 0 ||
        outputInfo.size > 2 * 1024 * 1024 * 1024
      ) {
        throw new Error(
          "LibreOffice did not create a valid Word document. The PDF may be encrypted, damaged or unsupported.",
        );
      }
      await fs.rename(job.stagedOutput, job.finalPath);
      if (job.cancelled) {
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      const outputId = crypto.randomUUID();
      outputFiles.set(outputId, { path: job.finalPath, mimeType: target.mimeType });
      if (outputFiles.size > 50_000) {
        const oldestOutputId = outputFiles.keys().next().value;
        outputFiles.delete(oldestOutputId);
        outputThumbnailCache.delete(oldestOutputId);
      }
      sendProgress({
        jobId,
        currentSeconds: 1,
        durationSeconds: 1,
        percent: 100,
        phase: "complete",
      });
      return {
        outputId,
        fileName: path.basename(job.finalPath),
        mimeType: target.mimeType,
        sourceBytes: source.size,
        outputBytes: outputInfo.size,
        previewDataUrl: null,
        outputDirectoryLabel: "Downloads\\AnyToAny",
      };
    } catch (error) {
      if (job.stagedOutput) await fs.rm(job.stagedOutput, { force: true }).catch(() => undefined);
      if (job.finalPath && job.cancelled)
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
      if (job.cancelled && error?.code !== "CANCELLED") {
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      throw error;
    } finally {
      jobs.delete(jobId);
      if (job.stagingDirectory)
        await fs.rm(job.stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
      drainThumbnailQueue();
    }
  }

  async function convertPdfOcrDocument({ jobId, sourceId, text }) {
    if (typeof jobId !== "string" || !/^[a-f0-9-]{20,64}$/i.test(jobId))
      throw new Error("The document job identifier is invalid.");
    if (jobs.has(jobId)) throw new Error("This document job is already running.");
    if (jobs.size)
      throw new Error(
        "Another native conversion is already running. AnyToAny processes large desktop conversions one at a time to protect system memory.",
      );
    const source = sourceFiles.get(sourceId);
    if (!source)
      throw new Error("This source file is no longer registered. Add it to the queue again.");
    if (path.extname(source.name).toLowerCase() !== ".pdf")
      throw new Error("Scanned PDF OCR to Word accepts PDF files only.");
    if (typeof text !== "string" || !text.trim())
      throw new Error("OCR did not recognise any text in this PDF.");
    const recognisedBody = text.replace(/^Page \d+ \(confidence \d+%\)\s*$/gm, "").trim();
    if (!recognisedBody) throw new Error("OCR did not recognise readable text in this PDF.");
    if (Buffer.byteLength(text, "utf8") > 16 * 1024 * 1024)
      throw new Error("The recognised OCR text exceeds the 16 MB document safety limit.");
    const job = {
      child: null,
      cancelled: false,
      sourceId,
      stagedOutput: null,
      finalPath: null,
      stagingDirectory: null,
      profileDirectory: null,
    };
    jobs.set(jobId, job);
    try {
      const currentSourceInfo = await fs.stat(source.path);
      if (
        !currentSourceInfo.isFile() ||
        currentSourceInfo.size !== source.size ||
        currentSourceInfo.mtimeMs !== source.modifiedAt
      ) {
        throw new Error(
          "The source PDF changed after it was added to the queue. Add it again before converting.",
        );
      }
      if (currentSourceInfo.size > 75 * 1024 * 1024) {
        throw new Error(
          "Browser-assisted OCR to Word is limited to PDF files up to 75 MB. Use the selectable-text PDF to Word route for larger files where available.",
        );
      }
      const handle = await fs.open(source.path, "r");
      const signature = Buffer.alloc(8);
      try {
        const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
        if (bytesRead < 5 || signature.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new Error("This file does not contain a valid PDF signature.");
        }
      } finally {
        await handle.close();
      }
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const executable = await libreOfficePath();
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const directory = await ensureOutputDirectory();
      await ensureDiskSpace(directory, source.size);
      const stem = safeStem(source.name);
      const fileName = `${stem}-ocr.docx`;
      job.finalPath = await uniqueOutputPath(directory, fileName);
      job.stagingDirectory = path.join(directory, ".anytoany-staging", jobId);
      job.profileDirectory = await libreOfficeProfileDirectory();
      await fs.mkdir(job.stagingDirectory, { recursive: true });
      const htmlPath = path.join(job.stagingDirectory, "recognised-text.html");
      job.stagedOutput = path.join(job.stagingDirectory, fileName);
      const escapeHtml = (value) =>
        value.replace(
          /[&<>"']/g,
          (character) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[character],
        );
      const pageParts = text
        .split(/(?=^Page \d+ \(confidence \d+%\)\s*$)/m)
        .filter((part) => part.trim());
      const pageSections = (pageParts.length ? pageParts : [text])
        .map((pageText, index) => {
          const content = pageText.replace(/^Page \d+ \(confidence \d+%\)\s*\r?\n?/, "");
          const lines = content
            .split(/\r?\n/)
            .map((line, lineIndex) => {
              const pageBreak =
                index > 0 && lineIndex === 0 ? ' style="page-break-before: always"' : "";
              return `<p${pageBreak}>${line ? escapeHtml(line) : "&nbsp;"}</p>`;
            })
            .join("");
          return lines;
        })
        .join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>OCR document</title><style>body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.45}p{margin:0 0 7pt;white-space:pre-wrap}section{page-break-inside:auto}</style></head><body>${pageSections}</body></html>`;
      await fs.writeFile(htmlPath, html, { encoding: "utf8", flag: "wx" });
      sendProgress({
        jobId,
        currentSeconds: 0,
        durationSeconds: 1,
        percent: 5,
        phase: "preparing-ocr-document",
      });
      const profileUrl = pathToFileURL(job.profileDirectory).href;
      await runCapture(
        executable,
        [
          "--headless",
          "--invisible",
          "--nologo",
          "--nodefault",
          "--norestore",
          "--nolockcheck",
          `-env:UserInstallation=${profileUrl}`,
          "--convert-to",
          "docx:MS Word 2007 XML",
          "--outdir",
          job.stagingDirectory,
          htmlPath,
        ],
        {
          timeoutMs: 30 * 60 * 1000,
          maxBytes: 8 * 1024 * 1024,
          cwd: path.dirname(executable),
          onSpawn: (child) => {
            job.child = child;
          },
          cancelled: () => job.cancelled,
        },
      );
      job.child = null;
      if (job.cancelled)
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      const htmlOutputPath = path.join(job.stagingDirectory, "recognised-text.docx");
      const outputInfo = await fs.stat(htmlOutputPath).catch(() => null);
      if (
        !outputInfo?.isFile() ||
        outputInfo.size <= 0 ||
        outputInfo.size > 2 * 1024 * 1024 * 1024
      ) {
        throw new Error("LibreOffice did not create a valid OCR Word document.");
      }
      await fs.rename(htmlOutputPath, job.finalPath);
      if (job.cancelled) {
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      const outputId = crypto.randomUUID();
      const mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      outputFiles.set(outputId, { path: job.finalPath, mimeType });
      if (outputFiles.size > 50_000) {
        const oldestOutputId = outputFiles.keys().next().value;
        outputFiles.delete(oldestOutputId);
        outputThumbnailCache.delete(oldestOutputId);
      }
      sendProgress({
        jobId,
        currentSeconds: 1,
        durationSeconds: 1,
        percent: 100,
        phase: "complete",
      });
      return {
        outputId,
        fileName: path.basename(job.finalPath),
        mimeType,
        sourceBytes: source.size,
        outputBytes: outputInfo.size,
        previewDataUrl: null,
        outputDirectoryLabel: "Downloads\\AnyToAny",
      };
    } catch (error) {
      if (job.stagedOutput) await fs.rm(job.stagedOutput, { force: true }).catch(() => undefined);
      if (job.finalPath && job.cancelled)
        await fs.rm(job.finalPath, { force: true }).catch(() => undefined);
      if (job.cancelled && error?.code !== "CANCELLED") {
        throw Object.assign(new Error("Conversion cancelled."), { code: "CANCELLED" });
      }
      throw error;
    } finally {
      jobs.delete(jobId);
      if (job.stagingDirectory)
        await fs.rm(job.stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
      drainThumbnailQueue();
    }
  }

  async function cancelMedia(jobId) {
    const job = jobs.get(jobId);
    if (!job) return false;
    job.cancelled = true;
    terminateProcess(job.child);
    return true;
  }

  async function createOutputThumbnailNow(outputId) {
    const output = outputFiles.get(outputId);
    if (!output) return null;
    try {
      const executable = await ffmpegPath();
      if (output.mimeType.startsWith("video/"))
        return await captureImage(executable, output.path, "video");
      if (output.mimeType.startsWith("audio/"))
        return await captureImage(executable, output.path, "audio");
      if (output.mimeType.startsWith("image/"))
        return await captureImage(executable, output.path, "image");
      return null;
    } catch {
      return null;
    }
  }

  function createOutputThumbnail(outputId) {
    if (!outputFiles.has(outputId))
      return Promise.reject(
        new Error("This converted output is no longer available in the current session."),
      );
    return queueThumbnail({
      key: outputId,
      cache: outputThumbnailCache,
      pending: pendingOutputThumbnails,
      create: () => createOutputThumbnailNow(outputId),
    });
  }

  async function revealOutput(outputId) {
    const output = outputFiles.get(outputId);
    if (!output)
      throw new Error("This converted output is no longer available in the current session.");
    await shell.showItemInFolder(output.path);
    return true;
  }

  async function revealOutputFolder() {
    await ensureOutputDirectory();
    const error = await shell.openPath(outputDirectory);
    if (error) throw new Error(error);
    return true;
  }

  function dispose() {
    for (const job of jobs.values()) {
      job.cancelled = true;
      terminateProcess(job.child);
    }
    sourceFiles.clear();
    outputFiles.clear();
    thumbnailCache.clear();
    outputThumbnailCache.clear();
    pendingThumbnails.clear();
    pendingOutputThumbnails.clear();
    for (const task of thumbnailQueue.splice(0)) {
      task.pending.delete(task.key);
      task.resolve(null);
    }
    jobs.clear();
  }

  return {
    registerFile,
    unregisterFile,
    createThumbnail,
    convertMedia,
    convertPdfDocument,
    convertPdfOcrDocument,
    hasPdfDocumentEngine,
    cancelMedia,
    revealOutput,
    createOutputThumbnail,
    revealOutputFolder,
    dispose,
  };
}

module.exports = { createMediaService };
