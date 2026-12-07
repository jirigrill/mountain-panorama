import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  VideoFeed,
  VideoSlot,
  VideoSlotCallbacks,
  VideoSlotFactory,
  ViewerState,
} from "../src/contracts.js";
import { ViewerController } from "../src/viewer/viewer.js";

class FakeVideoSlot implements VideoSlot {
  feed: VideoFeed | null = null;
  callbacks: VideoSlotCallbacks | null = null;
  destroyed = false;

  load(feed: VideoFeed, callbacks: VideoSlotCallbacks): void {
    this.feed = feed;
    this.callbacks = callbacks;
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
  return { viewer, slots, emitted };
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
