import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendDevLogRecord,
  initDevLogFile,
  parseFrontendLogPayload,
  parseWorkerOutputLine,
  stripAnsi,
  type DevLogRecord,
} from "../scripts/dev-logs.ts";
import {
  createDevLogSink,
  DEV_LOG_ENDPOINT,
  installDevErrorListeners,
  type BrowserErrorEventTarget,
} from "../src/dev-log-bridge.js";
import { createConsoleLogger, type LogEntry } from "../src/logger.js";

describe("dev log parsing and file writer", () => {
  let tempDir: string;
  let logFile: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "mountain-panorama-dev-logs-"));
    logFile = join(tempDir, ".logs", "dev.jsonl");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("parses structured Worker stdout lines and infers info vs warn levels", () => {
    const okLine =
      '\u001b[32m[2026-12-17T17:00:00.123Z] [worker] api.response {"status":200,"spot":"snezka"}\u001b[0m';
    expect(stripAnsi(okLine)).toBe(
      '[2026-12-17T17:00:00.123Z] [worker] api.response {"status":200,"spot":"snezka"}',
    );
    expect(parseWorkerOutputLine(okLine, "stdout")).toEqual({
      ts: "2026-12-17T17:00:00.123Z",
      source: "worker",
      level: "info",
      event: "api.response",
      details: { status: 200, spot: "snezka" },
    });

    const errStatusLine =
      '[2026-12-17T17:00:01.000Z] [worker] api.response {"status":503,"spot":"snezka"}';
    expect(parseWorkerOutputLine(errStatusLine, "stdout")?.level).toBe("warn");

    const chmiWarnLine =
      '[2026-12-17T17:00:02.000Z] [worker] chmi.fetch {"url":"https://example.test","status":502}';
    expect(parseWorkerOutputLine(chmiWarnLine, "stdout")?.level).toBe("warn");

    const wranglerWarnPrefixedLine =
      '▲ [WARNING] [2026-12-17T17:08:48.569Z] [worker] api.response {"method":"GET","path":"/api/unknown","status":404,"error":"not_found"}';
    expect(parseWorkerOutputLine(wranglerWarnPrefixedLine, "stderr")).toEqual({
      ts: "2026-12-17T17:08:48.569Z",
      source: "worker",
      level: "warn",
      event: "api.response",
      details: {
        method: "GET",
        path: "/api/unknown",
        status: 404,
        error: "not_found",
      },
    });
  });

  it("captures Worker stderr and Wrangler errors while skipping noisy startup lines", () => {
    const nowMs = Date.parse("2026-12-17T17:05:00.000Z");

    expect(
      parseWorkerOutputLine("TypeError: Cannot read properties of undefined", "stderr", nowMs),
    ).toEqual({
      ts: "2026-12-17T17:05:00.000Z",
      source: "worker",
      level: "error",
      event: "worker.stderr",
      details: { message: "TypeError: Cannot read properties of undefined" },
    });

    expect(
      parseWorkerOutputLine("✘ [ERROR] Failed to bind R2 bucket", "stdout", nowMs),
    ).toEqual({
      ts: "2026-12-17T17:05:00.000Z",
      source: "worker",
      level: "error",
      event: "worker.error",
      details: { message: "✘ [ERROR] Failed to bind R2 bucket" },
    });

    expect(
      parseWorkerOutputLine("▲ [WARNING] Experimental flag enabled", "stdout", nowMs),
    ).toEqual({
      ts: "2026-12-17T17:05:00.000Z",
      source: "worker",
      level: "warn",
      event: "worker.warn",
      details: { message: "▲ [WARNING] Experimental flag enabled" },
    });

    expect(parseWorkerOutputLine("Ready on http://127.0.0.1:8787", "stdout", nowMs)).toBeNull();
    expect(parseWorkerOutputLine("   ", "stdout", nowMs)).toBeNull();
  });

  it("validates and normalizes frontend POST /__dev/logs payloads", () => {
    const nowMs = Date.parse("2026-12-17T17:10:00.000Z");

    expect(
      parseFrontendLogPayload(
        JSON.stringify({
          ts: "2026-12-17T17:09:59.500Z",
          source: "worker",
          level: "warn",
          event: "stream.stall",
          details: { spot: "snezka" },
        }),
        nowMs,
      ),
    ).toEqual({
      ts: "2026-12-17T17:09:59.500Z",
      source: "frontend",
      level: "warn",
      event: "stream.stall",
      details: { spot: "snezka" },
    });

    expect(parseFrontendLogPayload(JSON.stringify({ event: "network.online" }), nowMs)).toEqual({
      ts: "2026-12-17T17:10:00.000Z",
      source: "frontend",
      level: "info",
      event: "network.online",
    });

    expect(parseFrontendLogPayload("not-json", nowMs)).toBeNull();
    expect(parseFrontendLogPayload(JSON.stringify({ event: "" }), nowMs)).toBeNull();
  });

  it("initializes, appends JSONL records, and caps file size cleanly", () => {
    initDevLogFile(logFile);
    expect(readFileSync(logFile, "utf8")).toBe("");

    const first: DevLogRecord = {
      ts: "2026-12-17T17:10:00.000Z",
      source: "frontend",
      level: "info",
      event: "spot.show",
      details: { spot: "snezka" },
    };
    const second: DevLogRecord = {
      ts: "2026-12-17T17:10:01.000Z",
      source: "worker",
      level: "info",
      event: "api.response",
      details: { spot: "snezka", status: 200 },
    };

    appendDevLogRecord(logFile, first);
    appendDevLogRecord(logFile, second);

    const lines = readFileSync(logFile, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? "")).toEqual(first);
    expect(JSON.parse(lines[1] ?? "")).toEqual(second);

    // Trigger size cap reset on next write.
    const third: DevLogRecord = {
      ts: "2026-12-17T17:10:02.000Z",
      source: "frontend",
      level: "error",
      event: "browser.error",
      details: { message: "boom" },
    };
    appendDevLogRecord(logFile, third, 100);

    const cappedLines = readFileSync(logFile, "utf8").trim().split("\n");
    expect(cappedLines).toHaveLength(2);
    expect(JSON.parse(cappedLines[0] ?? "")).toMatchObject({
      event: "dev_log.truncated",
      level: "warn",
    });
    expect(JSON.parse(cappedLines[1] ?? "")).toEqual(third);
  });
});

