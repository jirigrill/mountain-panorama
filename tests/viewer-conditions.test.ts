import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  FetchFn,
  Spot,
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../src/contracts.js";
import {
  CONDITIONS_TIMEOUT_MS,
  DWELL_MS,
  PRELOAD_LEAD_MS,
  ViewerController,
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

function createViewer(fetchFn: FetchFn, onState?: (state: ViewerState) => void) {
  const fake = createFakeSlotFactory();
  const viewer = new ViewerController({
    catalog: CATALOG,
    slots: fake.factory,
    fetch: fetchFn,
    ...(onState ? { onState } : {}),
  });
  return { fake, viewer };
}

function handlersFor(record: FakeSlot): VideoSlotHandlers {
  if (!record.handlers) {
    throw new Error("Expected the fake VideoSlot to be loaded");
  }
  return record.handlers;
}

function spotAt(index: number): Spot {
  const spot = CATALOG[index];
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

  it("renders prefetched Conditions on the incoming Overlay after switching", async () => {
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
      weatherCondition: "Sněžení",
    });
    expect(viewer.getState().overlay).toMatchObject({
      temperatureC: -4.2,
      snowDepthCm: 24,
      wind: "2,5 m/s",
      weatherCondition: "Sněžení",
    });

    viewer.stop();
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

  it("drops a late Conditions response after the viewer stops", async () => {
    const pending = deferredResponse();
    const { fetchFn } = createConditionsFetch(() => pending.promise);
    const states: ViewerState[] = [];
    const observed = new ViewerController({
      catalog: CATALOG,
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
});
