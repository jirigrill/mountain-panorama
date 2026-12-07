import type {
  Catalog,
  Overlay,
  Spot,
  StreamHealth,
  ViewerState,
  VideoSlot,
  VideoSlotFactory,
} from "../contracts.js";

export interface ViewerControllerDeps {
  readonly catalog: Catalog;
  readonly createVideoSlot: VideoSlotFactory;
}

function toOverlay(spot: Spot): Overlay {
  return {
    name: spot.name,
    region: spot.region,
    feedType: spot.feed.type,
  };
}

/**
 * Boots the first Catalog Spot and exposes plain ViewerState snapshots.
 *
 * This ticket only covers the initial Spot; dwell cycling, dual-slot
 * preloading, and outage recovery belong to later tickets.
 */
export class ViewerController {
  private state: ViewerState = {
    spot: null,
    overlay: null,
    streamHealth: "unavailable",
  };

  private readonly listeners = new Set<(state: ViewerState) => void>();
  private slot: VideoSlot | null = null;

  constructor(private readonly deps: ViewerControllerDeps) {}

  subscribe(listener: (state: ViewerState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): ViewerState {
    return this.state;
  }

  start(): void {
    if (this.slot !== null) {
      return;
    }

    const spot = this.deps.catalog.spots[0] ?? null;
    if (spot === null) {
      this.emit(this.state);
      return;
    }

    const slot = this.deps.createVideoSlot.create();
    this.slot = slot;
    // Boot optimistically as live; the slot downgrades to unavailable on error or stall.
    this.emit({ spot, overlay: toOverlay(spot), streamHealth: "live" });

    slot.load(spot.feed, {
      onLive: () => {
        this.updateHealth(slot, "live");
      },
      onError: () => {
        this.updateHealth(slot, "unavailable");
      },
      onStall: () => {
        this.updateHealth(slot, "unavailable");
      },
      onRecovered: () => {
        this.updateHealth(slot, "live");
      },
    });
  }

  destroy(): void {
    this.slot?.destroy();
    this.slot = null;
    this.listeners.clear();
  }

  private updateHealth(slot: VideoSlot, streamHealth: StreamHealth): void {
    if (this.slot !== slot || this.state.spot === null || this.state.streamHealth === streamHealth) {
      return;
    }
    this.emit({ ...this.state, streamHealth });
  }

  private emit(state: ViewerState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
