import type {
  Catalog,
  Overlay,
  Spot,
  VideoSlot,
  VideoSlotFactory,
  ViewerState,
} from "../contracts.js";

export interface ViewerControllerDeps {
  catalog: Catalog;
  slots: VideoSlotFactory;
  onState?: (state: ViewerState) => void;
}

/** Milestone 1 lower-third data: identity and feed type only, with no empty metric slots. */
export function createOverlay(spot: Spot): Overlay {
  return {
    name: spot.name,
    region: spot.region,
    feedType: spot.feed.feedType,
  };
}

/**
 * Minimal v1 viewer controller.
 *
 * Boots the first Catalog Spot, starts its HLS VideoSlot, and emits plain
 * ViewerState snapshots. Cycling, cooldowns, and Conditions arrive in later tickets.
 */
export class ViewerController {
  private readonly catalog: Catalog;
  private readonly slots: VideoSlotFactory;
  private readonly onState: ((state: ViewerState) => void) | undefined;
  private slot: VideoSlot | null = null;
  private state: ViewerState = {
    spot: null,
    overlay: null,
    streamHealth: "unavailable",
    conditions: null,
  };

  constructor(deps: ViewerControllerDeps) {
    this.catalog = deps.catalog;
    this.slots = deps.slots;
    this.onState = deps.onState;
  }

  start(): ViewerState {
    const spot = this.catalog[0] ?? null;
    if (!spot) {
      this.emit({
        spot: null,
        overlay: null,
        streamHealth: "unavailable",
        conditions: null,
      });
      return this.state;
    }

    const slot = this.slots.create();
    this.slot = slot;
    this.emit({
      spot,
      overlay: createOverlay(spot),
      streamHealth: "unavailable",
      conditions: null,
    });

    slot.load(spot.feed, {
      onLive: () => {
        this.emit({ ...this.state, streamHealth: "live" });
      },
      onError: () => {
        this.emit({ ...this.state, streamHealth: "unavailable" });
      },
      onStall: () => {
        this.emit({ ...this.state, streamHealth: "unavailable" });
      },
      onRecovered: () => {
        this.emit({ ...this.state, streamHealth: "live" });
      },
    });

    return this.state;
  }

  stop(): void {
    this.slot?.destroy();
    this.slot = null;
  }

  getState(): ViewerState {
    return this.state;
  }

  private emit(state: ViewerState): void {
    this.state = state;
    this.onState?.(state);
  }
}
