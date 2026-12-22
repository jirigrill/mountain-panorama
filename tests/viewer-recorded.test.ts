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
import { feedRequestUrl, fetchRecordedFeed } from "../src/viewer/feed.js";
import {
  COOLDOWN_STEPS_MS,
  CROSSFADE_MS,
  DWELL_MS,
  FEED_RESOLVE_TIMEOUT_MS,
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
    at(index: number): FakeSlot {
      const record = created[index];
      if (!record) {
        throw new Error(`Expected fake slot at index ${String(index)}`);
      }
      return record;
    },
    latest(): FakeSlot {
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

interface FeedFetchOptions {
  feed?: (url: string, init?: RequestInit) => Promise<Response> | Response;
  conditions?: (url: string) => Promise<Response> | Response;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function playableFeedResponse(spot: Spot): Response {
  const url = `https://holidayinfo.test/recorded/${spot.id}.mp4?dt=20261222110819`;
  return jsonResponse({
    playable: true,
    feedType: "recorded",
    url,
    capturedAtMs: Date.now(),
  });
}

function createFetch(options: FeedFetchOptions = {}) {
  const calls: FetchCall[] = [];
  const fetchFn: FetchFn = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, signal: init?.signal });
    if (url.startsWith("/api/feed/")) {
      if (options.feed !== undefined) {
        return Promise.resolve(options.feed(url, init));
      }
      const spot = CATALOG.find(
        (candidate) => url === `/api/feed/${candidate.id}`,
      );
      if (spot !== undefined && spot.feed.feedType === "recorded") {
        return Promise.resolve(playableFeedResponse(spot));
      }
      return Promise.resolve(
        jsonResponse({ error: "unknown_spot", playable: false }, 404),
      );
    }
    if (options.conditions !== undefined) {
      return Promise.resolve(options.conditions(url));
    }
    return Promise.resolve(jsonResponse({ fetchedAtMs: Date.now() }));
  };
  return { fetchFn, calls };
}

function createViewer(
  catalog: Catalog,
  fetchFn: FetchFn,
  onState?: (state: ViewerState) => void,
) {
  const fake = createFakeSlotFactory();
  const viewer = new ViewerController({
    catalog,
    slots: fake.factory,
    fetch: fetchFn,
    ...(onState ? { onState } : {}),
  });
  return { fake, viewer };
}

function handlersFor(record: FakeSlot): VideoSlotHandlers {
  if (!record.handlers) {
    throw new Error("Expected fake slot to be loaded");
  }
  return record.handlers;
}

function liveSpot(): Spot {
  const spot = CATALOG.find((candidate) => candidate.feed.feedType === "live");
  if (spot === undefined) {
    throw new Error("Expected a live Spot");
  }
  return spot;
}

function recordedSpot(): Spot {
  const spot = CATALOG.find(
    (candidate) => candidate.feed.feedType === "recorded",
  );
  if (spot === undefined) {
    throw new Error("Expected a recorded Spot");
  }
  return spot;
}

