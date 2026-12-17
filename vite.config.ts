import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import {
  appendDevLogRecord,
  DEFAULT_DEV_LOG_PATH,
  initDevLogFile,
  parseFrontendLogPayload,
  parseWorkerOutputLine,
  stripAnsi,
} from "./scripts/dev-logs.ts";

const DEV_LOG_ENDPOINT = "/__dev/logs";
const MAX_PAYLOAD_BYTES = 64 * 1024;
const WORKER_PORT = process.env.WORKER_PORT ?? "8787";
const WORKER_ORIGIN = process.env.WORKER_ORIGIN ?? `http://127.0.0.1:${WORKER_PORT}`;

function attachWorkerStream(
  stream: NodeJS.ReadableStream | null,
  kind: "stdout" | "stderr",
  logPath: string,
  onReady: () => void,
): void {
  if (stream === null) {
    return;
  }
  let buffer = "";
  stream.setEncoding("utf8");

  const handleLine = (rawLine: string): void => {
    if (stripAnsi(rawLine).includes("Ready on http://")) {
      onReady();
    }
    const record = parseWorkerOutputLine(rawLine, kind);
    if (record === null) {
      return;
    }
    appendDevLogRecord(logPath, record);
    if (record.level !== "info") {
      const detail = record.details === undefined ? "" : ` ${JSON.stringify(record.details)}`;
      process.stderr.write(`[worker:${record.level}] ${record.event}${detail}\n`);
    }
  };

  stream.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      handleLine(line);
    }
  });

  stream.on("end", () => {
    if (buffer.length > 0) {
      handleLine(buffer);
      buffer = "";
    }
  });
}

function startWorkerBackend(logPath: string): () => void {
  const wrangler: ChildProcess = spawn(
    "pnpm",
    ["exec", "wrangler", "dev", "--port", WORKER_PORT, "--ip", "127.0.0.1"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    },
  );

  let announcedReady = false;
  const onReady = (): void => {
    if (announcedReady) {
      return;
    }
    announcedReady = true;
    process.stdout.write(
      `[dev] Worker /api proxy ready — logs writing to ${logPath}\n`,
    );
  };

  attachWorkerStream(wrangler.stdout, "stdout", logPath, onReady);
  attachWorkerStream(wrangler.stderr, "stderr", logPath, onReady);

  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    wrangler.kill("SIGTERM");
  };
}

function devWorkerAndLogsPlugin(): Plugin {
  return {
    name: "mountain-panorama-dev-worker-and-logs",
    apply: "serve",
    configureServer(server) {
      const logPath = resolve(process.env.DEV_LOG_FILE ?? DEFAULT_DEV_LOG_PATH);
      initDevLogFile(logPath);

      const stopWorker =
        process.env.DISABLE_WORKER === "1"
          ? () => undefined
          : startWorkerBackend(logPath);

      server.httpServer?.once("close", stopWorker);
      process.once("exit", stopWorker);

      server.middlewares.use((req, res, next) => {
        if (req.url !== DEV_LOG_ENDPOINT || req.method !== "POST") {
          next();
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let overflow = false;

        req.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
          totalBytes += buf.length;
          if (totalBytes > MAX_PAYLOAD_BYTES) {
            overflow = true;
            return;
          }
          chunks.push(buf);
        });

        req.on("end", () => {
          if (overflow) {
            res.statusCode = 413;
            res.end();
            return;
          }
          const rawBody = Buffer.concat(chunks).toString("utf8");
          const record = parseFrontendLogPayload(rawBody);
          if (record === null) {
            res.statusCode = 400;
            res.end();
            return;
          }
          appendDevLogRecord(logPath, record);
          res.statusCode = 204;
          res.end();
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [devWorkerAndLogsPlugin()],
  server: {
    proxy: {
      "/api": {
        target: WORKER_ORIGIN,
        changeOrigin: false,
      },
    },
  },
});
