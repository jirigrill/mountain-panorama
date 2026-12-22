import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { CATALOG } from "../src/catalog.js";
import type {
  Catalog,
  FetchFn,
  Logger,
  Spot,
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../src/contracts.js";
import { fetchSpotConditions } from "../src/viewer/conditions.js";
import {
  CONDITIONS_CACHE_TTL_MS,
  CONDITIONS_RETRY_COOLDOWN_MS,
  CONDITIONS_TIMEOUT_MS,
  DWELL_MS,
  HIDDEN_PAUSE_LIMIT_MS,
  PRELOAD_LEAD_MS,
  ViewerController,
  createOverlay,
} from "../src/viewer/viewer.js";

interface FakeSlot {
  feed: VideoFeed | null;
  handlers: VideoSlotHandlers | null;
  destroyed: boolean;
  active: boolean;
}

function createFakeSlotFactory() {
  const created: FakeSlot[] = [];
  const factory: VideoSlotFactory = {
    create() {
      const record: FakeSlot = {
        feed: null,
        handlers: null,
        destroyed: false,
        active: false,
      };
      const slot: VideoSlot = {
        load(feed, nextHandlers) {
          record.feed = feed;
          record.handlers = nextHandlers;
        },
        activate() {
          record.active = true;
        },
        deactivate() {
          record.active = false;
        },
        destroy() {
          record.destroyed = true;
          record.active = false;
        },
      };
      created.push(record);
      return slot;
    },
  };

  return {
    factory,
    created,
    at: (index: number) => {
      const record = created[index];
      if (!record) {
        throw new Error(`Expected a fake VideoSlot at index ${String(index)}`);
      }
      return record;
    },
    latest: () => {
      const record = created[created.length - 1];
      if (!record) {
        throw new Error("Expected a created fake VideoSlot");
      }
      return record;
    },
  };
}

interface FetchCall {
  url: string;
  signal: AbortSignal | null | undefined;
}

function conditionsResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createConditionsFetch(
  handler?: (url: string) => Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchFn: FetchFn = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, signal: init?.signal });
    if (url.startsWith("/api/feed/")) {
      const id = decodeURIComponent(url.slice("/api/feed/".length));
      return Promise.resolve(
        conditionsResponse({
          playable: true,
          feedType: "recorded",
          url: `https://holidayinfo.test/${id}.mp4`,
          capturedAtMs: Date.now(),
        }),
      );
    }
    return handler?.(url) ?? Promise.resolve(conditionsResponse({ fetchedAtMs: Date.now() }));
  };
  return { fetchFn, calls };
}

function deferredResponse() {
  let resolve = (_response: Response): void => {
    throw new Error("Deferred response resolver was not initialized");
  };
  const promise = new Promise<Response>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function rawJsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: () => Promise.resolve(payload),
  } as unknown as Response;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const LIVE_CATALOG: Catalog = CATALOG.filter(
  (spot) => spot.feed.feedType === "live",
);

function createViewer(
  fetchFn: FetchFn,
  onState?: (state: ViewerState) => void,
  log?: Logger,
  catalog: Catalog = LIVE_CATALOG,
) {
  const fake = createFakeSlotFactory();
  const viewer = new ViewerController({
    catalog,
    slots: fake.factory,
    fetch: fetchFn,
    ...(onState ? { onState } : {}),
    ...(log ? { log } : {}),
  });
  return { fake, viewer };
}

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


function handlersFor(record: FakeSlot): VideoSlotHandlers {
  if (!record.handlers) {
    throw new Error("Expected the fake VideoSlot to be loaded");
  }
  return record.handlers;
}

function spotAt(index: number): Spot {
  const spot = LIVE_CATALOG[index];
  if (!spot) {
    throw new Error(`Expected Catalog Spot at index ${String(index)}`);
  }
  return spot;
}

function spotUrl(spot: Spot): string {
  return `/api/conditions?spot=${spot.id}`;
}

