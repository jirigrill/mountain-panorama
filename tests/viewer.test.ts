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

describe("ViewerController", () => {
  it("emits the initial ViewerState for the first Catalog Spot without network access", () => {
    const { factory, slots } = createFakeFactory();
    const viewer = new ViewerController({ catalog: CATALOG, createVideoSlot: factory });
    const emitted: ViewerState[] = [];
    viewer.subscribe((state) => emitted.push(state));

    viewer.start();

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
    const { factory, slots } = createFakeFactory();
    const viewer = new ViewerController({ catalog: CATALOG, createVideoSlot: factory });
    const health: ViewerState["streamHealth"][] = [];
    viewer.subscribe((state) => health.push(state.streamHealth));

    viewer.start();
    slots[0]?.callbacks?.onError(new Error("stream failed"));

    expect(health).toEqual(["live", "unavailable"]);
    expect(viewer.getState().streamHealth).toBe("unavailable");
  });

  it("destroys the active VideoSlot on teardown", () => {
    const { factory, slots } = createFakeFactory();
    const viewer = new ViewerController({ catalog: CATALOG, createVideoSlot: factory });

    viewer.start();
    viewer.destroy();

    expect(slots[0]?.destroyed).toBe(true);
  });
});