describe("frontend dev log bridge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards structured logger entries to an optional sink alongside console output", () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const sent: Array<{ endpoint: string; body: string }> = [];
    const sink = createDevLogSink((endpoint, body) => {
      sent.push({ endpoint, body });
    });

    const log = createConsoleLogger("frontend", { sink });
    log.info("spot.show", { spot: "klinovec" });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.endpoint).toBe(DEV_LOG_ENDPOINT);
    expect(JSON.parse(sent[0]?.body ?? "")).toMatchObject({
      source: "frontend",
      level: "info",
      event: "spot.show",
      details: { spot: "klinovec" },
    });
  });

  it("captures browser error and unhandledrejection events and cleans up listeners", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const target: BrowserErrorEventTarget = {
      addEventListener(type, listener) {
        const set = listeners.get(type) ?? new Set<EventListener>();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
    };

    const entries: LogEntry[] = [];
    const cleanup = installDevErrorListeners((entry) => {
      entries.push(entry);
    }, target);

    const err = new Error("HLS manifest failed");
    const errorEvent = {
      message: "HLS manifest failed",
      filename: "http://localhost:5173/src/main.ts",
      lineno: 42,
      colno: 7,
      error: err,
    } as unknown as Event;

    for (const listener of listeners.get("error") ?? []) {
      listener(errorEvent);
    }

    const rejectionEvent = {
      reason: new TypeError("Audio decode failed"),
    } as unknown as Event;
    for (const listener of listeners.get("unhandledrejection") ?? []) {
      listener(rejectionEvent);
    }

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      source: "frontend",
      level: "error",
      event: "browser.error",
      details: {
        message: "HLS manifest failed",
        filename: "http://localhost:5173/src/main.ts",
        lineno: 42,
        colno: 7,
      },
    });
    expect(entries[1]).toMatchObject({
      source: "frontend",
      level: "error",
      event: "browser.unhandledrejection",
      details: {
        name: "TypeError",
        message: "Audio decode failed",
      },
    });

    cleanup();
    expect(listeners.get("error")?.size).toBe(0);
    expect(listeners.get("unhandledrejection")?.size).toBe(0);
  });
});
