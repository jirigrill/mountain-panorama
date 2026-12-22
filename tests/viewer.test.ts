import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  Catalog,
  FetchFn,
  Spot,
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../src/contracts.js";
import {
  CROSSFADE_MS,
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
    latest: () => {
      const record = created[created.length - 1];
      if (!record) {
        throw new Error("Expected a created fake VideoSlot");
      }
      return record;
    },
    at: (index: number) => {
      const record = created[index];
      if (!record) {
        throw new Error(`Expected a fake VideoSlot at index ${String(index)}`);
      }
      return record;
    },
  };
}

const fetchStub: FetchFn = (input) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url.startsWith("/api/feed/")) {
    const id = decodeURIComponent(url.slice("/api/feed/".length));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          playable: true,
          feedType: "recorded",
          url: `https://holidayinfo.test/${id}.mp4`,
          capturedAtMs: Date.now(),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  }
  return Promise.resolve(new Response("{}", { status: 503 }));
};

function expectedLoadedFeed(spot: Spot): VideoFeed {
  if (spot.feed.feedType === "live") {
    return spot.feed;
  }
  return {
    feedType: "recorded",
    provider: spot.feed.provider,
    cameraId: spot.feed.cameraId,
    cameraAlias: spot.feed.cameraAlias,
    url: `https://holidayinfo.test/${spot.id}.mp4`,
  };
}

const LIVE_CATALOG: Catalog = CATALOG.filter(
  (spot) => spot.feed.feedType === "live",
);

