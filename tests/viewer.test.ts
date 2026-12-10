import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type {
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../src/contracts.js";
import { ViewerController } from "../src/viewer/viewer.js";

function createFakeSlotFactory() {
  let loadedFeed: VideoFeed | null = null;
  let handlers: VideoSlotHandlers | null = null;
  let destroyed = false;

  const slot: VideoSlot = {
    load(feed, nextHandlers) {
      loadedFeed = feed;
      handlers = nextHandlers;
    },
    destroy() {
      destroyed = true;
    },
  };

  const factory: VideoSlotFactory = {
    create: () => slot,
  };

  return {
    factory,
    loadedFeed: () => loadedFeed,
    handlers: () => handlers,
    destroyed: () => destroyed,
  };
}

describe("ViewerController", () => {
  it("emits the first Catalog Spot's minimal overlay and starts its feed", () => {
    const fake = createFakeSlotFactory();
    const states: ViewerState[] = [];
    const viewer = new ViewerController({
      catalog: CATALOG,
      slots: fake.factory,
      onState: (state) => states.push(state),
    });

    const initial = viewer.start();
    const firstSpot = CATALOG[0];
    if (!firstSpot) {
      throw new Error("Expected Catalog to contain Spots");
    }

    expect(initial.spot).toBe(firstSpot);
    expect(initial.overlay).toEqual({
      name: firstSpot.name,
      region: firstSpot.region,
      feedType: "live",
    });
    expect(initial.streamHealth).toBe("unavailable");
    expect(initial.conditions).toBeNull();
    expect(states).toEqual([initial]);
    expect(fake.loadedFeed()).toEqual(firstSpot.feed);
  });

  it("reflects stream health changes from the video slot", () => {
    const fake = createFakeSlotFactory();
    const viewer = new ViewerController({
      catalog: CATALOG,
      slots: fake.factory,
    });

    viewer.start();
    fake.handlers()?.onError(new Error("stream failed"));
    expect(viewer.getState().streamHealth).toBe("unavailable");

    fake.handlers()?.onLive();
    expect(viewer.getState().streamHealth).toBe("live");
  });

  it("destroys the active video slot on stop", () => {
    const fake = createFakeSlotFactory();
    const viewer = new ViewerController({
      catalog: CATALOG,
      slots: fake.factory,
    });

    viewer.start();
    viewer.stop();

    expect(fake.destroyed()).toBe(true);
  });
});
