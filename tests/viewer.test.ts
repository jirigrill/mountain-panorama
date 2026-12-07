import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  VideoFeed,
  VideoSlot,
  VideoSlotCallbacks,
  VideoSlotFactory,
  ViewerState,
} from "../src/contracts.js";
import {
  CROSSFADE_MS,
  DWELL_MS,
  PRELOAD_LEAD_MS,
  ViewerController,
} from "../src/viewer/viewer.js";

class FakeVideoSlot implements VideoSlot {
  feed: VideoFeed | null = null;
  callbacks: VideoSlotCallbacks | null = null;
  destroyed = false;
  activated = false;

  load(feed: VideoFeed, callbacks: VideoSlotCallbacks): void {
    this.feed = feed;
    this.callbacks = callbacks;
  }

  activate(): void {
    this.activated = true;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

function createFakeFactory(): { factory: VideoSlotFactory; slots: FakeVideoSlot[] } {
  const slots: FakeVideoSlot[] = [];
  return {
    slots,
    factory: {
      create() {
        const slot = new FakeVideoSlot();
        slots.push(slot);
        return slot;
      },
    },
  };
}

const startedViewers: ViewerController[] = [];

afterEach(() => {
  for (const viewer of startedViewers.splice(0)) {
    viewer.destroy();
  }
  vi.useRealTimers();
});

function startViewer(): {
  viewer: ViewerController;
  slots: FakeVideoSlot[];
  emitted: ViewerState[];
} {
  const { factory, slots } = createFakeFactory();
  const viewer = new ViewerController({ catalog: CATALOG, createVideoSlot: factory });
  const emitted: ViewerState[] = [];
  viewer.subscribe((state) => emitted.push(state));
  viewer.start();
  startedViewers.push(viewer);
  return { viewer, slots, emitted };
}

function slotAt(slots: readonly FakeVideoSlot[], index: number): FakeVideoSlot {
  const slot = slots[index];
  if (slot === undefined) {
    throw new Error(`Expected a VideoSlot at index ${String(index)}`);
  }
  return slot;
}

function confirmLive(slot: FakeVideoSlot): void {
  if (slot.callbacks === null) {
    throw new Error("Expected the VideoSlot to have loaded");
  }
  slot.callbacks.onLive();
}

function spotIdAt(index: number): string | undefined {
  return CATALOG.spots[index]?.id;
}

describe("ViewerController", () => {
  it("emits the initial ViewerState for the first Catalog Spot without network access", () => {
    const { viewer, slots, emitted } = startViewer();

    expect(emitted).toHaveLength(1);
    const state = emitted[0];
    expect(state).toEqual(viewer.getState());
    expect(state?.spot?.id).toBe("lysa-hora-rokytnice");
    expect(state?.overlay).toEqual({
      name: "Lysá hora (Rokytnice n. J.)",
      region: "Krkonoše",
      feedType: "live",
    });
    expect(state?.streamHealth).toBe("live");

    expect(slots).toHaveLength(1);
    expect(slots[0]?.feed).toEqual(CATALOG.spots[0]?.feed);
    expect(slots[0]?.callbacks).not.toBeNull();
  });

  it("reports a failed active feed as unavailable", () => {
    const { viewer, slots, emitted } = startViewer();

    slots[0]?.callbacks?.onError(new Error("stream failed"));

    expect(emitted.map((state) => state.streamHealth)).toEqual(["live", "unavailable"]);
    expect(viewer.getState().streamHealth).toBe("unavailable");
  });

  it("treats a mid-playback stall as unavailable and recovery as live again", () => {
    const { viewer, slots, emitted } = startViewer();

    slots[0]?.callbacks?.onStall();
    expect(viewer.getState().streamHealth).toBe("unavailable");

    slots[0]?.callbacks?.onRecovered();
    expect(viewer.getState().streamHealth).toBe("live");
    expect(emitted.map((state) => state.streamHealth)).toEqual([
      "live",
      "unavailable",
      "live",
    ]);
  });

  it("does not create another VideoSlot when started twice", () => {
    const { viewer, slots } = startViewer();

    viewer.start();

    expect(slots).toHaveLength(1);
  });

  it("destroys the active VideoSlot and stops emitting after teardown", () => {
    const { viewer, slots, emitted } = startViewer();

    viewer.destroy();
    slots[0]?.callbacks?.onError(new Error("late error"));

    expect(slots[0]?.destroyed).toBe(true);
    expect(emitted).toHaveLength(1);
  });
});

describe("ViewerController cycling", () => {
  it("preloads the next Spot in a hidden standby slot before the dwell expires and switches only after onLive", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    expect(PRELOAD_LEAD_MS).toBeGreaterThanOrEqual(6000);
    expect(PRELOAD_LEAD_MS).toBeLessThanOrEqual(8000);
    expect(CROSSFADE_MS).toBe(900);

    confirmLive(slotAt(slots, 0));
    expect(slotAt(slots, 0).activated).toBe(true);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS - 1);
    expect(slots).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);
    expect(slotAt(slots, 1).activated).toBe(false);

    // The standby confirms playback early; the switch must still wait for the dwell to expire.
    confirmLive(slotAt(slots, 1));
    expect(slotAt(slots, 1).activated).toBe(false);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    vi.advanceTimersByTime(PRELOAD_LEAD_MS - 1);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    vi.advanceTimersByTime(1);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(slotAt(slots, 1).activated).toBe(true);
    expect(emitted.map((state) => state.spot?.id)).toEqual([spotIdAt(0), spotIdAt(1)]);

    // The outgoing slot stays visible for the 900 ms crossfade, then is torn down.
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(CROSSFADE_MS - 1);
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(false);

    viewer.destroy();
  });

  it("waits for standby onLive when the dwell expires before playback confirms", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    vi.advanceTimersByTime(DWELL_MS);
    expect(slots).toHaveLength(2);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));

    viewer.destroy();
  });

  it("cycles through every Catalog Spot in deterministic region-grouped order and wraps", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();
    const visited = [viewer.getState().spot?.id];

    for (let step = 0; step < CATALOG.spots.length; step += 1) {
      vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
      confirmLive(slotAt(slots, slots.length - 1));
      vi.advanceTimersByTime(PRELOAD_LEAD_MS);
      visited.push(viewer.getState().spot?.id);
    }

    expect(visited).toEqual([
      ...CATALOG.spots.map((spot) => spot.id),
      spotIdAt(0),
    ]);

    viewer.destroy();
  });

  it("destroys the active and pending standby slots and clears cycle timers on teardown", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(slots).toHaveLength(2);

    viewer.destroy();
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(true);

    vi.advanceTimersByTime(DWELL_MS * 3);
    expect(slots).toHaveLength(2);
  });

  it("destroys the outgoing slot immediately when torn down mid-crossfade", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    vi.advanceTimersByTime(DWELL_MS);
    confirmLive(slotAt(slots, 1));
    expect(slotAt(slots, 0).destroyed).toBe(false);

    viewer.destroy();
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(true);

    vi.advanceTimersByTime(CROSSFADE_MS);
    expect(slots).toHaveLength(2);
  });
});