function createViewer(
  onState?: (state: ViewerState) => void,
  catalog: Catalog = LIVE_CATALOG,
) {
  const fake = createFakeSlotFactory();
  const viewer = new ViewerController({
    catalog,
    slots: fake.factory,
    fetch: fetchStub,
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

function firstSpot(): Spot {
  const spot = CATALOG[0];
  if (!spot) {
    throw new Error("Expected Catalog to contain Spots");
  }
  return spot;
}

function firstLiveSpot(): Spot {
  const spot = LIVE_CATALOG[0];
  if (!spot) {
    throw new Error("Expected Catalog to contain live Spots");
  }
  return spot;
}

describe("ViewerController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits the minimal overlay for the first Catalog Spot and resolves its recorded feed", async () => {
    const states: ViewerState[] = [];
    const { fake, viewer } = createViewer(
      (state) => states.push(state),
      CATALOG,
    );

    const initial = viewer.start();
    const spot = firstSpot();

    expect(initial.spot).toBe(spot);
    expect(initial.overlay).toMatchObject({
      name: spot.name,
      region: spot.region,
      feedType: spot.feed.feedType,
      elevationMeters: spot.elevationMeters,
      operator: spot.operator,
    });
    expect(initial.overlay?.localTime).toMatch(/^[0-9]{2}:[0-9]{2}$/);
    expect(initial.streamHealth).toBe("unavailable");
    expect(initial.conditions).toBeNull();
    expect(initial.dwellProgress).toBe(0);
    expect(states).toEqual([initial]);
    expect(fake.created).toHaveLength(1);
    expect(fake.at(0).feed).toBeNull();
    expect(fake.at(0).active).toBe(true);

    await vi.advanceTimersByTimeAsync(0);
    expect(fake.at(0).feed).toEqual(expectedLoadedFeed(spot));
  });

  it("reflects stream health changes from the active video slot", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    expect(viewer.getState().streamHealth).toBe("live");

    handlersFor(fake.at(0)).onError(new Error("stream failed"));
    expect(viewer.getState().streamHealth).toBe("unavailable");
  });

  it("advances dwell progress across the 20 second window", () => {
    const { viewer } = createViewer();

    viewer.start();
    vi.advanceTimersByTime(10_000);

    expect(viewer.getState().dwellProgress).toBeCloseTo(0.5, 2);
  });

  it("refreshes the Prague clock while retaining a healthy active Spot with no standby", () => {
    vi.setSystemTime(new Date("2026-12-10T12:00:30Z"));
    const states: ViewerState[] = [];
    const { fake, viewer } = createViewer((state) => states.push(state), [
      firstLiveSpot(),
    ]);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    const initialOverlay = viewer.getState().overlay;
    expect(initialOverlay?.localTime).toBe("13:00");

    // The single-Spot tour retains the active Spot through preload and dwell restarts.
    vi.advanceTimersByTime(29_000);
    expect(viewer.getState().overlay).toBe(initialOverlay);

    vi.advanceTimersByTime(1_000);
    expect(viewer.getState().spot).toBe(firstLiveSpot());
    expect(viewer.getState().overlay).not.toBe(initialOverlay);
    expect(viewer.getState().overlay?.localTime).toBe("13:01");
    expect(states[states.length - 1]?.overlay?.localTime).toBe("13:01");

    viewer.stop();
  });

  it("preloads the next Spot into a standby slot about 7 seconds before the dwell expires", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS - 1);

    expect(fake.created).toHaveLength(1);
    expect(viewer.getState().spot).toBe(firstLiveSpot());

    vi.advanceTimersByTime(1);

    const nextSpot = LIVE_CATALOG[1];
    if (!nextSpot) {
      throw new Error("Expected a second live Catalog Spot");
    }

    expect(fake.created).toHaveLength(2);
    expect(fake.at(1).feed).toEqual(nextSpot.feed);
    expect(fake.at(1).active).toBe(false);
    expect(viewer.getState().spot).toBe(firstLiveSpot());
  });

  it("waits for standby onLive and then crossfades before tearing down the outgoing slot", () => {
    const { fake, viewer } = createViewer();
    const nextSpot = LIVE_CATALOG[1];
    if (!nextSpot) {
      throw new Error("Expected a second live Catalog Spot");
    }

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();

    vi.advanceTimersByTime(PRELOAD_LEAD_MS - 1);
    expect(viewer.getState().spot).toBe(firstLiveSpot());
    expect(fake.at(0).destroyed).toBe(false);

    vi.advanceTimersByTime(1);
    expect(viewer.getState().spot).toBe(nextSpot);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(fake.at(1).active).toBe(true);
    expect(fake.at(0).active).toBe(false);
    expect(fake.at(0).destroyed).toBe(false);

    vi.advanceTimersByTime(CROSSFADE_MS - 1);
    expect(fake.at(0).destroyed).toBe(false);

    vi.advanceTimersByTime(1);
    expect(fake.at(0).destroyed).toBe(true);
  });

  it("does not switch at dwell expiry until the standby slot confirms live", () => {
    const { fake, viewer } = createViewer();
    const nextSpot = LIVE_CATALOG[1];
    if (!nextSpot) {
      throw new Error("Expected a second live Catalog Spot");
    }

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS);

    expect(fake.created).toHaveLength(2);
    expect(viewer.getState().spot).toBe(firstLiveSpot());
    expect(viewer.getState().dwellProgress).toBe(1);

    handlersFor(fake.at(1)).onLive();

    expect(viewer.getState().spot).toBe(nextSpot);
  });

  it("cycles through all 36 Spots in Catalog order and wraps back to the start", async () => {
    const { fake, viewer } = createViewer(undefined, CATALOG);

    viewer.start();

    for (let step = 0; step < CATALOG.length; step += 1) {
      const expectedSpot = CATALOG[step];
      const candidateSpot = CATALOG[(step + 1) % CATALOG.length];
      if (!expectedSpot || !candidateSpot) {
        throw new Error("Expected a complete Catalog");
      }

      expect(viewer.getState().spot).toBe(expectedSpot);

      const preloadAdvance =
        step === 0 ? DWELL_MS - PRELOAD_LEAD_MS : DWELL_MS - PRELOAD_LEAD_MS - CROSSFADE_MS;
      await vi.advanceTimersByTimeAsync(preloadAdvance);
      await vi.advanceTimersByTimeAsync(0);
      const standby = fake.latest();
      expect(standby.feed).toEqual(expectedLoadedFeed(candidateSpot));
      handlersFor(standby).onLive();
      await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

      expect(viewer.getState().spot).toBe(candidateSpot);
      expect(fake.at(step).destroyed).toBe(false);

      await vi.advanceTimersByTimeAsync(CROSSFADE_MS);
      expect(fake.at(step).destroyed).toBe(true);
    }

    expect(fake.created).toHaveLength(CATALOG.length + 1);
    viewer.stop();
  });

  it("keeps the tour ordered and bounded for arbitrary transition counts", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 21 }), async (transitions) => {
        vi.setSystemTime(0);
        const { fake, viewer } = createViewer(undefined, CATALOG);

        viewer.start();
        await vi.advanceTimersByTimeAsync(0);

        for (let step = 0; step < transitions; step += 1) {
          const preloadAdvance =
            step === 0
              ? DWELL_MS - PRELOAD_LEAD_MS
              : DWELL_MS - PRELOAD_LEAD_MS - CROSSFADE_MS;
          await vi.advanceTimersByTimeAsync(preloadAdvance);
          await vi.advanceTimersByTimeAsync(0);
          handlersFor(fake.latest()).onLive();
          await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);
          await vi.advanceTimersByTimeAsync(CROSSFADE_MS);
        }

        expect(viewer.getState().spot).toBe(CATALOG[transitions % CATALOG.length]);
        expect(fake.created).toHaveLength(transitions + 1);
        expect(fake.created.slice(0, -1).every((slot) => slot.destroyed)).toBe(true);
        expect(fake.latest().destroyed).toBe(false);

        viewer.stop();
      }),
      { seed: 42, numRuns: 15 },
    );
  });

  it("destroys the active and standby slots and clears all timers on stop", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    viewer.stop();

    expect(fake.at(0).destroyed).toBe(true);
    expect(fake.at(1).destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tears down an outgoing slot immediately when stopped mid-crossfade", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);

    viewer.stop();

    expect(fake.at(0).destroyed).toBe(true);
    expect(fake.at(1).destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
