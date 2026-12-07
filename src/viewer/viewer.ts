import type {
  Catalog,
  Overlay,
  Spot,
  StreamHealth,
  ViewerState,
  VideoSlot,
  VideoSlotFactory,
} from "../contracts.js";

/** Fixed dwell window for every Spot in the tour. */
export const DWELL_MS = 20_000;

/** How long before the dwell expires the next Spot starts preloading. */
export const PRELOAD_LEAD_MS = 7_000;

/** Crossfade window during which the outgoing slot stays visible. */
export const CROSSFADE_MS = 900;

const PRELOAD_AFTER_MS = DWELL_MS - PRELOAD_LEAD_MS;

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
 * Cycles continuously through the Catalog with two HLS slots: an active slot
 * showing the current Spot and a hidden standby slot preloading the next one.
 *
 * A switch is committed at dwell expiry only after the standby confirms
 * playback (`onLive`); the outgoing slot stays visible for the crossfade and
 * is then torn down. All timers are bounded to the fixed Catalog lifetime.
 */
export class ViewerController {
  private state: ViewerState = {
    spot: null,
    overlay: null,
    streamHealth: "unavailable",
  };

  private readonly listeners = new Set<(state: ViewerState) => void>();
  private activeSlot: VideoSlot | null = null;
  private standbySlot: VideoSlot | null = null;
  private standbySpotIndex: number | null = null;
  private standbyLive = false;
  private dwellExpired = false;
  private currentIndex = -1;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private dwellTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly crossfadeTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly outgoingSlots = new Set<VideoSlot>();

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
    if (this.activeSlot !== null) {
      return;
    }

    const spot = this.deps.catalog.spots[0];
    if (spot === undefined) {
      this.emit(this.state);
      return;
    }

    this.currentIndex = 0;
    const slot = this.deps.createVideoSlot.create();
    this.activeSlot = slot;
    // Boot optimistically as live; the slot downgrades to unavailable on error or stall.
    this.emit({ spot, overlay: toOverlay(spot), streamHealth: "live" });
    this.loadSlot(slot, spot);
    this.scheduleCycle();
  }

  destroy(): void {
    this.clearCycleTimers();
    for (const timer of this.crossfadeTimers) {
      clearTimeout(timer);
    }
    this.crossfadeTimers.clear();

    const slots: readonly (VideoSlot | null)[] = [
      this.activeSlot,
      this.standbySlot,
      ...this.outgoingSlots,
    ];
    this.activeSlot = null;
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    this.outgoingSlots.clear();
    for (const slot of slots) {
      slot?.destroy();
    }
    this.listeners.clear();
  }

  private loadSlot(slot: VideoSlot, spot: Spot): void {
    slot.load(spot.feed, {
      onLive: () => {
        this.handleLive(slot);
      },
      onError: () => {
        this.handleError(slot);
      },
      onStall: () => {
        this.handleStall(slot);
      },
      onRecovered: () => {
        this.handleRecovered(slot);
      },
    });
  }

  private scheduleCycle(): void {
    this.clearCycleTimers();
    this.dwellExpired = false;

    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      this.preloadNext();
    }, PRELOAD_AFTER_MS);

    this.dwellTimer = setTimeout(() => {
      this.dwellTimer = null;
      this.handleDwellExpired();
    }, DWELL_MS);
  }

  private clearCycleTimers(): void {
    if (this.preloadTimer !== null) {
      clearTimeout(this.preloadTimer);
      this.preloadTimer = null;
    }
    if (this.dwellTimer !== null) {
      clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    }
  }

  private preloadNext(): void {
    if (this.standbySlot !== null) {
      return;
    }

    const spots = this.deps.catalog.spots;
    if (spots.length === 0) {
      return;
    }

    const nextIndex = (this.currentIndex + 1) % spots.length;
    const spot = spots[nextIndex];
    if (spot === undefined) {
      return;
    }

    const slot = this.deps.createVideoSlot.create();
    this.standbySlot = slot;
    this.standbySpotIndex = nextIndex;
    this.standbyLive = false;
    this.loadSlot(slot, spot);
  }

  private handleDwellExpired(): void {
    this.dwellExpired = true;
    if (this.standbyLive) {
      this.commitStandby();
      return;
    }
    // A standby may have failed before the dwell expired; give the next Spot
    // another chance without disturbing the active slot.
    if (this.standbySlot === null) {
      this.preloadNext();
    }
  }

  private commitStandby(): void {
    const slot = this.standbySlot;
    const nextIndex = this.standbySpotIndex;
    const spot = nextIndex === null ? undefined : this.deps.catalog.spots[nextIndex];
    if (slot === null || nextIndex === null || spot === undefined) {
      return;
    }

    const outgoing = this.activeSlot;
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    this.activeSlot = slot;
    this.currentIndex = nextIndex;

    slot.activate?.();
    this.emit({ spot, overlay: toOverlay(spot), streamHealth: "live" });
    this.scheduleCycle();

    if (outgoing !== null) {
      this.scheduleRemoval(outgoing);
    }
  }

  private scheduleRemoval(slot: VideoSlot): void {
    this.outgoingSlots.add(slot);
    const timer = setTimeout(() => {
      this.crossfadeTimers.delete(timer);
      this.outgoingSlots.delete(slot);
      slot.destroy();
    }, CROSSFADE_MS);
    this.crossfadeTimers.add(timer);
  }

  private handleLive(slot: VideoSlot): void {
    if (this.activeSlot === slot) {
      slot.activate?.();
      this.updateHealth(slot, "live");
      return;
    }
    if (this.standbySlot !== slot) {
      return;
    }
    this.standbyLive = true;
    if (this.dwellExpired) {
      this.commitStandby();
    }
  }

  private handleError(slot: VideoSlot): void {
    if (this.activeSlot === slot) {
      this.updateHealth(slot, "unavailable");
      return;
    }
    if (this.standbySlot === slot) {
      this.discardStandby();
      this.rescheduleAfterDwellExpiry();
    }
  }

  private handleStall(slot: VideoSlot): void {
    if (this.activeSlot === slot) {
      this.updateHealth(slot, "unavailable");
      return;
    }
    // A standby that confirmed playback and then stalled must never be
    // committed as live; discard it and let a fresh onLive re-arm the switch.
    if (this.standbySlot === slot && this.standbyLive) {
      this.discardStandby();
      this.rescheduleAfterDwellExpiry();
    }
  }

  private handleRecovered(slot: VideoSlot): void {
    if (this.activeSlot === slot) {
      this.updateHealth(slot, "live");
    }
  }

  private discardStandby(): void {
    const slot = this.standbySlot;
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    slot?.destroy();
  }

  /**
   * A standby lost after the dwell already expired would otherwise leave the
   * tour with no pending timer. Re-arm a full cycle for the current Spot so the
   * tour keeps making progress instead of latching on the old feed.
   */
  private rescheduleAfterDwellExpiry(): void {
    if (this.dwellExpired) {
      this.scheduleCycle();
    }
  }

  private updateHealth(slot: VideoSlot, streamHealth: StreamHealth): void {
    if (
      this.activeSlot !== slot ||
      this.state.spot === null ||
      this.state.streamHealth === streamHealth
    ) {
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
