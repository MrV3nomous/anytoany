import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(projectRoot, "build", "libreoffice");
const version = "26.8.3";
const msiName = `LibreOffice_${version}_Win_x86-64.msi`;
const downloadUrl = `https://download.documentfoundation.org/libreoffice/stable/${version}/win/x86_64/${msiName}`;
const expectedSha256 = "0e6918c273eabbdbbd800ee0dacbbf130a14c13c2e4cec861b06dd59e015bf94";

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      windowsHide: true,
      stdio: "inherit",
      env: process.env,
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0 || code === 3010) resolve();
      else reject(new Error(`${command} exited with code ${code}.`));
    });
  });
}

async function download(url, destination) {
  const response = await fetch(url, {
    headers: { "User-Agent": "AnyToAny-Windows-Packaging" },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`LibreOffice download failed with HTTP ${response.status}.`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination, { flags: "wx" }));
}

async function checksum(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function findSoffice(root) {
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const executable = entries.find(
      (entry) => entry.isFile() && entry.name.toLowerCase() === "soffice.com",
    );
    if (executable) return path.join(directory, executable.name);
    for (const entry of entries) {
      if (entry.isDirectory()) pending.push(path.join(directory, entry.name));
    }
  }
  return null;
}

async function main() {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error(
      "The bundled LibreOffice runtime is prepared only on Windows x64. Run this command from the Windows release machine.",
    );
  }

  try {
    await fs.access(path.join(outputDirectory, "program", "soffice.com"));
    await fs.access(path.join(outputDirectory, "share", "registry"));
    await fs.access(path.join(outputDirectory, "BUILD_INFO.txt"));
    if (!process.argv.includes("--refresh")) {
      process.stdout.write(
        "Bundled LibreOffice is already prepared. Use --refresh to download the pinned release again.\n",
      );
      return;
    }
  } catch {
    await fs.rm(outputDirectory, { recursive: true, force: true });
  }

  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "anytoany-libreoffice-"));
  const msiPath = path.join(tempDirectory, msiName);
  const extractDirectory = path.join(tempDirectory, "admin-install");
  await fs.mkdir(extractDirectory, { recursive: true });
  try {
    process.stdout.write(
      `Downloading official LibreOffice ${version} Windows x64 MSI. The download is approximately 359 MB.\n`,
    );
    await download(downloadUrl, msiPath);
    const actualSha256 = await checksum(msiPath);
    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `LibreOffice MSI SHA-256 verification failed. Expected ${expectedSha256}, received ${actualSha256}.`,
      );
    }

    process.stdout.write("Extracting the verified LibreOffice runtime with Windows Installer.\n");
    await run("msiexec.exe", ["/a", msiPath, "/qn", "/norestart", `TARGETDIR=${extractDirectory}`]);

    const sofficePath = await findSoffice(extractDirectory);
    if (!sofficePath)
      throw new Error("The LibreOffice MSI extraction did not contain program/soffice.com.");
    const programDirectory = path.dirname(sofficePath);
    const libreOfficeRoot = path.dirname(programDirectory);
    const relativeProgram = path.relative(libreOfficeRoot, programDirectory).toLowerCase();
    if (relativeProgram !== "program") {
      throw new Error(`Unexpected LibreOffice installation layout: ${relativeProgram}.`);
    }
    await fs.access(path.join(libreOfficeRoot, "share", "registry"));

    await fs.rm(outputDirectory, { recursive: true, force: true });
    await fs.mkdir(path.dirname(outputDirectory), { recursive: true });
    await fs.cp(libreOfficeRoot, outputDirectory, { recursive: true, dereference: true });
    await fs.access(path.join(outputDirectory, "program", "soffice.com"));
    await fs.access(path.join(outputDirectory, "share", "registry"));
    await fs.writeFile(
      path.join(outputDirectory, "BUILD_INFO.txt"),
      [
        `LibreOffice version: ${version}`,
        "Architecture: Windows x64",
        `Official MSI: ${downloadUrl}`,
        `MSI SHA-256: ${expectedSha256}`,
        "PDF import filter: writer_pdf_import",
        "Redistribution: retain upstream licence notices and provide the corresponding source materials required by the applicable licences.",
        "Source: https://www.libreoffice.org/about-us/licenses/",
        "",
      ].join("\n"),
      "utf8",
    );
    process.stdout.write(
      `LibreOffice ${version} is ready at ${path.relative(projectRoot, outputDirectory)}.\n`,
    );
  } finally {
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
