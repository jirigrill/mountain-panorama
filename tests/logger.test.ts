import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  FetchFn,
  Logger,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
} from "../src/contracts.js";
import { handleApiRequest } from "../src/api/conditions.js";
import {
  createConsoleLogger,
  createFrontendLogger,
  createNoopLogger,
  formatLogTimestamp,
  shouldEnableDebugLogs,
} from "../src/logger.js";
import { ViewerController } from "../src/viewer/viewer.js";

interface RecordedLog {
  level: "info" | "warn";
  event: string;
  details: Readonly<Record<string, unknown>> | undefined;
}

function createMemoryLogger(): { logger: Logger; entries: RecordedLog[] } {
  const entries: RecordedLog[] = [];
  const logger: Logger = {
    info(event, details) {
      entries.push({ level: "info", event, details });
    },
    warn(event, details) {
      entries.push({ level: "warn", event, details });
    },
  };
  return { logger, entries };
}

function createStubSlotFactory(): {
  factory: VideoSlotFactory;
  handlers: VideoSlotHandlers[];
} {
  const handlers: VideoSlotHandlers[] = [];
  const factory: VideoSlotFactory = {
    create(): VideoSlot {
      return {
        load(_feed, slotHandlers) {
          handlers.push(slotHandlers);
        },
        destroy() {
          // no-op in stub
        },
      };
    },
  };
  return { factory, handlers };
}

describe("logger", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:55:48.123Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("formats ISO timestamps and prefixes console output with timestamp and scope", () => {
    expect(formatLogTimestamp()).toBe("2026-12-14T12:55:48.123Z");

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const log = createConsoleLogger("frontend");
    log.info("spot.show", { spot: "snezka" });
    log.warn("stream.stall", { spot: "snezka" });

    expect(infoSpy).toHaveBeenCalledWith(
      "[2026-12-14T12:55:48.123Z] [frontend] spot.show",
      { spot: "snezka" },
    );
    expect(warnSpy).toHaveBeenCalledWith(
      "[2026-12-14T12:55:48.123Z] [frontend] stream.stall",
      { spot: "snezka" },
    );

    const workerLog = createConsoleLogger("worker", { format: "json" });
    workerLog.info("api.request", { path: "/api/conditions?spot=snezka" });

    expect(infoSpy).toHaveBeenCalledWith(
      '[2026-12-14T12:55:48.123Z] [worker] api.request {"path":"/api/conditions?spot=snezka"}',
    );
  });

  it("logs concise Worker api.response events, warns on 4xx, and omits routine request/chmi info logs", async () => {
    const { logger, entries } = createMemoryLogger();
    const fetchFn: FetchFn = () =>
      Promise.resolve(
        new Response(JSON.stringify({ data: { data: { values: [] } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const spot = CATALOG[0];
    if (!spot) {
      throw new Error("Expected at least one spot in CATALOG");
    }

    const okResponse = await handleApiRequest(
      new Request(`https://panorama.test/api/conditions?spot=${spot.id}`),
      { fetch: fetchFn, log: logger },
    );
    expect(okResponse.status).toBe(200);

    const notFound = await handleApiRequest(
      new Request("https://panorama.test/api/unknown"),
      { fetch: fetchFn, log: logger },
    );
    expect(notFound.status).toBe(404);

    expect(entries.filter((entry) => entry.event === "api.request")).toHaveLength(0);
    expect(entries.filter((entry) => entry.event === "chmi.fetch")).toHaveLength(0);

    const apiEntries = entries.filter((entry) => entry.event === "api.response");
    expect(apiEntries.map((entry) => [entry.level, entry.event])).toEqual([
      ["info", "api.response"],
      ["warn", "api.response"],
    ]);
    expect(apiEntries[0]?.details).toMatchObject({
      spot: spot.id,
      status: 200,
      source: "conditions-live",
      cacheControl: "no-store",
      conditions: {},
    });
    expect(apiEntries[1]?.details).toMatchObject({
      status: 404,
      error: "not_found",
      cacheControl: "no-store",
    });
  });

  it("warns on upstream ČHMÚ errors and returns a 503 api.response warning", async () => {
    const { logger, entries } = createMemoryLogger();
    const spot = CATALOG.find(
      (candidate) => candidate.id === "lysa-hora-rokytnice",
    );
    if (!spot) {
      throw new Error("Expected the Lysá hora Spot in CATALOG");
    }
    const fetchFn: FetchFn = () => Promise.reject(new Error("network down"));

    const response = await handleApiRequest(
      new Request(`https://panorama.test/api/conditions?spot=${spot.id}`),
      { fetch: fetchFn, log: logger },
    );

    expect(response.status).toBe(503);
    const upstreamWarnings = entries.filter(
      (entry) => entry.level === "warn" && entry.event === "chmi.fetch",
    );
    expect(upstreamWarnings.length).toBeGreaterThanOrEqual(2);
    const apiEntries = entries.filter((entry) => entry.event === "api.response");
    expect(apiEntries).toHaveLength(1);
    expect(apiEntries[0]?.level).toBe("warn");
    expect(apiEntries[0]?.details).toMatchObject({
      spot: spot.id,
      status: 503,
      source: "conditions-live",
      cacheControl: "no-store",
      error: "upstream_unavailable",
    });
  });

  it("logs frontend spot transitions, direct /api/conditions fetches, and cache hits", async () => {
    const { logger, entries } = createMemoryLogger();
    const { factory, handlers } = createStubSlotFactory();
    const spot = CATALOG.find(
      (candidate) => candidate.feed.feedType === "live",
    );
    if (!spot) {
      throw new Error("Expected at least one live spot in CATALOG");
    }

    const fetchFn: FetchFn = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            temperatureC: -4.2,
            fetchedAtMs: Date.now(),
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=600, stale-while-revalidate=60",
            },
          },
        ),
      );

    const viewer = new ViewerController({
      catalog: [spot],
      slots: factory,
      fetch: fetchFn,
      log: logger,
    });

    viewer.start();
    handlers[0]?.onLive();
    await vi.advanceTimersByTimeAsync(0);

    // Restarting within the 10 min TTL should reuse the in-memory cache without re-fetching.
    viewer.start();
    await vi.advanceTimersByTimeAsync(0);
    viewer.stop();

    const events = entries.map((entry) => entry.event);
    expect(events).toContain("spot.show");
    expect(events).toContain("stream.live");
    expect(events).toContain("conditions.request");
    expect(events).toContain("conditions.response");
    expect(events).toContain("conditions.cache_hit");
  });
});

