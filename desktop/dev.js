import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { createServer } from "vite";
import { DEVELOPMENT_CONTENT_SECURITY_POLICY } from "./content-security-policy.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({
  configFile: path.join(projectRoot, "vite.config.ts"),
  root: projectRoot,
  mode: "desktop",
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    headers: {
      "Content-Security-Policy": DEVELOPMENT_CONTENT_SECURITY_POLICY,
    },
  },
});

await server.listen();

const electronProcess = spawn(electronPath, [projectRoot], {
  cwd: projectRoot,
  env: {
    ...process.env,
    ANYTOANY_DEV_SERVER_URL: "http://127.0.0.1:5173",
  },
  stdio: "inherit",
});

let stopping = false;

async function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  if (!electronProcess.killed) electronProcess.kill();
  await server.close();
  if (typeof exitCode === "number") process.exitCode = exitCode;
}

electronProcess.on("error", async () => {
  await stop(1);
});

electronProcess.on("exit", async (code, signal) => {
  await stop(code ?? (signal ? 1 : 0));
});

process.on("SIGINT", () => {
  void stop(0);
});

process.on("SIGTERM", () => {
  void stop(0);
});
