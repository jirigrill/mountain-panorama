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
  COOLDOWN_STEPS_MS,
  DWELL_MS,
  OUTAGE_BACKOFF_STEPS_MS,
  PRELOAD_LEAD_MS,
  STALL_TIMEOUT_MS,
  STARTUP_TIMEOUT_MS,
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
  catalog: Catalog = LIVE_CATALOG,
  onState?: (state: ViewerState) => void,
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

function spotAt(catalog: Catalog, index: number): Spot {
  const spot = catalog[index];
  if (!spot) {
    throw new Error(`Expected Catalog Spot at index ${String(index)}`);
  }
  return spot;
}

function twoSpotCatalog(): Catalog {
  return [spotAt(LIVE_CATALOG, 0), spotAt(LIVE_CATALOG, 1)];
}

function threeSpotCatalog(): Catalog {
  return [
    spotAt(LIVE_CATALOG, 0),
    spotAt(LIVE_CATALOG, 1),
    spotAt(LIVE_CATALOG, 2),
  ];
}

describe("ViewerController StreamHealth timeouts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("skips a standby feed that exceeds the 8 s startup timeout while the active Spot stays on screen", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);

    expect(fake.created).toHaveLength(2);
    expect(fake.at(1).feed).toEqual(spotAt(catalog, 1).feed);

    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1);
    expect(fake.at(1).destroyed).toBe(false);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));

    vi.advanceTimersByTime(1);
    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");
  });

  it("tears down an errored standby feed and invisibly tries the next eligible candidate", async () => {
    const catalog = threeSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);

    handlersFor(fake.at(1)).onError(new Error("camera offline"));
    await vi.advanceTimersByTimeAsync(0);

    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(fake.created).toHaveLength(3);
    expect(fake.at(2).feed).toEqual(expectedLoadedFeed(spotAt(catalog, 2)));
  });

  it("switches early when the active feed stalls for 5 s without recovering", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();

    handlersFor(fake.at(0)).onStall();
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);

    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");

    vi.advanceTimersByTime(1);

    expect(viewer.getState().spot).toBe(spotAt(catalog, 1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(fake.at(1).active).toBe(true);
    expect(fake.at(0).active).toBe(false);
  });

  it("does not skip the active Spot when a transient stall recovers within 5 s", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();

    handlersFor(fake.at(0)).onStall();
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    handlersFor(fake.at(0)).onRecovered();
    vi.advanceTimersByTime(STALL_TIMEOUT_MS);

    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(fake.created).toHaveLength(1);
  });

  it("switches early to the next healthy Spot when the active feed errors", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();

    handlersFor(fake.at(0)).onError(new Error("decoder stalled"));

    expect(viewer.getState().spot).toBe(spotAt(catalog, 1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(fake.at(1).active).toBe(true);
  });

  it("fails and replaces a standby Spot that confirms live then stalls without recovering", async () => {
    const catalog = threeSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    handlersFor(fake.at(1)).onStall();

    await vi.advanceTimersByTimeAsync(STALL_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(0);

    expect(fake.at(1).destroyed).toBe(true);
    expect(fake.latest().feed).toEqual(expectedLoadedFeed(spotAt(catalog, 2)));
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");

    handlersFor(fake.latest()).onLive();
    await vi.advanceTimersByTimeAsync(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(spotAt(catalog, 2));
    expect(viewer.getState().streamHealth).toBe("live");

    viewer.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves a pre-live standby stall to the 8 s startup timeout instead of preempting it", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);

    // Normal initial HLS buffering surfaces as a stall before the standby ever confirms live.
    handlersFor(fake.at(1)).onStall();

    vi.advanceTimersByTime(STALL_TIMEOUT_MS);
    expect(fake.at(1).destroyed).toBe(false);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");

    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - STALL_TIMEOUT_MS - 1);
    expect(fake.at(1).destroyed).toBe(false);

    vi.advanceTimersByTime(1);
    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().streamHealth).toBe("live");

    viewer.stop();
  });

  it("enters total outage when the active feed errors while its standby is stalled", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    handlersFor(fake.at(1)).onLive();
    handlersFor(fake.at(1)).onStall();

    handlersFor(fake.at(0)).onError(new Error("decoder stalled"));
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(viewer.getState().totalOutage).toBe(false);

    vi.advanceTimersByTime(STALL_TIMEOUT_MS);

    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().totalOutage).toBe(true);
    expect(viewer.getState().spot).toBeNull();

    viewer.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps StreamHealth and outage snapshots valid for arbitrary event sequences", async () => {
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
      { maxLength: 30 },
    );

    await fc.assert(
      fc.asyncProperty(events, async (sequence) => {
        vi.setSystemTime(0);
        const { fake, viewer } = createViewer(CATALOG);
        viewer.start();
        await vi.advanceTimersByTimeAsync(0);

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
          expect(typeof state.totalOutage).toBe("boolean");
          if (state.totalOutage) {
            expect(state.spot).toBeNull();
            expect(state.overlay).toBeNull();
            expect(state.streamHealth).toBe("unavailable");
          }
        }

        viewer.stop();
        expect(vi.getTimerCount()).toBe(0);
      }),
      { seed: 42, numRuns: 100 },
    );
  });
});

