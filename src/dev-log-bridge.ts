import { formatLogTimestamp, type LogEntry, type LogSink } from "./logger.js";

export const DEV_LOG_ENDPOINT = "/__dev/logs";

export type DevLogTransport = (endpoint: string, body: string) => void;

function defaultTransport(endpoint: string, body: string): void {
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const sent = navigator.sendBeacon(
      endpoint,
      new Blob([body], { type: "application/json" }),
    );
    if (sent) {
      return;
    }
  }
  if (typeof fetch === "function") {
    void fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => false);
  }
}

function serializeEntry(entry: LogEntry): string | null {
  try {
    return JSON.stringify(entry);
  } catch {
    return null;
  }
}

/** Creates a dev-only LogSink that posts structured frontend logs to the Vite dev server. */
export function createDevLogSink(
  transport: DevLogTransport = defaultTransport,
  endpoint: string = DEV_LOG_ENDPOINT,
): LogSink {
  return (entry: LogEntry) => {
    const payload = serializeEntry(entry);
    if (payload === null) {
      return;
    }
    transport(endpoint, payload);
  };
}

function serializeRejectionReason(reason: unknown): Readonly<Record<string, unknown>> {
  if (reason instanceof Error) {
    const details: Record<string, unknown> = {
      name: reason.name,
      message: reason.message,
    };
    if (reason.stack !== undefined) {
      details.stack = reason.stack;
    }
    return details;
  }
  if (typeof reason === "string") {
    return { message: reason };
  }
  try {
    return { message: JSON.stringify(reason) };
  } catch {
    return { message: String(reason) };
  }
}

export interface BrowserErrorEventTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

/** Captures uncaught browser errors and unhandled promise rejections into the dev log sink. */
export function installDevErrorListeners(
  sink: LogSink,
  target: BrowserErrorEventTarget = window,
): () => void {
  const onError: EventListener = (event) => {
    const errorEvent = event as ErrorEvent;
    const details: Record<string, unknown> = {
      message: errorEvent.message || "Uncaught browser error",
    };
    if (errorEvent.filename) {
      details.filename = errorEvent.filename;
    }
    if (errorEvent.lineno > 0) {
      details.lineno = errorEvent.lineno;
    }
    if (errorEvent.colno > 0) {
      details.colno = errorEvent.colno;
    }
    if (errorEvent.error instanceof Error && errorEvent.error.stack !== undefined) {
      details.stack = errorEvent.error.stack;
    }
    sink({
      ts: formatLogTimestamp(),
      source: "frontend",
      level: "error",
      event: "browser.error",
      details,
    });
  };

  const onUnhandledRejection: EventListener = (event) => {
    const rejectionEvent = event as PromiseRejectionEvent;
    sink({
      ts: formatLogTimestamp(),
      source: "frontend",
      level: "error",
      event: "browser.unhandledrejection",
      details: serializeRejectionReason(rejectionEvent.reason),
    });
  };

  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onUnhandledRejection);

  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}