function otherLiveSpot(): Spot {
  const spot = CATALOG.find(
    (candidate) =>
      candidate.feed.feedType === "live" && candidate.id !== liveSpot().id,
  );
  if (spot === undefined) {
    throw new Error("Expected a second live Spot");
  }
  return spot;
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

function createMemoryLogger(): { logger: Logger; entries: Array<{ event: string; details: Readonly<Record<string, unknown>> | undefined }> } {
  const entries: Array<{ event: string; details: Readonly<Record<string, unknown>> | undefined }> = [];
  const logger: Logger = {
    info(event, details) {
      entries.push({ event, details });
    },
    warn(event, details) {
      entries.push({ event, details });
    },
  };
  return { logger, entries };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ViewerController recorded feed resolution", () => {
  it("resolves a recorded Spot through /api/feed/:spotId before slot.load and projects feedType", async () => {
    const live = liveSpot();
    const recorded = recordedSpot();
    const { fetchFn, calls } = createFetch();
    const { fake, viewer } = createViewer([live, recorded], fetchFn);

    const initial = viewer.start();
    expect(initial.spot).toBe(live);
    expect(initial.overlay?.feedType).toBe("live");
    expect(fake.at(0).feed).toEqual(live.feed);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(calls.filter((call) => call.url.startsWith("/api/feed/"))).toHaveLength(1);
    expect(calls.some((call) => call.url === `/api/feed/${recorded.id}`)).toBe(true);
    expect(fake.at(1).feed).toBeNull();

    await vi.advanceTimersByTimeAsync(0);
    const resolvedFeed = fake.at(1).feed;
    expect(resolvedFeed).toMatchObject({
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: recorded.feed.feedType === "recorded" ? recorded.feed.cameraId : "",
      cameraAlias:
        recorded.feed.feedType === "recorded" ? recorded.feed.cameraAlias : "",
    });
    expect(resolvedFeed?.url).toBe(
      `https://holidayinfo.test/recorded/${recorded.id}.mp4?dt=20261222110819`,
    );

    handlersFor(fake.at(1)).onLive();
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(recorded);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().overlay?.feedType).toBe("recorded");
    expect(fake.at(1).active).toBe(true);

    viewer.stop();
  });

  it("boots directly on a recorded Spot by resolving before loading the active slot", async () => {
    const recorded = recordedSpot();
    const live = liveSpot();
    const gate = deferredResponse();
    const { fetchFn, calls } = createFetch({
      feed: () => gate.promise,
    });
    const { fake, viewer } = createViewer([recorded, live], fetchFn);

    const initial = viewer.start();
    expect(initial.spot).toBe(recorded);
    expect(initial.overlay?.feedType).toBe("recorded");
    expect(initial.streamHealth).toBe("unavailable");
    const feedCall = calls.find((call) => call.url === `/api/feed/${recorded.id}`);
    expect(feedCall).toBeDefined();
    expect(feedCall?.signal?.aborted).toBe(false);
    expect(fake.at(0).feed).toBeNull();

    gate.resolve(playableFeedResponse(recorded));
    await vi.advanceTimersByTimeAsync(0);

    expect(fake.at(0).feed?.url).toBe(
      `https://holidayinfo.test/recorded/${recorded.id}.mp4?dt=20261222110819`,
    );
    handlersFor(fake.at(0)).onLive();
    expect(viewer.getState().streamHealth).toBe("live");

    vi.advanceTimersByTime(10_000);
    expect(viewer.getState().dwellProgress).toBeCloseTo(0.5, 2);

    viewer.stop();
  });

  it("skips a stale or non-playable recorded Spot, marks it unavailable, and applies exponential cooldown", async () => {
    vi.setSystemTime(0);
    const recorded = recordedSpot();
    const live = liveSpot();
    let feedAttempts = 0;
    const { fetchFn } = createFetch({
      feed: () => {
        feedAttempts += 1;
        return jsonResponse({
          playable: false,
          feedType: "recorded",
          reason: "stale",
          capturedAtMs: 0,
        });
      },
    });
    const { fake, viewer } = createViewer([recorded, live], fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(viewer.getState().spot).toBe(recorded);
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(fake.at(1).feed).toEqual(live.feed);
    expect(feedAttempts).toBe(1);

    handlersFor(fake.at(1)).onLive();
    expect(viewer.getState().spot).toBe(live);
    expect(viewer.getState().streamHealth).toBe("live");
    vi.advanceTimersByTime(CROSSFADE_MS);
    expect(fake.at(0).destroyed).toBe(true);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(feedAttempts).toBe(1);

    await vi.advanceTimersByTimeAsync(COOLDOWN_STEPS_MS[0]);
    expect(feedAttempts).toBe(2);
    expect(viewer.getState().spot).toBe(live);

    await vi.advanceTimersByTimeAsync(COOLDOWN_STEPS_MS[1]);
    expect(feedAttempts).toBe(3);
    expect(viewer.getState().spot).toBe(live);

    await vi.advanceTimersByTimeAsync(COOLDOWN_STEPS_MS[2]);
    expect(feedAttempts).toBe(4);
    expect(viewer.getState().spot).toBe(live);

    viewer.stop();
  });

  it("aborts a pending recorded resolution on stop and ignores a late success", async () => {
    const recorded = recordedSpot();
    const live = liveSpot();
    const gate = deferredResponse();
    let signal: AbortSignal | null | undefined;
    const { fetchFn } = createFetch({
      feed: (_url, init) => {
        signal = init?.signal;
        return gate.promise;
      },
    });
    const { fake, viewer } = createViewer([recorded, live], fetchFn);

    viewer.start();
    expect(signal?.aborted).toBe(false);
    viewer.stop();
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    gate.resolve(playableFeedResponse(recorded));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.at(0).feed).toBeNull();
  });

  it("aborts a timed-out resolution and invisibly advances to the next healthy Spot", async () => {
    const recorded = recordedSpot();
    const live = liveSpot();
    let capturedSignal: AbortSignal | null | undefined;
    const { fetchFn } = createFetch({
      feed: (_url, init) => {
        capturedSignal = init?.signal;
        return new Promise<Response>(() => {
          // Deliberately never resolves to simulate a hung resolver.
        });
      },
    });
    const { fake, viewer } = createViewer([recorded, live], fetchFn);

    viewer.start();
    expect(capturedSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(FEED_RESOLVE_TIMEOUT_MS - 1);
    expect(capturedSignal?.aborted).toBe(false);
    expect(fake.created).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(capturedSignal?.aborted).toBe(true);
    expect(fake.created).toHaveLength(2);
    expect(fake.at(1).feed).toEqual(live.feed);

    handlersFor(fake.at(1)).onLive();
    expect(viewer.getState().spot).toBe(live);
    expect(viewer.getState().streamHealth).toBe("live");

    viewer.stop();
  });

  it("treats a malformed or failed resolver response as unavailable", async () => {
    const recorded = recordedSpot();
    const live = liveSpot();
    const { fetchFn } = createFetch({
      feed: () => new Response("not json", { status: 200 }),
    });
    const { fake, viewer } = createViewer([recorded, live], fetchFn);

    viewer.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(viewer.getState().spot).toBe(recorded);
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(fake.at(1).feed).toEqual(live.feed);

    viewer.stop();
  });

  it("preserves the 7 s preload lead and uniform 20 s dwell across live and recorded transitions", async () => {
    const live = liveSpot();
    const recorded = recordedSpot();
    const live2 = otherLiveSpot();
    const { fetchFn, calls } = createFetch();
    const { fake, viewer } = createViewer([live, recorded, live2], fetchFn);

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS - 1);
    expect(calls.filter((call) => call.url.startsWith("/api/feed/"))).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(calls.filter((call) => call.url.startsWith("/api/feed/"))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    handlersFor(fake.at(1)).onLive();

    vi.advanceTimersByTime(PRELOAD_LEAD_MS - 1);
    expect(viewer.getState().spot).toBe(live);
    vi.advanceTimersByTime(1);
    expect(viewer.getState().spot).toBe(recorded);
    expect(viewer.getState().overlay?.feedType).toBe("recorded");
    expect(viewer.getState().dwellProgress).toBe(0);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(calls.filter((call) => call.url.startsWith("/api/feed/"))).toHaveLength(1);
    expect(fake.at(2).feed).toEqual(live2.feed);
    handlersFor(fake.at(2)).onLive();
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(live2);
    expect(viewer.getState().overlay?.feedType).toBe("live");
    expect(viewer.getState().dwellProgress).toBe(0);

    viewer.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps mixed live and recorded StreamHealth invariants for arbitrary event sequences", async () => {
    const events = fc.array(
      fc.constantFrom(
        "live",
        "error",
        "stall",
        "recovered",
        "advance",
        "online",
        "offline",
      ),
      { maxLength: 25 },
    );

    await fc.assert(
      fc.asyncProperty(events, async (sequence) => {
        vi.setSystemTime(0);
        const { fetchFn } = createFetch();
        const { fake, viewer } = createViewer(
          [liveSpot(), recordedSpot(), otherLiveSpot()],
          fetchFn,
        );
        viewer.start();

        for (const event of sequence) {
          const handlers = handlersFor(fake.latest());
          if (event === "live") {
            handlers.onLive();
          } else if (event === "error") {
            handlers.onError(new Error("stream failed"));
          } else if (event === "stall") {
            handlers.onStall();
          } else if (event === "recovered") {
            handlers.onRecovered();
          } else if (event === "advance") {
            await vi.advanceTimersByTimeAsync(5_000);
          } else if (event === "online") {
            viewer.handleOnline();
          } else {
            viewer.handleOffline();
          }
          await vi.advanceTimersByTimeAsync(0);

          const state = viewer.getState();
          expect(["live", "unavailable"]).toContain(state.streamHealth);
          if (state.spot !== null) {
            expect(state.overlay?.feedType).toBe(state.spot.feed.feedType);
          }
          if (state.totalOutage) {
            expect(state.spot).toBeNull();
            expect(state.overlay).toBeNull();
            expect(state.streamHealth).toBe("unavailable");
          }
        }

        viewer.stop();
        expect(vi.getTimerCount()).toBe(0);
      }),
      { seed: 42, numRuns: 50 },
    );
  });
});

