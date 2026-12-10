import type {
  Catalog,
  Overlay,
  Spot,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../contracts.js";

/** Fixed broadcast dwell per Spot. */
export const DWELL_MS = 20_000;
/** Standby preload starts this long before the dwell expires (within the 6-8 s window). */
export const PRELOAD_LEAD_MS = 7_000;
/** Smooth opacity crossfade between the outgoing and incoming video slots. */
export const CROSSFADE_MS = 900;
/** How often the dwell-progress hairline is refreshed. */
export const DWELL_PROGRESS_INTERVAL_MS = 200;

const EMPTY_STATE: ViewerState = {
  spot: null,
  overlay: null,
  streamHealth: "unavailable",
  conditions: null,
  dwellProgress: 0,
};

export interface ViewerControllerDeps {
  catalog: Catalog;
  slots: VideoSlotFactory;
  onState?: (state: ViewerState) => void;
}

interface ActiveSlot {
  slot: VideoSlot;
  spot: Spot;
  index: number;
}

interface StandbySlot extends ActiveSlot {
  ready: boolean;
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
 * Passive dual-slot viewer.
 *
 * Boots the first Catalog Spot, preloads the next Spot into a hidden standby
 * slot seven seconds before the 20 s dwell expires, and commits the switch only
 * after the standby confirms playback. The outgoing slot stays in the DOM for
 * the ~900 ms crossfade and is then destroyed.
 */
export class ViewerController {
  private readonly catalog: Catalog;
  private readonly slots: VideoSlotFactory;
  private readonly onState: ((state: ViewerState) => void) | undefined;
  private readonly pendingTeardown = new Map<ReturnType<typeof setTimeout>, VideoSlot>();
  private active: ActiveSlot | null = null;
  private standby: StandbySlot | null = null;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private dwellStartMs = 0;
  private dwellElapsed = false;
  private state: ViewerState = EMPTY_STATE;

  constructor(deps: ViewerControllerDeps) {
    this.catalog = deps.catalog;
    this.slots = deps.slots;
    this.onState = deps.onState;
  }

  start(): ViewerState {
    if (this.active) {
      this.stop();
    }

    const spot = this.catalog[0] ?? null;
    if (!spot) {
      this.emit(EMPTY_STATE);
      return this.state;
    }

    const slot = this.slots.create();
    this.active = { slot, spot, index: 0 };
    slot.activate?.();

    this.emit({
      spot,
      overlay: createOverlay(spot),
      streamHealth: "unavailable",
      conditions: null,
      dwellProgress: 0,
    });

    this.startDwell();
    slot.load(spot.feed, this.createHandlers(slot));

    return this.state;
  }

  stop(): void {
    this.clearDwellTimers();
    this.stopProgress();

    for (const [timer, slot] of this.pendingTeardown) {
      clearTimeout(timer);
      slot.destroy();
    }
    this.pendingTeardown.clear();

    this.active?.slot.destroy();
    this.standby?.slot.destroy();
    this.active = null;
    this.standby = null;
  }

  getState(): ViewerState {
    return this.state;
  }

  private createHandlers(slot: VideoSlot): VideoSlotHandlers {
    return {
      onLive: () => {
        this.handleLive(slot);
      },
      onError: () => {
        this.handleSlotError(slot);
      },
      onStall: () => {
        this.handleStall(slot);
      },
      onRecovered: () => {
        this.handleRecovered(slot);
      },
    };
  }

  private handleLive(slot: VideoSlot): void {
    if (this.active?.slot === slot) {
      if (this.state.streamHealth !== "live") {
        this.emit({ ...this.state, streamHealth: "live" });
      }
      return;
    }

    const standby = this.standby;
    if (standby?.slot !== slot) {
      return;
    }
    standby.ready = true;
    if (this.dwellElapsed) {
      this.commitIfReady();
    }
  }

  private handleSlotError(slot: VideoSlot): void {
    if (this.active?.slot === slot) {
      if (this.state.streamHealth !== "unavailable") {
        this.emit({ ...this.state, streamHealth: "unavailable" });
      }
      return;
    }

    if (this.standby?.slot === slot) {
      this.standby = null;
      slot.destroy();
    }
  }

  private handleStall(slot: VideoSlot): void {
    if (this.active?.slot === slot) {
      if (this.state.streamHealth !== "unavailable") {
        this.emit({ ...this.state, streamHealth: "unavailable" });
      }
      return;
    }

    if (this.standby?.slot === slot) {
      this.standby.ready = false;
    }
  }

  private handleRecovered(slot: VideoSlot): void {
    if (this.active?.slot === slot) {
      if (this.state.streamHealth !== "live") {
        this.emit({ ...this.state, streamHealth: "live" });
      }
      return;
    }

    const standby = this.standby;
    if (standby?.slot !== slot) {
      return;
    }
    standby.ready = true;
    if (this.dwellElapsed) {
      this.commitIfReady();
    }
  }

  private startDwell(): void {
    this.clearDwellTimers();
    this.stopProgress();
    this.dwellStartMs = Date.now();
    this.dwellElapsed = false;

    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      this.preloadNext();
    }, DWELL_MS - PRELOAD_LEAD_MS);

    this.deadlineTimer = setTimeout(() => {
      this.deadlineTimer = null;
      this.dwellElapsed = true;
      if (!this.standby) {
        this.preloadNext();
      }
      this.commitIfReady();
    }, DWELL_MS);

    this.scheduleProgressTick();
  }

  private preloadNext(): void {
    if (!this.active || this.standby) {
      return;
    }

    const nextIndex = (this.active.index + 1) % this.catalog.length;
    const spot = this.catalog[nextIndex];
    if (!spot) {
      return;
    }

    const slot = this.slots.create();
    this.standby = { slot, spot, index: nextIndex, ready: false };
    slot.load(spot.feed, this.createHandlers(slot));
  }

  private commitIfReady(): void {
    const standby = this.standby;
    const outgoing = this.active;
    if (!standby?.ready || !this.dwellElapsed || !outgoing) {
      return;
    }

    this.standby = null;
    this.active = { slot: standby.slot, spot: standby.spot, index: standby.index };
    standby.slot.activate?.();
    outgoing.slot.deactivate?.();
    this.scheduleTeardown(outgoing.slot);
    this.startDwell();
    this.emit({
      spot: standby.spot,
      overlay: createOverlay(standby.spot),
      streamHealth: "live",
      conditions: null,
      dwellProgress: 0,
    });
  }

  private scheduleTeardown(slot: VideoSlot): void {
    const timer = setTimeout(() => {
      this.pendingTeardown.delete(timer);
      slot.destroy();
    }, CROSSFADE_MS);
    this.pendingTeardown.set(timer, slot);
  }

  private scheduleProgressTick(): void {
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.tickProgress();
      if (Date.now() - this.dwellStartMs < DWELL_MS) {
        this.scheduleProgressTick();
      }
    }, DWELL_PROGRESS_INTERVAL_MS);
  }

  private tickProgress(): void {
    if (!this.active) {
      return;
    }
    const elapsed = Date.now() - this.dwellStartMs;
    const progress = Math.min(1, Math.max(0, elapsed / DWELL_MS));
    if (progress === this.state.dwellProgress) {
      return;
    }
    this.emit({ ...this.state, dwellProgress: progress });
  }

  private stopProgress(): void {
    if (this.progressTimer !== null) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private clearDwellTimers(): void {
    if (this.preloadTimer !== null) {
      clearTimeout(this.preloadTimer);
      this.preloadTimer = null;
    }
    if (this.deadlineTimer !== null) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = null;
    }
  }

  private emit(state: ViewerState): void {
    this.state = state;
    this.onState?.(state);
  }
}
