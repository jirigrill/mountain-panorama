import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import {
  appendDevLogRecord,
  DEFAULT_DEV_LOG_PATH,
  initDevLogFile,
  parseWorkerOutputLine,
} from "./dev-logs.ts";

const workerPort = process.env.WORKER_PORT ?? "8787";
const workerOrigin = `http://127.0.0.1:${workerPort}`;
const logPath = resolve(process.env.DEV_LOG_FILE ?? DEFAULT_DEV_LOG_PATH);

initDevLogFile(logPath);
process.stdout.write(`[dev] Logging worker + frontend events to ${logPath}\n`);

function attachWorkerStream(
  stream: NodeJS.ReadableStream | null,
  kind: "stdout" | "stderr",
  passthrough: NodeJS.WriteStream,
): void {
  if (stream === null) {
    return;
  }
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    passthrough.write(chunk);
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const record = parseWorkerOutputLine(line, kind);
      if (record !== null) {
        appendDevLogRecord(logPath, record);
      }
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      const record = parseWorkerOutputLine(buffer, kind);
      if (record !== null) {
        appendDevLogRecord(logPath, record);
      }
      buffer = "";
    }
  });
}

const wrangler: ChildProcess = spawn(
  "pnpm",
  ["exec", "wrangler", "dev", "--port", workerPort, "--ip", "127.0.0.1"],
  {
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
  },
);

attachWorkerStream(wrangler.stdout, "stdout", process.stdout);
attachWorkerStream(wrangler.stderr, "stderr", process.stderr);

const vite: ChildProcess = spawn("pnpm", ["exec", "vite"], {
  stdio: "inherit",
  env: {
    ...process.env,
    WORKER_ORIGIN: workerOrigin,
    DEV_LOG_FILE: logPath,
  },
});

let shuttingDown = false;

function shutdown(exitCode: number): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  wrangler.kill("SIGTERM");
  vite.kill("SIGTERM");
  process.exitCode = exitCode;
}

process.on("SIGINT", () => {
  shutdown(0);
});
process.on("SIGTERM", () => {
  shutdown(0);
});

wrangler.on("exit", (code) => {
  shutdown(code ?? 0);
});

vite.on("exit", (code) => {
  shutdown(code ?? 0);
});
