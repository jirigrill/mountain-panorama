import type { Logger } from "./contracts.js";

/** Formats a millisecond epoch timestamp as an ISO-8601 UTC string for logs. */
export function formatLogTimestamp(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString();
}

export interface ConsoleLoggerOptions {
  /** `"json"` emits a single formatted string (avoids Wrangler's escaped ANSI object inspector). */
  format?: "object" | "json";
}

/** Creates a console-backed Logger with `[timestamp] [scope] event` prefixes. */
export function createConsoleLogger(
  scope: string,
  options: ConsoleLoggerOptions = {},
): Logger {
  const format = options.format ?? "object";
  return {
    info(event, details) {
      writeLog("info", scope, event, details, format);
    },
    warn(event, details) {
      writeLog("warn", scope, event, details, format);
    },
  };
}

function writeLog(
  level: "info" | "warn",
  scope: string,
  event: string,
  details: Readonly<Record<string, unknown>> | undefined,
  format: "object" | "json",
): void {
  const prefix = `[${formatLogTimestamp()}] [${scope}] ${event}`;
  const writer = level === "warn" ? console.warn : console.info;
  if (details === undefined) {
    writer(prefix);
    return;
  }
  if (format === "json") {
    writer(`${prefix} ${JSON.stringify(details)}`);
    return;
  }
  writer(prefix, details);
}
