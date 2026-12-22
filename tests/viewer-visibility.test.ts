import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG as FULL_CATALOG } from "../src/catalog.js";
import type {
  Catalog,
  Spot,
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../src/contracts.js";
import {
  COOLDOWN_STEPS_MS,
  CROSSFADE_MS,
  DWELL_MS,
  HIDDEN_PAUSE_LIMIT_MS,
  OUTAGE_BACKOFF_STEPS_MS,
  PRELOAD_LEAD_MS,
  STALL_TIMEOUT_MS,
  STARTUP_TIMEOUT_MS,
  ViewerController,
} from "../src/viewer/viewer.js";

const CATALOG: Catalog = FULL_CATALOG.filter(
  (spot) => spot.feed.feedType === "live",
);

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

function createViewer(catalog: Catalog = CATALOG, onState?: (state: ViewerState) => void) {
  const fake = createFakeSlotFactory();
  const viewer = new ViewerController({
    catalog,
    slots: fake.factory,
    fetch: () => Promise.resolve(new Response("{}", { status: 503 })),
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
  return [spotAt(CATALOG, 0), spotAt(CATALOG, 1)];
}

describe("ViewerController visibility lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts directly paused without loading a VideoFeed when the tab is already hidden", () => {
    const { fake, viewer } = createViewer();

    const initial = viewer.start(true);
    const spot = spotAt(CATALOG, 0);

    expect(fake.created).toHaveLength(0);
    expect(initial.spot).toBe(spot);
    expect(initial.overlay?.name).toBe(spot.name);
    expect(initial.totalOutage).toBe(false);

    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    expect(fake.created).toHaveLength(0);

    viewer.handleVisibilityChange(false);

    expect(fake.created).toHaveLength(1);
    expect(fake.at(0).feed).toEqual(spot.feed);
    expect(fake.at(0).active).toBe(true);
    expect(viewer.getState().spot).toBe(spot);
    expect(viewer.getState().dwellProgress).toBe(0);

    viewer.stop();
  });

  it("keeps playing and cycling through the hidden grace window without penalties or teardown", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(fake.created).toHaveLength(2);
    handlersFor(fake.at(1)).onLive();
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);

    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().totalOutage).toBe(false);
    expect(fake.at(0).destroyed).toBe(false);

    vi.advanceTimersByTime(CROSSFADE_MS);
    expect(fake.at(0).destroyed).toBe(true);

    vi.advanceTimersByTime(10_000);
    expect(fake.created).toHaveLength(2);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 1));
    expect(viewer.getState().totalOutage).toBe(false);

    viewer.stop();
  });

  it("keeps slots untouched when the tab returns before the pause phase", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(10_000);
    viewer.handleVisibilityChange(false);

    expect(fake.created).toHaveLength(1);
    expect(fake.at(0).destroyed).toBe(false);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().dwellProgress).toBeCloseTo(0.5, 2);

    handlersFor(fake.at(0)).onError(new Error("decoder failed"));

    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(fake.created).toHaveLength(2);

    viewer.stop();
  });

  it("pauses and releases every slot after the 60 s hidden limit without entering total outage", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    const overlayBeforePause = viewer.getState().overlay;
    viewer.handleVisibilityChange(true);

    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);

    expect(fake.created).toHaveLength(2);
    expect(fake.created.every((slot) => slot.destroyed)).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().overlay?.name).toBe(overlayBeforePause?.name);
    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().dwellProgress).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    expect(fake.created).toHaveLength(2);

    viewer.handleVisibilityChange(false);

    expect(fake.created).toHaveLength(3);
    expect(fake.latest().feed).toEqual(spotAt(CATALOG, 0).feed);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().dwellProgress).toBe(0);

    vi.advanceTimersByTime(10_000);
    expect(viewer.getState().dwellProgress).toBeCloseTo(0.5, 2);

    viewer.stop();
  });

  it("pauses on a hidden standby error without penalising the failed Spot", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);

    handlersFor(fake.at(1)).onError(new Error("standby throttled"));

    expect(fake.at(0).destroyed).toBe(true);
    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(viewer.getState().totalOutage).toBe(false);

    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    expect(fake.created).toHaveLength(2);

    viewer.handleVisibilityChange(false);
    expect(fake.latest().feed).toEqual(spotAt(CATALOG, 0).feed);
    handlersFor(fake.latest()).onLive();

    // The standby failure was never recorded, so it stays the next healthy candidate.
    handlersFor(fake.latest()).onError(new Error("resumed feed failed"));
    expect(fake.latest().feed).toEqual(spotAt(CATALOG, 1).feed);

    handlersFor(fake.latest()).onLive();
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 1));

    viewer.stop();
  });

  it("pauses when the active feed times out its hidden stall window", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);

    handlersFor(fake.at(0)).onStall();
    vi.advanceTimersByTime(STALL_TIMEOUT_MS);

    expect(fake.at(0).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().totalOutage).toBe(false);

    viewer.handleVisibilityChange(false);
    expect(fake.latest().feed).toEqual(spotAt(CATALOG, 0).feed);

    viewer.stop();
  });

  it("pauses when a hidden standby exceeds its startup timeout", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);

    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS);

    expect(fake.at(0).destroyed).toBe(true);
    expect(fake.at(1).destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().totalOutage).toBe(false);

    viewer.stop();
  });

  it("pauses instead of entering total outage when a resumed Spot hits its dwell deadline while hidden", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    // Every other Spot is now cooling for the first 5 minute step.
    handlersFor(fake.at(1)).onError(new Error("B cooling"));

    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));

    viewer.handleVisibilityChange(false);
    const resumed = fake.latest();
    expect(resumed.feed).toEqual(spotAt(catalog, 0).feed);
    expect(viewer.getState().streamHealth).toBe("unavailable");

    // Re-hide before the resumed Spot confirms onLive, then let its dwell expire.
    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(DWELL_MS + 1);

    expect(resumed.destroyed).toBe(true);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));
    expect(viewer.getState().overlay?.name).toBe(spotAt(catalog, 0).name);
    expect(viewer.getState().totalOutage).toBe(false);

    viewer.stop();
  });

  it("suspends total-outage retries while hidden and probes immediately on return", () => {
    const catalog = twoSpotCatalog();
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    handlersFor(fake.at(0)).onError(new Error("A offline"));
    handlersFor(fake.at(1)).onError(new Error("B offline"));
    expect(viewer.getState().totalOutage).toBe(true);

    viewer.handleVisibilityChange(true);
    const attemptsBeforeHidden = fake.created.length;

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[2] * 2);
    expect(fake.created).toHaveLength(attemptsBeforeHidden);

    viewer.handleVisibilityChange(false);
    expect(fake.created).toHaveLength(attemptsBeforeHidden + 1);

    handlersFor(fake.latest()).onError(new Error("probe failed"));
    const attemptsAfterProbe = fake.created.length;

    vi.advanceTimersByTime(OUTAGE_BACKOFF_STEPS_MS[0] - 1);
    expect(fake.created).toHaveLength(attemptsAfterProbe);
    vi.advanceTimersByTime(1);
    expect(fake.created).toHaveLength(attemptsAfterProbe + 1);

    viewer.stop();
  });

  it("stays paused across offline and online transitions while hidden, then resumes on the same Spot", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);

    viewer.handleOffline();
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));
    expect(viewer.getState().totalOutage).toBe(false);
    expect(fake.at(0).destroyed).toBe(true);

    viewer.handleOnline();
    vi.advanceTimersByTime(10_000);
    expect(fake.created).toHaveLength(1);
    expect(viewer.getState().spot).toBe(spotAt(CATALOG, 0));

    viewer.handleVisibilityChange(false);
    expect(fake.created).toHaveLength(2);
    expect(fake.latest().feed).toEqual(spotAt(CATALOG, 0).feed);

    viewer.stop();
  });

  it("enters outage on return while still offline and recovers immediately when online", () => {
    const { fake, viewer } = createViewer();

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    viewer.handleVisibilityChange(true);
    viewer.handleOffline();

    viewer.handleVisibilityChange(false);

    expect(viewer.getState().totalOutage).toBe(true);
    expect(viewer.getState().spot).toBeNull();
    expect(fake.created).toHaveLength(1);

    viewer.handleOnline();
    expect(fake.created).toHaveLength(2);
    handlersFor(fake.latest()).onLive();

    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().spot).not.toBeNull();

    viewer.stop();
  });

  it("ages pre-existing cooldowns in wall-clock time across a hidden pause", () => {
    vi.setSystemTime(0);
    const catalog: Catalog = [spotAt(CATALOG, 0), spotAt(CATALOG, 1)];
    const { fake, viewer } = createViewer(catalog);

    viewer.start();
    handlersFor(fake.at(0)).onLive();
    handlersFor(fake.at(0)).onError(new Error("A offline"));
    handlersFor(fake.at(1)).onLive();
    expect(viewer.getState().spot).toBe(spotAt(catalog, 1));

    viewer.handleVisibilityChange(true);
    vi.advanceTimersByTime(HIDDEN_PAUSE_LIMIT_MS);
    viewer.handleVisibilityChange(false);
    expect(viewer.getState().spot).toBe(spotAt(catalog, 1));
    handlersFor(fake.latest()).onLive();

    // A is still cooling at the first preload after the hidden pause.
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 1).feed);
    const attemptsWhileCooling = fake.created.length;

    // One millisecond before the wall-clock cooldown elapses, A is still skipped.
    vi.advanceTimersByTime(
      COOLDOWN_STEPS_MS[0] -
        HIDDEN_PAUSE_LIMIT_MS -
        (DWELL_MS - PRELOAD_LEAD_MS) -
        1,
    );
    expect(fake.created).toHaveLength(attemptsWhileCooling);

    // Exactly one cooldown step after its original failure, A is attempted again.
    vi.advanceTimersByTime(1);
    expect(fake.latest().feed).toEqual(spotAt(catalog, 0).feed);

    handlersFor(fake.latest()).onLive();
    expect(viewer.getState().spot).toBe(spotAt(catalog, 0));

    viewer.stop();
  });
});