describe("frontend debug logging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to silent in production when no debug flag is set", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(
      shouldEnableDebugLogs({ dev: false, search: "", storage: null }),
    ).toBe(false);

    const log = createFrontendLogger({ dev: false, search: "", storage: null });
    log.info("spot.show", { spot: "snezka" });
    log.warn("stream.stall", { spot: "snezka" });
    createNoopLogger().info("quiet");

    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("enables console logging automatically in Vite DEV mode", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    expect(
      shouldEnableDebugLogs({
        dev: true,
        search: "",
        storage: { getItem: () => null },
      }),
    ).toBe(true);

    const log = createFrontendLogger({
      dev: true,
      search: "",
      storage: { getItem: () => null },
    });
    log.info("spot.show", { spot: "snezka" });

    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining("[frontend] spot.show"),
      { spot: "snezka" },
    );
  });

  it("enables logging via a ?debug=1 query parameter", () => {
    expect(
      shouldEnableDebugLogs({
        dev: false,
        search: "?spot=snezka&debug=1",
        storage: null,
      }),
    ).toBe(true);
    expect(
      shouldEnableDebugLogs({ dev: false, search: "?debug=0", storage: null }),
    ).toBe(false);
  });

  it("enables logging via localStorage panorama:debug=1", () => {
    const getItem = vi.fn((key: string) =>
      key === "panorama:debug" ? "1" : null,
    );

    expect(
      shouldEnableDebugLogs({
        dev: false,
        search: "",
        storage: { getItem },
      }),
    ).toBe(true);
    expect(getItem).toHaveBeenCalledWith("panorama:debug");
  });

  it("fails safely to silent when storage throws", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const storage = {
      getItem(): string | null {
        throw new Error("storage blocked");
      },
    };

    expect(
      shouldEnableDebugLogs({ dev: false, search: "", storage }),
    ).toBe(false);
    const log = createFrontendLogger({ dev: false, search: "", storage });
    log.info("spot.show", { spot: "snezka" });
    expect(infoSpy).not.toHaveBeenCalled();
  });
});