describe("ViewerController Spot cooldowns", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("escalates a Spot through 5, 15 and 30 minute cooldowns, then resets after it is live again", () => {
    vi.setSystemTime(0);
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    handlersFor(fake.at(0)).onError(new Error("A offline"));
    handlersFor(fake.at(1)).onLive();
    expect(viewer.getState().spot).toBe(spotAt(catalog, 1));

    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0]);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 0).feed);

    const secondAttempt = fake.latest();
    handlersFor(secondAttempt).onError(new Error("A still offline"));
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[1]);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 0).feed);

    const thirdAttempt = fake.latest();
    handlersFor(thirdAttempt).onError(new Error("A still offline"));
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[2]);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 0).feed);

    const recoveredAttempt = fake.latest();
    handlersFor(recoveredAttempt).onLive();
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));

    handlersFor(recoveredAttempt).onError(new Error("A dropped again"));
    handlersFor(fake.latest()).onLive();
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0]);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 0).feed);

    viewer.stop();
  });
});

describe("ViewerController total outage recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows total outage and retries with 15, 30 and 60 second capped backoff until a Spot is live", () => {
    vi.setSystemTime(0);
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    handlersFor(fake.at(0)).onError(new Error("A offline"));
    handlersFor(fake.at(1)).onError(new Error("B offline"));

    expect(viewer.getState().totalOutage).toBe(true);
    expect(viewer.getState().spot).toBeNull();
    expect(viewer.getState().overlay).toBeNull();
    expect(fake.at(0).destroyed).toBe(true);
    expect(fake.at(1).destroyed).toBe(true);

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[0] - 1);
    const attemptsBeforeFirstRetry = fake.created.length;
    vi.advanceTimersByTime(1);
    expect(fake.created).toHaveLength(attemptsBeforeFirstRetry + 1);
    handlersFor(fake.latest()).onError(new Error("retry failed"));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[1] - 1);
    const attemptsBeforeSecondRetry = fake.created.length;
    vi.advanceTimersByTime(1);
    expect(fake.created).toHaveLength(attemptsBeforeSecondRetry + 1);
    handlersFor(fake.latest()).onError(new Error("retry failed"));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[2] - 1);
    const attemptsBeforeThirdRetry = fake.created.length;
    vi.advanceTimersByTime(1);
    expect(fake.created).toHaveLength(attemptsBeforeThirdRetry + 1);
    handlersFor(fake.latest()).onError(new Error("retry failed"));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[2] - 1);
    expect(fake.created).toHaveLength(attemptsBeforeThirdRetry + 1);
    vi.advanceTimersByTime(1);
    expect(fake.created).toHaveLength(attemptsBeforeThirdRetry + 2);

    const recovered = fake.latest();
    handlersFor(recovered).onLive();

    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().spot).not.toBeNull();
    expect(viewer.getState().overlay).not.toBeNull();

    viewer.stop();
  });

  it("retries immediately when the browser online event fires", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    handlersFor(fake.at(0)).onError(new Error("A offline"));
    handlersFor(fake.at(1)).onError(new Error("B offline"));
    expect(viewer.getState().totalOutage).toBe(true);

    const attemptsBeforeOnline = fake.created.length;
    viewer.handleOnline();

    expect(fake.created).toHaveLength(attemptsBeforeOnline + 1);
    handlersFor(fake.latest()).onLive();

    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().streamHealth).toBe("live");
  });

  it("enters total outage on a network drop and recovers immediately on online", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();

    viewer.handleOffline();

    expect(viewer.getState().totalOutage).toBe(true);
    expect(viewer.getState().spot).toBeNull();
    expect(fake.at(0).destroyed).toBe(true);

    viewer.handleOnline();
    handlersFor(fake.latest()).onLive();

    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().streamHealth).toBe("live");
  });
});
