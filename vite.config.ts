import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import {
  appendDevLogRecord,
  DEFAULT_DEV_LOG_PATH,
  parseFrontendLogPayload,
} from "./scripts/dev-logs.ts";

const DEV_LOG_ENDPOINT = "/__dev/logs";
const MAX_PAYLOAD_BYTES = 64 * 1024;

function devLogSinkPlugin(): Plugin {
  return {
    name: "mountain-panorama-dev-log-sink",
    apply: "serve",
    configureServer(server) {
      const logPath = resolve(process.env.DEV_LOG_FILE ?? DEFAULT_DEV_LOG_PATH);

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
  plugins: [devLogSinkPlugin()],
  server: {
    proxy: {
      "/api": {
        target: process.env.WORKER_ORIGIN ?? "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
});
