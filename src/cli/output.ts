import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, open, rename, rm } from "node:fs/promises";
import path from "node:path";

export async function createOutputStagingDirectory(outputDirectory: string): Promise<string> {
  const directory = path.resolve(outputDirectory);
  await mkdir(directory, { recursive: true });
  return mkdtemp(path.join(directory, ".anytoany-stage-"));
}

export async function commitStagedOutput(
  stagedPath: string,
  destination: string,
  overwrite: boolean,
): Promise<number> {
  const stagedInfo = await lstat(stagedPath);
  if (!stagedInfo.isFile() || stagedInfo.isSymbolicLink() || stagedInfo.size <= 0)
    throw new Error("The conversion engine did not produce a non-empty output file.");
  await mkdir(path.dirname(destination), { recursive: true });

  let destinationInfo: Awaited<ReturnType<typeof lstat>> | null = null;
  try {
    destinationInfo = await lstat(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  if (destinationInfo && !overwrite)
    throw new Error(`Output already exists: ${destination}. Use --overwrite to replace it.`);
  if (destinationInfo && (destinationInfo.isSymbolicLink() || !destinationInfo.isFile()))
    throw new Error("The output path must be a regular file, not a symbolic link or directory.");

  if (!overwrite) {
    try {
      await link(stagedPath, destination);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST")
        throw new Error(`Output already exists: ${destination}. Use --overwrite to replace it.`);
      if (!["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(code ?? "")) throw error;
      const sourceHandle = await open(stagedPath, "r");
      let destinationHandle: Awaited<ReturnType<typeof open>> | null = null;
      try {
        destinationHandle = await open(destination, "wx", stagedInfo.mode & 0o777);
        const buffer = Buffer.allocUnsafe(1024 * 1024);
        let position = 0;
        while (true) {
          const readResult = await sourceHandle.read(buffer, 0, buffer.length, position);
          if (readResult.bytesRead === 0) break;
          let written = 0;
          while (written < readResult.bytesRead) {
            const writeResult = await destinationHandle.write(
              buffer,
              written,
              readResult.bytesRead - written,
              position + written,
            );
            if (writeResult.bytesWritten <= 0)
              throw new Error("The output file could not be written completely.");
            written += writeResult.bytesWritten;
          }
          position += readResult.bytesRead;
        }
        await destinationHandle.sync();
      } catch (copyError) {
        if (destinationHandle) {
          await destinationHandle.close().catch(() => undefined);
          destinationHandle = null;
          await rm(destination, { force: true }).catch(() => undefined);
        }
        throw copyError;
      } finally {
        await sourceHandle.close().catch(() => undefined);
        await destinationHandle?.close().catch(() => undefined);
      }
    }
    await rm(stagedPath, { force: true }).catch(() => undefined);
    return stagedInfo.size;
  }

  const backupPath = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${randomUUID()}.backup`,
  );
  let backedUp = false;
  if (destinationInfo) {
    await rename(destination, backupPath);
    backedUp = true;
  }
  try {
    await rename(stagedPath, destination);
  } catch (error) {
    if (backedUp) {
      try {
        await rename(backupPath, destination);
      } catch (restoreError) {
        const originalMessage = error instanceof Error ? error.message : String(error);
        const restoreMessage =
          restoreError instanceof Error ? restoreError.message : String(restoreError);
        throw new Error(
          `The new output could not be committed (${originalMessage}), and the previous output could not be restored automatically. ` +
            `The original file remains at ${backupPath}. Restore error: ${restoreMessage}`,
        );
      }
    }
    throw error;
  }
  if (backedUp) await rm(backupPath, { force: true }).catch(() => undefined);
  return stagedInfo.size;
}

export function reserveBatchOutputPath(
  outputDirectory: string,
  fileName: string,
  reservedPaths: Set<string>,
): string {
  const parsed = path.parse(fileName);
  const directory = path.resolve(outputDirectory);
  let candidate = path.join(directory, fileName);
  let suffix = 2;
  while (reservedPaths.has(path.resolve(candidate).toLocaleLowerCase("en-US"))) {
    candidate = path.join(directory, `${parsed.name} (${suffix})${parsed.ext}`);
    suffix += 1;
  }
  reservedPaths.add(path.resolve(candidate).toLocaleLowerCase("en-US"));
  return candidate;
}
