import {
  appendFileSync,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_DEV_LOG_PATH = ".logs/dev.jsonl";
export const MAX_DEV_LOG_BYTES = 5 * 1024 * 1024;

export type DevLogSource = "frontend" | "worker";
export type DevLogLevel = "info" | "warn" | "error";

export interface DevLogRecord {
  ts: string;
  source: DevLogSource;
  level: DevLogLevel;
  event: string;
  details?: Readonly<Record<string, unknown>>;
}

// Matches ANSI CSI escape sequences emitted by Wrangler/esbuild terminals.
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

const WORKER_STRUCTURED_RE =
  /^(?:(▲\s+\[WARNING\]|✘\s+\[ERROR\]|\[wrangler:\w+\])\s+)?\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\]\s+\[worker\]\s+(\S+)(?:\s+([\s\S]+))?$/;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDetailsJson(raw: string): Readonly<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : { value: parsed };
  } catch {
    return { raw };
  }
}

function inferWorkerLevel(
  wranglerPrefix: string | undefined,
  stream: "stdout" | "stderr",
  event: string,
  details: Readonly<Record<string, unknown>> | undefined,
): DevLogLevel {
  if (wranglerPrefix?.includes("[ERROR]") === true) {
    return "error";
  }
  if (wranglerPrefix?.includes("[WARNING]") === true || stream === "stderr") {
    return "warn";
  }
  if (event === "chmi.fetch") {
    return "warn";
  }
  if (details !== undefined) {
    if (typeof details.status === "number" && details.status >= 400) {
      return "warn";
    }
    if (typeof details.error === "string") {
      return "warn";
    }
  }
  return "info";
}

/** Parses one line from `wrangler dev` stdout/stderr into a structured DevLogRecord, or null to skip noise. */
export function parseWorkerOutputLine(
  rawLine: string,
  stream: "stdout" | "stderr",
  nowMs: number = Date.now(),
): DevLogRecord | null {
  const line = stripAnsi(rawLine).trim();
  if (line.length === 0) {
    return null;
  }

  const structured = WORKER_STRUCTURED_RE.exec(line);
  if (structured !== null) {
    const wranglerPrefix = structured[1];
    const ts = structured[2];
    const event = structured[3];
    const detailsText = structured[4];
    if (ts !== undefined && event !== undefined) {
      const details =
        detailsText === undefined ? undefined : parseDetailsJson(detailsText);
      const level = inferWorkerLevel(wranglerPrefix, stream, event, details);
      return details === undefined
        ? { ts, source: "worker", level, event }
        : { ts, source: "worker", level, event, details };
    }
  }

  const ts = new Date(nowMs).toISOString();
  if (stream === "stderr") {
    return {
      ts,
      source: "worker",
      level: "error",
      event: "worker.stderr",
      details: { message: line },
    };
  }

  if (
    line.includes("[wrangler:err]") ||
    line.includes("✘ [ERROR]") ||
    /^(Uncaught|Error:|TypeError:|ReferenceError:)/.test(line)
  ) {
    return {
      ts,
      source: "worker",
      level: "error",
      event: "worker.error",
      details: { message: line },
    };
  }

  if (line.includes("[wrangler:warn]") || line.includes("▲ [WARNING]")) {
    return {
      ts,
      source: "worker",
      level: "warn",
      event: "worker.warn",
      details: { message: line },
    };
  }

  return null;
}

function isValidLevel(value: unknown): value is DevLogLevel {
  return value === "info" || value === "warn" || value === "error";
}

/** Validates and normalizes an incoming browser JSON payload for POST /__dev/logs. */
export function parseFrontendLogPayload(
  rawBody: string,
  nowMs: number = Date.now(),
): DevLogRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.event !== "string" || parsed.event.trim().length === 0) {
    return null;
  }
  const ts =
    typeof parsed.ts === "string" && parsed.ts.length > 0
      ? parsed.ts
      : new Date(nowMs).toISOString();
  const level: DevLogLevel = isValidLevel(parsed.level) ? parsed.level : "info";
  const details = isRecord(parsed.details) ? parsed.details : undefined;

  return details === undefined
    ? { ts, source: "frontend", level, event: parsed.event }
    : { ts, source: "frontend", level, event: parsed.event, details };
}

/** Creates the parent directory and truncates the dev log file for a fresh session. */
export function initDevLogFile(filePath: string = DEFAULT_DEV_LOG_PATH): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, "", "utf8");
}

function readFileSize(filePath: string): number {
  if (!existsSync(filePath)) {
    return 0;
  }
  return statSync(filePath).size;
}

/** Appends one JSONL record to the dev log file, resetting cleanly if maxBytes would be exceeded. */
export function appendDevLogRecord(
  filePath: string,
  record: DevLogRecord,
  maxBytes: number = MAX_DEV_LOG_BYTES,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const line = `${JSON.stringify(record)}\n`;
  const lineBytes = Buffer.byteLength(line, "utf8");
  const currentBytes = readFileSize(filePath);

  if (currentBytes > 0 && currentBytes + lineBytes > maxBytes) {
    const marker: DevLogRecord = {
      ts: record.ts,
      source: record.source,
      level: "warn",
      event: "dev_log.truncated",
      details: { maxBytes, previousBytes: currentBytes },
    };
    writeFileSync(filePath, `${JSON.stringify(marker)}\n${line}`, "utf8");
    return;
  }

  appendFileSync(filePath, line, "utf8");
}