describe("fetchRecordedFeed", () => {
  it("validates playable payloads and maps malformed or error responses to null", async () => {
    const spot = recordedSpot();
    expect(feedRequestUrl(spot)).toBe(`/api/feed/${spot.id}`);

    const ok = await fetchRecordedFeed(
      spot,
      () =>
        Promise.resolve(
          jsonResponse({
            playable: true,
            feedType: "recorded",
            url: "https://holidayinfo.test/clip.mp4",
            capturedAtMs: 123,
          }),
        ),
      new AbortController().signal,
    );
    expect(ok).toEqual({
      url: "https://holidayinfo.test/clip.mp4",
      capturedAtMs: 123,
    });

    const stale = await fetchRecordedFeed(
      spot,
      () =>
        Promise.resolve(
          jsonResponse({ playable: false, reason: "stale" }),
        ),
      new AbortController().signal,
    );
    expect(stale).toBeNull();

    const malformed = await fetchRecordedFeed(
      spot,
      () => Promise.resolve(new Response("not json", { status: 200 })),
      new AbortController().signal,
    );
    expect(malformed).toBeNull();

    const error = await fetchRecordedFeed(
      spot,
      () => Promise.reject(new Error("network")),
      new AbortController().signal,
    );
    expect(error).toBeNull();
  });

  it("logs structured feed resolution requests and responses", async () => {
    const spot = recordedSpot();
    const { logger, entries } = createMemoryLogger();
    const result = await fetchRecordedFeed(
      spot,
      () =>
        Promise.resolve(
          jsonResponse({
            playable: true,
            feedType: "recorded",
            url: "https://holidayinfo.test/clip.mp4",
            capturedAtMs: 123,
          }),
        ),
      new AbortController().signal,
      logger,
    );

    expect(result).not.toBeNull();
    expect(entries.some((entry) => entry.event === "feed.request")).toBe(true);
    expect(
      entries.some(
        (entry) =>
          entry.event === "feed.response" &&
          entry.details?.spot === spot.id &&
          entry.details.playable === true,
      ),
    ).toBe(true);
  });
});
