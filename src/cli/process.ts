import { execFile } from "node:child_process";

export interface ProcessResult {
  stdout: string;
  stderr: string;
}

export function runLocal(
  executable: string,
  args: string[],
  timeoutMs = 60 * 60 * 1000,
  maxBuffer = 32 * 1024 * 1024,
  cwd?: string,
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer,
        encoding: "utf8",
        ...(cwd ? { cwd } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message).trim();
          const wrapped = new Error(`${executable} failed: ${detail || error.message}`);
          Object.assign(wrapped, { cause: error });
          reject(wrapped);
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

export async function findExecutable(
  candidates: string[],
  versionArgs: string[] = ["--version"],
): Promise<{ path: string; version: string } | null> {
  for (const candidate of candidates) {
    try {
      const result = await runLocal(candidate, versionArgs, 10_000, 2 * 1024 * 1024);
      const version =
        `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/).find(Boolean) ?? "Available";
      return { path: candidate, version: version.slice(0, 240) };
    } catch (error) {
      if (
        error instanceof Error &&
        !/ENOENT|not recognized|cannot find the file/i.test(error.message)
      ) {
        const match =
          error.message.split(" failed: ")[1] ?? "Available (version query returned non-zero)";
        return { path: candidate, version: match.slice(0, 240) };
      }
    }
  }
  return null;
}

export async function requireExecutable(
  candidates: string[],
  friendlyName: string,
  versionArgs?: string[],
): Promise<string> {
  const found = await findExecutable(candidates, versionArgs);
  if (!found) {
    throw new Error(
      `${friendlyName} was not found. Install it and ensure its executable is available on PATH. Run "npm run cli -- engines" to see all optional engines.`,
    );
  }
  return found.path;
}
