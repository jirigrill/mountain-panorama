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
import { createConsoleLogger, formatLogTimestamp } from "../src/logger.js";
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

  it("logs Worker API requests, live upstream responses, and 4xx errors", async () => {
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

    const chmiEntries = entries.filter((entry) => entry.event === "chmi.fetch");
    expect(chmiEntries.length).toBeGreaterThanOrEqual(2);
    expect(chmiEntries[0]?.details).toMatchObject({
      status: 200,
    });

    const apiEntries = entries.filter((entry) => entry.event !== "chmi.fetch");
    expect(apiEntries.map((entry) => [entry.level, entry.event])).toEqual([
      ["info", "api.request"],
      ["info", "api.response"],
      ["info", "api.request"],
      ["warn", "api.response"],
    ]);
    expect(apiEntries[1]?.details).toMatchObject({
      spot: spot.id,
      status: 200,
      source: "chmi-live",
      cacheControl: "no-store",
    });
    expect(apiEntries[3]?.details).toMatchObject({
      status: 404,
      error: "not_found",
    });
  });

  it("logs frontend spot transitions, direct /api/conditions fetches, and cache hits", async () => {
    const { logger, entries } = createMemoryLogger();
    const { factory, handlers } = createStubSlotFactory();
    const spot = CATALOG[0];
    if (!spot) {
      throw new Error("Expected at least one spot in CATALOG");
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
