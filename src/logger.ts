import type { Logger } from "./contracts.js";

/** Formats a millisecond epoch timestamp as an ISO-8601 UTC string for logs. */
export function formatLogTimestamp(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString();
}

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  ts: string;
  source: "frontend" | "worker";
  level: LogLevel;
  event: string;
  details?: Readonly<Record<string, unknown>>;
}

export type LogSink = (entry: LogEntry) => void;

export interface ConsoleLoggerOptions {
  /** `"json"` emits a single formatted string (avoids Wrangler's escaped ANSI object inspector). */
  format?: "object" | "json";
  /** Optional structured sink called alongside console output (used in local dev). */
  sink?: LogSink;
}

/** Creates a console-backed Logger with `[timestamp] [scope] event` prefixes. */
export function createConsoleLogger(
  scope: string,
  options: ConsoleLoggerOptions = {},
): Logger {
  const format = options.format ?? "object";
  const sink = options.sink;
  return {
    info(event, details) {
      writeLog("info", scope, event, details, format, sink);
    },
    warn(event, details) {
      writeLog("warn", scope, event, details, format, sink);
    },
  };
}

function writeLog(
  level: "info" | "warn",
  scope: string,
  event: string,
  details: Readonly<Record<string, unknown>> | undefined,
  format: "object" | "json",
  sink: LogSink | undefined,
): void {
  const ts = formatLogTimestamp();
  const prefix = `[${ts}] [${scope}] ${event}`;
  const writer = level === "warn" ? console.warn : console.info;
  if (details === undefined) {
    writer(prefix);
  } else if (format === "json") {
    writer(`${prefix} ${JSON.stringify(details)}`);
  } else {
    writer(prefix, details);
  }
  if (sink !== undefined) {
    const entry: LogEntry =
      details === undefined
        ? {
            ts,
            source: scope === "worker" ? "worker" : "frontend",
            level,
            event,
          }
        : {
            ts,
            source: scope === "worker" ? "worker" : "frontend",
            level,
            event,
            details,
          };
    sink(entry);
  }
}

export interface DebugEnvironment {
  /** Vite DEV mode flag; local development enables logs automatically. */
  dev: boolean;
  /** Current URL query string, checked for ?debug=1. */
  search: string;
  /** Optional storage adapter (typically localStorage), guarded against exceptions. */
  storage?: Pick<Storage, "getItem"> | null;
}

/** Resolves whether frontend debug logging is enabled without touching browser globals. */
export function shouldEnableDebugLogs({
  dev,
  search,
  storage,
}: DebugEnvironment): boolean {
  if (dev) {
    return true;
  }
  if (new URLSearchParams(search).get("debug") === "1") {
    return true;
  }
  if (storage === null || storage === undefined) {
    return false;
  }
  try {
    return storage.getItem("panorama:debug") === "1";
  } catch {
    return false;
  }
}

/** Silent Logger used in production unless debug mode is explicitly enabled. */
export function createNoopLogger(): Logger {
  return {
    info: () => undefined,
    warn: () => undefined,
  };
}

/** Console logger in dev/debug mode; silent in production by default. */
export function createFrontendLogger(
  environment: DebugEnvironment,
  scope = "frontend",
  options: Pick<ConsoleLoggerOptions, "sink"> = {},
): Logger {
  if (!shouldEnableDebugLogs(environment)) {
    return createNoopLogger();
  }
  return createConsoleLogger(scope, options);
}
