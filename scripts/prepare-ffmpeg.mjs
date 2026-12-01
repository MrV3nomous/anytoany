import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(projectRoot, "build", "ffmpeg");
const assetName = "ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip";
const releaseApi = "https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases/tags/latest";

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
      env: process.env,
    });
    const stdout = [];
    const stderr = [];
    if (options.capture) {
      child.stdout.on("data", (chunk) => stdout.push(chunk));
      child.stderr.on("data", (chunk) => stderr.push(chunk));
    }
    child.once("error", reject);
    child.once("close", (code) => {
      const result = {
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      if (code === 0) resolve(result);
      else reject(new Error(`${command} exited with code ${code}. ${result.stderr.trim()}`));
    });
  });
}

async function download(url, destination) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/octet-stream",
      "User-Agent": "AnyToAny-Windows-Packaging",
    },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`FFmpeg download failed with HTTP ${response.status}.`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination, { flags: "wx" }));
}

async function findBinDirectory(root) {
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    const entries = await fs.readdir(current, { withFileTypes: true });
    const names = new Set(
      entries.filter((entry) => entry.isFile()).map((entry) => entry.name.toLowerCase()),
    );
    if (names.has("ffmpeg.exe") && names.has("ffprobe.exe")) return current;
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(path.join(current, entry.name));
    }
  }
  throw new Error(
    "The downloaded FFmpeg archive does not contain ffmpeg.exe and ffprobe.exe in the same directory.",
  );
}

function getChecksum(contents, name) {
  for (const line of contents.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match && path.basename(match[2].trim()) === name) return match[1].toLowerCase();
  }
  throw new Error(`No SHA-256 entry for ${name} was found in checksums.sha256.`);
}

async function main() {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error(
      "The bundled FFmpeg package is currently prepared only on Windows x64. Run this command from the Windows release machine.",
    );
  }

  const existing = path.join(outputDirectory, "BUILD_INFO.txt");
  try {
    await fs.access(path.join(outputDirectory, "ffmpeg.exe"));
    await fs.access(path.join(outputDirectory, "ffprobe.exe"));
    await fs.access(existing);
    if (!process.argv.includes("--refresh")) {
      process.stdout.write(
        "Bundled FFmpeg is already prepared. Use --refresh to download the latest build.\n",
      );
      return;
    }
  } catch {
    await fs.rm(outputDirectory, { recursive: true, force: true });
  }

  const releaseResponse = await fetch(releaseApi, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "AnyToAny-Windows-Packaging" },
  });
  if (!releaseResponse.ok)
    throw new Error(`Could not read FFmpeg release metadata (HTTP ${releaseResponse.status}).`);
  const release = await releaseResponse.json();
  const archiveAsset = release.assets?.find((asset) => asset.name === assetName);
  const checksumAsset = release.assets?.find((asset) => asset.name === "checksums.sha256");
  if (!archiveAsset || !checksumAsset)
    throw new Error(
      "The latest FFmpeg release is missing the expected LGPL shared archive or checksum file.",
    );

  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "anytoany-ffmpeg-"));
  const archivePath = path.join(tempDirectory, assetName);
  const checksumPath = path.join(tempDirectory, "checksums.sha256");
  const extractedDirectory = path.join(tempDirectory, "extracted");
  await fs.mkdir(extractedDirectory, { recursive: true });
  try {
    process.stdout.write(`Downloading ${archiveAsset.name} from ${release.html_url}\n`);
    await download(archiveAsset.browser_download_url, archivePath);
    await download(checksumAsset.browser_download_url, checksumPath);
    const [archiveBytes, checksumText] = await Promise.all([
      fs.readFile(archivePath),
      fs.readFile(checksumPath, "utf8"),
    ]);
    const actualHash = createHash("sha256").update(archiveBytes).digest("hex");
    const expectedHash = getChecksum(checksumText, assetName);
    if (actualHash !== expectedHash)
      throw new Error("FFmpeg archive SHA-256 verification failed. The package was not installed.");

    try {
      await run("tar.exe", ["-xf", archivePath, "-C", extractedDirectory]);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (code === "ENOENT") {
        throw new Error(
          "Windows tar.exe was not found. Use a supported Windows 10/11 installation with the built-in tar utility, then rerun this preparation command.",
        );
      }
      throw new Error(
        `FFmpeg ZIP extraction failed with Windows tar.exe: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const binDirectory = await findBinDirectory(extractedDirectory);
    await fs.rm(outputDirectory, { recursive: true, force: true });
    await fs.mkdir(outputDirectory, { recursive: true });
    const binaries = await fs.readdir(binDirectory, { withFileTypes: true });
    for (const entry of binaries) {
      if (entry.isFile() && /\.(?:exe|dll)$/i.test(entry.name)) {
        await fs.copyFile(
          path.join(binDirectory, entry.name),
          path.join(outputDirectory, entry.name),
        );
      }
    }

    const ffmpeg = path.join(outputDirectory, "ffmpeg.exe");
    const ffprobe = path.join(outputDirectory, "ffprobe.exe");
    const [version, buildConfiguration, probeVersion] = await Promise.all([
      run(ffmpeg, ["-version"], { capture: true }),
      run(ffmpeg, ["-buildconf"], { capture: true }),
      run(ffprobe, ["-version"], { capture: true }),
    ]);
    const configuration = `${buildConfiguration.stdout}\n${buildConfiguration.stderr}`;
    if (/--enable-gpl|--enable-nonfree/i.test(configuration)) {
      throw new Error(
        "The selected FFmpeg binary reports GPL or nonfree build flags. The package was not accepted.",
      );
    }
    const details = [
      "AnyToAny bundled FFmpeg runtime",
      `Repository: ${release.html_url}`,
      `Release tag: ${release.tag_name}`,
      `Release commit: ${release.target_commitish}`,
      `Archive: ${assetName}`,
      `Archive SHA-256: ${actualHash}`,
      `Archive bytes: ${archiveBytes.length}`,
      "Variant: Windows x64, FFmpeg 9.1, LGPL shared",
      "GPL/nonfree configure flags: not detected",
      "",
      version.stdout.trim(),
      probeVersion.stdout.trim(),
      "",
      configuration.trim(),
      "",
      "This manifest identifies the runtime included in this package. See licenses/FFMPEG-DISTRIBUTION.md for notices and corresponding source information.",
    ].join("\n");
    await fs.writeFile(existing, `${details}\n`, "utf8");
    process.stdout.write(
      `FFmpeg ${version.stdout.split(/\r?\n/)[0]} prepared and verified in build/ffmpeg.\n`,
    );
  } catch (error) {
    await fs.rm(outputDirectory, { recursive: true, force: true });
    throw error;
  } finally {
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