describe("ViewerController Conditions pre-fetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fetches Conditions on demand for the first Spot at start", () => {
    const { fetchFn, calls } = createConditionsFetch();
    const { viewer } = createViewer(fetchFn);

    viewer.start();

    expect(calls.map((call) => call.url)).toEqual([spotUrl(spotAt(0))]);
  });

  it("prefetches Conditions for the incoming Spot when standby preload begins", () => {
    const { fetchFn, calls } = createConditionsFetch();
    const { viewer } = createViewer(fetchFn);

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS - 1);
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(1);

    expect(calls.map((call) => call.url)).toEqual([
      spotUrl(spotAt(0)),
      spotUrl(spotAt(1)),
    ]);

    viewer.stop();
  });

  it("renders prefetched Conditions on the incoming Overlay after switching and ignores unexpected weatherCondition", async () => {
    const nextSpot = spotAt(1);
    const { fetchFn } = createConditionsFetch((url) =>
      Promise.resolve(
        conditionsResponse(
          url === spotUrl(nextSpot)
            ? {
                temperatureC: -4.2,
                snowDepthCm: 24,
                wind: "2,5 m/s",
                weatherCondition: "Sněžení",
                fetchedAtMs: Date.now(),
              }
            : { fetchedAtMs: Date.now() },
        ),
      ),
    );
    const { fake, viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(nextSpot);
    expect(viewer.getState().conditions).toMatchObject({
      temperatureC: -4.2,
      snowDepthCm: 24,
      wind: "2,5 m/s",
    });
    expect(viewer.getState().conditions).not.toHaveProperty("weatherCondition");
    expect(viewer.getState().overlay).toMatchObject({
      temperatureC: -4.2,
      snowDepthCm: 24,
      wind: "2,5 m/s",
    });
    expect(viewer.getState().overlay).not.toHaveProperty("weatherCondition");

    viewer.stop();
  });

  it("ignores payloads that contain only an unexpected weatherCondition field", async () => {
    const spot = spotAt(0);
    const conditions = await fetchSpotConditions(
      spot,
      () =>
        Promise.resolve(
          rawJsonResponse({
            weatherCondition: "Sněžení",
            fetchedAtMs: Date.now(),
          }),
        ),
      new AbortController().signal,
    );

    expect(conditions).toBeNull();
  });

  it("keeps the incoming Spot live when the Conditions request rejects", async () => {
    const { fetchFn } = createConditionsFetch(() =>
      Promise.reject(new Error("weather upstream offline")),
    );
    const { fake, viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(spotAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().conditions).toBeNull();
    expect(viewer.getState().overlay?.name).toBe(spotAt(1).name);
    expect(viewer.getState().overlay?.temperatureC).toBeUndefined();

    viewer.stop();
  });

  it("switches on time even when the Conditions request never settles", async () => {
    const never = new Promise<Response>(() => {
      // Deliberately never resolves to simulate a hung weather upstream.
    });
    const { fetchFn, calls } = createConditionsFetch(() => never);
    const { fake, viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(spotAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(calls.map((call) => call.url)).toEqual([
      spotUrl(spotAt(0)),
      spotUrl(spotAt(1)),
    ]);

    viewer.stop();
  });

  it("aborts a hung Conditions request after its timeout", () => {
    const never = new Promise<Response>(() => {
      // Deliberately never resolves to simulate a hung weather upstream.
    });
    const { fetchFn, calls } = createConditionsFetch(() => never);
    const { viewer } = createViewer(fetchFn);

    viewer.start();
    vi.advanceTimersByTime(CONDITIONS_TIMEOUT_MS);

    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(viewer.getState().conditions).toBeNull();
    expect(viewer.getState().overlay?.name).toBe(spotAt(0).name);

    viewer.stop();
  });

  it("adds late Conditions to the active Overlay after the switch", async () => {
    const nextSpot = spotAt(1);
    const nextConditions = deferredResponse();
    const { fetchFn } = createConditionsFetch((url) => {
      if (url === spotUrl(nextSpot)) {
        return nextConditions.promise;
      }
      return Promise.resolve(conditionsResponse({ fetchedAtMs: Date.now() }));
    });
    const { fake, viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(nextSpot);
    expect(viewer.getState().overlay?.temperatureC).toBeUndefined();

    nextConditions.resolve(
      conditionsResponse({
        temperatureC: 1.5,
        fetchedAtMs: Date.now(),
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(viewer.getState().overlay?.temperatureC).toBe(1.5);
    expect(fake.at(1).feed).toBe(nextSpot.feed);

    viewer.stop();
  });

  it("reuses the bounded per-Spot cache on a later start", async () => {
    const { fetchFn, calls } = createConditionsFetch(() =>
      Promise.resolve(
        conditionsResponse({
          temperatureC: -1,
          fetchedAtMs: Date.now(),
        }),
      ),
    );
    const { viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().overlay?.temperatureC).toBe(-1);

    viewer.stop();
    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toHaveLength(1);
    expect(viewer.getState().overlay?.temperatureC).toBe(-1);

    viewer.stop();
  });

  it("refetches Conditions after the per-Spot cache TTL expires", async () => {
    let temperatureC = -1;
    const { fetchFn, calls } = createConditionsFetch(() => {
      const body = { temperatureC, fetchedAtMs: Date.now() };
      temperatureC = -7;
      return Promise.resolve(conditionsResponse(body));
    });
    const { viewer } = createViewer(fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().overlay?.temperatureC).toBe(-1);

    viewer.stop();
    await vi.advanceTimersByTimeAsync(CONDITIONS_CACHE_TTL_MS + 1);
    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toHaveLength(2);
    expect(viewer.getState().conditions?.temperatureC).toBe(-7);
    expect(viewer.getState().overlay?.temperatureC).toBe(-7);

    viewer.stop();
  });

  it("drops a late Conditions response after the viewer stops", async () => {
    const pending = deferredResponse();
    const { fetchFn } = createConditionsFetch(() => pending.promise);
    const states: ViewerState[] = [];
    const observed = new ViewerController({
      catalog: LIVE_CATALOG,
      slots: createFakeSlotFactory().factory,
      fetch: fetchFn,
      onState: (state) => states.push(state),
    });

    observed.start();
    observed.stop();

    pending.resolve(
      conditionsResponse({ temperatureC: 10, fetchedAtMs: Date.now() }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(observed.getState().conditions).toBeNull();
    expect(states).toHaveLength(1);
  });

  it("does not cache empty no-store Conditions and retries a single Spot after the 60-second cooldown", async () => {
    const spot = spotAt(0);
    const { fetchFn, calls } = createConditionsFetch(() =>
      Promise.resolve(
        new Response(JSON.stringify({ fetchedAtMs: Date.now() }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
          },
        }),
      ),
    );
    const { logger, entries } = createMemoryLogger();
    const { fake, viewer } = createViewer(fetchFn, undefined, logger, [spot]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().conditions).toBeNull();
    expect(viewer.getState().overlay?.temperatureC).toBeUndefined();

    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(1);
    expect(
      entries.some((entry) => entry.event === "conditions.cooldown"),
    ).toBe(true);

    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(2);

    viewer.stop();
  });

  it("applies the 60-second cooldown after a 503 Conditions response", async () => {
    const spot = spotAt(0);
    const { fetchFn, calls } = createConditionsFetch(() =>
      Promise.resolve(new Response("upstream error", { status: 503 })),
    );
    const { fake, viewer } = createViewer(fetchFn, undefined, undefined, [spot]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().conditions).toBeNull();

    await vi.advanceTimersByTimeAsync(CONDITIONS_RETRY_COOLDOWN_MS - DWELL_MS);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(2);

    viewer.stop();
  });

  it("applies the 60-second cooldown after a network failure", async () => {
    const spot = spotAt(0);
    const { fetchFn, calls } = createConditionsFetch(() =>
      Promise.reject(new Error("network unavailable")),
    );
    const { fake, viewer } = createViewer(fetchFn, undefined, undefined, [spot]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().conditions).toBeNull();

    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(calls).toHaveLength(2);

    viewer.stop();
  });

  it("applies the 60-second cooldown after a Conditions timeout", async () => {
    const spot = spotAt(0);
    const never = new Promise<Response>(() => {
      // Deliberately never resolves to simulate a hung weather upstream.
    });
    const { fetchFn, calls } = createConditionsFetch(() => never);
    const { fake, viewer } = createViewer(fetchFn, undefined, undefined, [spot]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(CONDITIONS_TIMEOUT_MS);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(
      CONDITIONS_RETRY_COOLDOWN_MS - CONDITIONS_TIMEOUT_MS,
    );
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(CONDITIONS_TIMEOUT_MS + 10_000);
    expect(calls).toHaveLength(2);

    viewer.stop();
  });

  it("retries a failed Spot on the next full Catalog lap after the cooldown expires", async () => {
    let spot0Requests = 0;
    const { fetchFn } = createConditionsFetch((url) => {
      if (url === spotUrl(spotAt(0))) {
        spot0Requests += 1;
        if (spot0Requests === 1) {
          return Promise.resolve(
            new Response("upstream error", { status: 503 }),
          );
        }
        return Promise.resolve(
          conditionsResponse({ temperatureC: -5, fetchedAtMs: Date.now() }),
        );
      }
      return Promise.resolve(
        conditionsResponse({ temperatureC: -1, fetchedAtMs: Date.now() }),
      );
    });
    const { fake, viewer } = createViewer(fetchFn);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(0);
    expect(spot0Requests).toBe(1);

    for (let step = 1; step <= LIVE_CATALOG.length; step += 1) {
      await vi.advanceTimersByTimeAsync(DWELL_MS - PRELOAD_LEAD_MS);
      handlersFor(fake.latest()).onLive();
      await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);
    }

    expect(viewer.getState().spot).toBe(spotAt(0));
    expect(spot0Requests).toBe(2);
    expect(viewer.getState().overlay?.temperatureC).toBe(-5);

    viewer.stop();
  });

  it("aborts in-flight Conditions requests when a hidden tab pauses", () => {
    const spot = spotAt(0);
    const pending = deferredResponse();
    const { fetchFn, calls } = createConditionsFetch(() => pending.promise);
    const { fake, viewer } = createViewer(
      fetchFn,
      undefined,
      undefined,
      [spot],
    );

    viewer.start();
    const signal = calls[0]?.signal;
    expect(signal?.aborted).toBe(false);

    viewer.handleVisibilityChange(true);
    handlersFor(fake.at(0)).onError(new Error("hidden playback failed"));
    expect(signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);

    viewer.handleVisibilityChange(false);
    expect(calls).toHaveLength(2);

    viewer.stop();
  });

  it("evicts expired Conditions and fetches fresh ones when returning to a paused tab", async () => {
    const spot = spotAt(0);
    let temperatureC = -1;
    const { fetchFn, calls } = createConditionsFetch(() => {
      const body = { temperatureC, fetchedAtMs: Date.now() };
      temperatureC = -7;
      return Promise.resolve(conditionsResponse(body));
    });
    const { viewer } = createViewer(fetchFn, undefined, undefined, [spot]);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().overlay?.temperatureC).toBe(-1);

    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    vi.advanceTimersByTime(CONDITIONS_CACHE_TTL_MS);
    viewer.handleVisibilityChange(false);
    expect(viewer.getState().conditions).toBeNull();
    expect(viewer.getState().overlay?.temperatureC).toBeUndefined();

    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(viewer.getState().overlay?.temperatureC).toBe(-7);

    viewer.stop();
  });

  it("refreshes expired Conditions on a retained single Spot and hides weather until it settles", async () => {
    const spot = spotAt(0);
    let requests = 0;
    const second = deferredResponse();
    const { fetchFn, calls } = createConditionsFetch(() => {
      requests += 1;
      if (requests === 1) {
        return Promise.resolve(
          conditionsResponse({ temperatureC: -1, fetchedAtMs: Date.now() }),
        );
      }
      return second.promise;
    });
    const { fake, viewer } = createViewer(fetchFn, undefined, undefined, [spot]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(viewer.getState().overlay?.temperatureC).toBe(-1);

    await vi.advanceTimersByTimeAsync(CONDITIONS_CACHE_TTL_MS + DWELL_MS);
    expect(calls).toHaveLength(2);
    expect(viewer.getState().conditions).toBeNull();
    expect(viewer.getState().overlay?.temperatureC).toBeUndefined();

    second.resolve(
      conditionsResponse({ temperatureC: -8, fetchedAtMs: Date.now() }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(viewer.getState().overlay?.temperatureC).toBe(-8);

    viewer.stop();
  });

  it("logs Cf-Cache-Status and Age on conditions.response when present", async () => {
    const { logger, entries } = createMemoryLogger();
    const { fetchFn } = createConditionsFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ temperatureC: -2, fetchedAtMs: Date.now() }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=600",
              "cf-cache-status": "HIT",
              age: "42",
            },
          },
        ),
      ),
    );
    const { viewer } = createViewer(fetchFn, undefined, logger);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    const entry = entries.find(
      (candidate) => candidate.event === "conditions.response",
    );
    expect(entry?.details).toMatchObject({
      spot: spotAt(0).id,
      status: 200,
      cfCacheStatus: "HIT",
      age: "42",
    });

    viewer.stop();
  });

  it("logs cfCacheStatus without age when the Age header is absent", async () => {
    const { logger, entries } = createMemoryLogger();
    const { fetchFn } = createConditionsFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ temperatureC: -2, fetchedAtMs: Date.now() }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=600",
              "cf-cache-status": "MISS",
            },
          },
        ),
      ),
    );
    const { viewer } = createViewer(fetchFn, undefined, logger);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    const entry = entries.find(
      (candidate) => candidate.event === "conditions.response",
    );
    expect(entry?.details).toMatchObject({
      cfCacheStatus: "MISS",
    });
    expect(entry?.details).not.toHaveProperty("age");

    viewer.stop();
  });

  it("never throws or invents metrics for arbitrary /api/conditions payloads", async () => {
    const scalarArb = fc.oneof(
      fc.double({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
      fc.integer(),
      fc.constantFrom(
        null,
        undefined,
        "",
        " ",
        "12,5",
        "abc",
        true,
        false,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        [],
        {},
      ),
    );
    const envelopeArb = fc.record(
      {
        fetchedAtMs: scalarArb,
        temperatureC: scalarArb,
        snowDepthCm: scalarArb,
        windSpeedMs: scalarArb,
        wind: scalarArb,
        weatherCondition: scalarArb,
      },
      { requiredKeys: [] },
    );
    const fieldNameArb = fc.constantFrom(
      "fetchedAtMs",
      "temperatureC",
      "snowDepthCm",
      "windSpeedMs",
      "wind",
      "weatherCondition",
    );
    const payloadArb = fc.oneof(
      fc.jsonValue(),
      envelopeArb,
      fc.dictionary(fieldNameArb, scalarArb),
    );

    await fc.assert(
      fc.asyncProperty(payloadArb, async (payload) => {
        const spot = spotAt(0);
        const conditions = await fetchSpotConditions(
          spot,
          () => Promise.resolve(rawJsonResponse(payload)),
          new AbortController().signal,
        );

        if (conditions !== null) {
          expect(Number.isFinite(conditions.fetchedAtMs)).toBe(true);
          for (const metric of [
            conditions.temperatureC,
            conditions.snowDepthCm,
            conditions.windSpeedMs,
          ]) {
            if (metric !== undefined) {
              expect(Number.isFinite(metric)).toBe(true);
            }
          }
          if (conditions.wind !== undefined) {
            expect(conditions.wind.trim()).not.toBe("");
          }
          expect("weatherCondition" in conditions).toBe(false);
        }

        const raw = recordOf(payload);
        const rawTemperature = raw.temperatureC;
        const rawSnow = raw.snowDepthCm;
        const rawWind = raw.wind;
        const overlay = createOverlay(spot, conditions, 0);

        expect(overlay.temperatureC).toBe(
          typeof rawTemperature === "number" && Number.isFinite(rawTemperature)
            ? rawTemperature
            : undefined,
        );
        expect(overlay.snowDepthCm).toBe(
          typeof rawSnow === "number" && Number.isFinite(rawSnow) && rawSnow > 0
            ? rawSnow
            : undefined,
        );
        expect(overlay.wind).toBe(
          typeof rawWind === "string" && rawWind.trim() !== ""
            ? rawWind
            : undefined,
        );
        expect("weatherCondition" in overlay).toBe(false);
      }),
      { seed: 42, numRuns: 100 },
    );
  });
});
