import { backoffFor } from "../backoff.js";
import { ConditionsClient } from "../conditions/client.js";
import { displayConditions } from "../conditions/overlay.js";
import type {
  Catalog,
  Conditions,
  FetchFn,
  NetworkStatus,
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

/** A standby feed must confirm playback within this window or it is skipped. */
export const STARTUP_TIMEOUT_MS = 8_000;

/** An active feed must recover from a stall within this window or it is replaced. */
export const STALL_TIMEOUT_MS = 5_000;

/** Per-Spot exponential cooldown after a failure, capped at 30 minutes. */
export const COOLDOWN_STEPS_MS = [300_000, 900_000, 1_800_000] as const;

/** Total-outage retry backoff, capped at 60 seconds. */
export const OUTAGE_BACKOFF_MS = [15_000, 30_000, 60_000] as const;

const PRELOAD_AFTER_MS = DWELL_MS - PRELOAD_LEAD_MS;

type Timer = ReturnType<typeof setTimeout>;

interface CooldownRecord {
  readonly failures: number;
  readonly untilMs: number;
}

export interface ViewerControllerDeps {
  readonly catalog: Catalog;
  readonly createVideoSlot: VideoSlotFactory;
  readonly fetch: FetchFn;
  readonly network?: NetworkStatus;
}

function toOverlay(spot: Spot, conditions: Conditions | undefined): Overlay {
  const displayed = displayConditions(conditions);
  return {
    name: spot.name,
    region: spot.region,
    feedType: spot.feed.type,
    elevationMeters: spot.elevationMeters,
    ...(spot.operator === undefined ? {} : { operator: spot.operator }),
    ...(displayed === undefined ? {} : { conditions: displayed }),
  };
}

/**
 * Cycles continuously through the Catalog with two HLS slots: an active slot
 * showing the current Spot and a hidden standby slot preloading the next one.
 *
 * A switch is committed at dwell expiry only after the standby confirms
 * playback (`onLive`). Failed or timed-out standbys are marked unavailable,
 * enter a capped per-Spot cooldown, and are skipped invisibly. A stalled or
 * errored active feed is replaced early. When every Spot is unavailable the
 * controller emits a total-outage state and retries on a capped backoff, or
 * immediately when the injected network seam reports `online`.
 */
export class ViewerController {
  private state: ViewerState = {
    spot: null,
    overlay: null,
    streamHealth: "unavailable",
    dwellStartedAtMs: 0,
    totalOutage: false,
  };

  private readonly listeners = new Set<(state: ViewerState) => void>();
  private readonly cooldowns = new Map<string, CooldownRecord>();
  private readonly crossfadeTimers = new Set<Timer>();
  private readonly outgoingSlots = new Set<VideoSlot>();
  private readonly conditions: ConditionsClient;

  private started = false;
  private destroyed = false;
  private totalOutage = false;
  private activeSlot: VideoSlot | null = null;
  private standbySlot: VideoSlot | null = null;
  private standbySpotIndex: number | null = null;
  private standbyLive = false;
  private activeLive = false;
  private activeHealth: StreamHealth | null = null;
  private currentIndex = -1;
  private dwellExpired = false;
  private dwellStartedAtMs = 0;
  private preloadTimer: Timer | null = null;
  private dwellTimer: Timer | null = null;
  private activeStartupTimer: Timer | null = null;
  private standbyStartupTimer: Timer | null = null;
  private stallTimer: Timer | null = null;
  private recoverySlot: VideoSlot | null = null;
  private recoveryIndex: number | null = null;
  private recoveryStartupTimer: Timer | null = null;
  private outageTimer: Timer | null = null;
  private outageAttempt = 0;
  private outageCursor = -1;
  private unsubscribeOnline: (() => void) | null = null;

  constructor(private readonly deps: ViewerControllerDeps) {
    this.conditions = new ConditionsClient({
      fetch: deps.fetch,
      maxEntries: deps.catalog.spots.length,
    });
  }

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
    if (this.started) {
      return;
    }
    this.started = true;
    this.unsubscribeOnline = this.deps.network?.onOnline(this.handleOnline) ?? null;

    const index = this.findFirstEligible();
    if (index === null) {
      this.enterOutage();
      return;
    }
    this.beginActive(index);
  }

  destroy(): void {
    this.destroyed = true;
    this.conditions.destroy();
    this.unsubscribeOnline?.();
    this.unsubscribeOnline = null;
    this.clearCycleTimers();
    this.clearActiveStartup();
    this.clearStandbyStartup();
    this.clearStallTimer();
    this.clearRecoveryStartup();
    this.clearOutageTimer();
    this.clearCrossfadeTimers();

    const slots: readonly (VideoSlot | null)[] = [
      this.activeSlot,
      this.standbySlot,
      this.recoverySlot,
      ...this.outgoingSlots,
    ];
    this.activeSlot = null;
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    this.recoverySlot = null;
    this.recoveryIndex = null;
    this.outgoingSlots.clear();
    this.cooldowns.clear();
    for (const slot of slots) {
      slot?.destroy();
    }
    this.listeners.clear();
  }

  private beginActive(index: number): void {
    const spot = this.deps.catalog.spots[index];
    if (spot === undefined) {
      return;
    }

    const slot = this.deps.createVideoSlot.create();
    this.activeSlot = slot;
    this.currentIndex = index;
    this.activeHealth = "live";
    this.activeLive = false;
    this.dwellExpired = false;
    this.loadSlot(slot, spot);
    this.armActiveStartup(slot);
    this.scheduleCycle();
    // Boot optimistically as live; the slot downgrades to unavailable on error or stall.
    this.emit({
      spot,
      overlay: this.overlayFor(spot),
      streamHealth: "live",
      dwellStartedAtMs: this.dwellStartedAtMs,
      totalOutage: false,
    });
    this.requestConditions(spot);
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
    this.dwellStartedAtMs = Date.now();

    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      this.preloadNext();
    }, PRELOAD_AFTER_MS);

    this.dwellTimer = setTimeout(() => {
      this.dwellTimer = null;
      this.handleDwellExpired();
    }, DWELL_MS);
  }

  /**
   * Extends the current Spot's dwell when no next Spot is eligible. Emits a
   * fresh state so the Overlay restarts its one-shot remaining-time animation
   * instead of freezing the hairline at full for the whole extension.
   */
  private rearmDwell(): void {
    this.scheduleCycle();
    if (this.totalOutage || this.state.spot === null || this.state.overlay === null) {
      return;
    }
    this.emit({ ...this.state, dwellStartedAtMs: this.dwellStartedAtMs });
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
    if (this.totalOutage || this.standbySlot !== null) {
      return;
    }

    const nextIndex = this.findNextEligible(this.currentIndex);
    if (nextIndex === null) {
      if (this.activeSlot === null || this.activeHealth !== "live") {
        this.enterOutage();
        return;
      }
      if (this.dwellExpired) {
        this.rearmDwell();
      }
      return;
    }

    const spot = this.deps.catalog.spots[nextIndex];
    if (spot === undefined) {
      return;
    }

    const slot = this.deps.createVideoSlot.create();
    this.standbySlot = slot;
    this.standbySpotIndex = nextIndex;
    this.standbyLive = false;
    this.loadSlot(slot, spot);
    this.armStandbyStartup(slot);
    this.requestConditions(spot);
  }

  private handleDwellExpired(): void {
    this.dwellExpired = true;
    if (this.standbyLive) {
      this.commitStandby();
      return;
    }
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
    this.clearStandbyStartup();
    this.clearActiveStartup();
    this.clearStallTimer();
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    this.activeSlot = slot;
    this.currentIndex = nextIndex;
    this.activeHealth = "live";
    this.activeLive = true;
    this.markLive(spot);

    slot.activate?.();
    this.scheduleCycle();
    this.emit({
      spot,
      overlay: this.overlayFor(spot),
      streamHealth: "live",
      dwellStartedAtMs: this.dwellStartedAtMs,
      totalOutage: false,
    });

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
    if (this.recoverySlot === slot) {
      this.completeOutageRecovery(slot);
      return;
    }
    if (this.activeSlot === slot) {
      this.clearActiveStartup();
      this.activeLive = true;
      slot.activate?.();
      const spot = this.currentSpot();
      if (spot !== null) {
        this.markLive(spot);
      }
      this.emitHealth("live");
      return;
    }
    if (this.standbySlot !== slot) {
      return;
    }
    this.clearStandbyStartup();
    this.standbyLive = true;
    const spot = this.standbySpot();
    if (spot !== null) {
      this.markLive(spot);
    }
    if (this.dwellExpired) {
      this.commitStandby();
    }
  }

  private handleError(slot: VideoSlot): void {
    if (this.recoverySlot === slot) {
      this.failOutageRecovery(slot);
      return;
    }
    if (this.activeSlot === slot) {
      this.failActive();
      return;
    }
    if (this.standbySlot === slot) {
      this.failStandby(slot);
    }
  }

  private handleStall(slot: VideoSlot): void {
    if (this.recoverySlot === slot) {
      return;
    }
    if (this.activeSlot === slot) {
      if (!this.activeLive || this.stallTimer !== null) {
        return;
      }
      this.stallTimer = setTimeout(() => {
        this.stallTimer = null;
        this.failActive();
      }, STALL_TIMEOUT_MS);
      return;
    }
    // A standby that already confirmed playback and then stalled must never be
    // committed as live; its Spot is skipped and a fresh candidate is loaded.
    if (this.standbySlot === slot && this.standbyLive) {
      this.failStandby(slot);
    }
  }

  private handleRecovered(slot: VideoSlot): void {
    if (this.activeSlot !== slot) {
      return;
    }
    this.clearStallTimer();
    if (!this.activeLive) {
      return;
    }
    const spot = this.currentSpot();
    if (spot !== null) {
      this.markLive(spot);
    }
    this.emitHealth("live");
  }

  private failActive(): void {
    const spot = this.currentSpot();
    if (spot === null) {
      return;
    }

    this.clearActiveStartup();
    this.clearStallTimer();
    this.activeLive = false;
    this.markUnavailable(spot);
    this.emitHealth("unavailable");
    this.clearCycleTimers();
    this.dwellExpired = true;

    if (this.standbySlot !== null) {
      if (this.standbyLive) {
        this.commitStandby();
      }
      return;
    }
    this.preloadNext();
  }

  private failStandby(slot: VideoSlot): void {
    if (this.standbySlot !== slot) {
      return;
    }
    const spot = this.standbySpot();
    if (spot !== null) {
      this.markUnavailable(spot);
    }
    this.discardStandby();
    this.preloadNext();
  }

  private discardStandby(): void {
    const slot = this.standbySlot;
    this.clearStandbyStartup();
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    slot?.destroy();
  }

  private enterOutage(): void {
    if (this.totalOutage) {
      return;
    }
    this.totalOutage = true;
    this.dwellExpired = false;
    this.clearCycleTimers();
    this.clearActiveStartup();
    this.clearStandbyStartup();
    this.clearStallTimer();
    this.clearRecoveryStartup();
    this.clearOutageTimer();
    this.clearCrossfadeTimers();

    const slots: readonly (VideoSlot | null)[] = [
      this.activeSlot,
      this.standbySlot,
      this.recoverySlot,
      ...this.outgoingSlots,
    ];
    this.activeSlot = null;
    this.standbySlot = null;
    this.standbySpotIndex = null;
    this.standbyLive = false;
    this.recoverySlot = null;
    this.recoveryIndex = null;
    this.outgoingSlots.clear();
    this.currentIndex = -1;
    this.activeHealth = null;
    this.activeLive = false;
    this.dwellStartedAtMs = 0;
    this.outageAttempt = 0;
    this.outageCursor = -1;
    for (const slot of slots) {
      slot?.destroy();
    }

    this.scheduleOutageRetry();
    this.emit({
      spot: null,
      overlay: null,
      streamHealth: "unavailable",
      dwellStartedAtMs: 0,
      totalOutage: true,
    });
  }

  private scheduleOutageRetry(): void {
    if (!this.totalOutage) {
      return;
    }
    this.clearOutageTimer();
    const delay = backoffFor(OUTAGE_BACKOFF_MS, this.outageAttempt);
    this.outageAttempt = Math.min(this.outageAttempt + 1, OUTAGE_BACKOFF_MS.length);
    this.outageTimer = setTimeout(() => {
      this.outageTimer = null;
      this.attemptOutageRecovery();
    }, delay);
  }

  private attemptOutageRecovery(): void {
    if (!this.totalOutage || this.recoverySlot !== null) {
      return;
    }
    const spots = this.deps.catalog.spots;
    if (spots.length === 0) {
      this.scheduleOutageRetry();
      return;
    }

    // During a total outage the outage backoff supersedes per-Spot cooldowns,
    // so every Spot is probed again on the next retry.
    this.outageCursor = (this.outageCursor + 1) % spots.length;
    const index = this.outageCursor;
    const spot = spots[index];
    if (spot === undefined) {
      this.scheduleOutageRetry();
      return;
    }

    const slot = this.deps.createVideoSlot.create();
    this.recoverySlot = slot;
    this.recoveryIndex = index;
    this.loadSlot(slot, spot);
    this.armRecoveryStartup(slot);
    this.requestConditions(spot);
  }

  private completeOutageRecovery(slot: VideoSlot): void {
    const index = this.recoveryIndex;
    const spot = index === null ? undefined : this.deps.catalog.spots[index];
    if (this.recoverySlot !== slot || index === null || spot === undefined) {
      return;
    }

    this.clearRecoveryStartup();
    this.recoverySlot = null;
    this.recoveryIndex = null;
    this.totalOutage = false;
    this.outageAttempt = 0;
    this.outageCursor = -1;
    this.activeSlot = slot;
    this.currentIndex = index;
    this.activeHealth = "live";
    this.activeLive = true;
    this.markLive(spot);
    slot.activate?.();
    this.scheduleCycle();
    this.emit({
      spot,
      overlay: this.overlayFor(spot),
      streamHealth: "live",
      dwellStartedAtMs: this.dwellStartedAtMs,
      totalOutage: false,
    });
  }

  private failOutageRecovery(slot: VideoSlot): void {
    if (this.recoverySlot !== slot) {
      return;
    }
    const index = this.recoveryIndex;
    const spot = index === null ? undefined : this.deps.catalog.spots[index];
    this.clearRecoveryStartup();
    this.recoverySlot = null;
    this.recoveryIndex = null;
    if (spot !== undefined) {
      this.markUnavailable(spot);
    }
    slot.destroy();
    if (this.totalOutage) {
      this.scheduleOutageRetry();
    }
  }

  private readonly handleOnline = (): void => {
    if (!this.totalOutage || this.recoverySlot !== null) {
      return;
    }
    this.clearOutageTimer();
    this.attemptOutageRecovery();
  };

  private markUnavailable(spot: Spot): void {
    const existing = this.cooldowns.get(spot.id);
    const now = Date.now();
    if (existing !== undefined && existing.untilMs > now) {
      return;
    }
    const failures = (existing?.failures ?? 0) + 1;
    this.cooldowns.set(spot.id, {
      failures,
      untilMs: now + backoffFor(COOLDOWN_STEPS_MS, failures - 1),
    });
  }

  private markLive(spot: Spot): void {
    this.cooldowns.delete(spot.id);
  }

  private isEligible(spot: Spot): boolean {
    const record = this.cooldowns.get(spot.id);
    return record === undefined || record.untilMs <= Date.now();
  }

  private findFirstEligible(): number | null {
    const spots = this.deps.catalog.spots;
    for (let index = 0; index < spots.length; index += 1) {
      const spot = spots[index];
      if (spot !== undefined && this.isEligible(spot)) {
        return index;
      }
    }
    return null;
  }

  private findNextEligible(fromIndex: number): number | null {
    const spots = this.deps.catalog.spots;
    for (let offset = 1; offset < spots.length; offset += 1) {
      const index = (fromIndex + offset) % spots.length;
      const spot = spots[index];
      if (spot !== undefined && this.isEligible(spot)) {
        return index;
      }
    }
    return null;
  }

  private overlayFor(spot: Spot): Overlay {
    return toOverlay(spot, this.conditions.get(spot.id) ?? undefined);
  }

  private requestConditions(spot: Spot): void {
    if (this.destroyed) {
      return;
    }
    void this.conditions.prefetch(spot.id).then((conditions) => {
      if (conditions !== null) {
        this.applyConditions(spot.id, conditions);
      }
    });
  }

  private applyConditions(spotId: string, conditions: Conditions): void {
    if (this.destroyed || this.totalOutage) {
      return;
    }
    const spot = this.currentSpot();
    if (spot === null || spot.id !== spotId) {
      return;
    }
    this.emit({
      spot,
      overlay: toOverlay(spot, conditions),
      streamHealth: this.state.streamHealth,
      dwellStartedAtMs: this.dwellStartedAtMs,
      totalOutage: false,
    });
  }

  private currentSpot(): Spot | null {
    return this.deps.catalog.spots[this.currentIndex] ?? null;
  }

  private standbySpot(): Spot | null {
    const index = this.standbySpotIndex;
    return index === null ? null : (this.deps.catalog.spots[index] ?? null);
  }

  private armActiveStartup(slot: VideoSlot): void {
    this.clearActiveStartup();
    this.activeStartupTimer = setTimeout(() => {
      this.activeStartupTimer = null;
      if (this.activeSlot === slot && !this.activeLive) {
        this.failActive();
      }
    }, STARTUP_TIMEOUT_MS);
  }

  private armStandbyStartup(slot: VideoSlot): void {
    this.clearStandbyStartup();
    this.standbyStartupTimer = setTimeout(() => {
      this.standbyStartupTimer = null;
      this.failStandby(slot);
    }, STARTUP_TIMEOUT_MS);
  }

  private armRecoveryStartup(slot: VideoSlot): void {
    this.clearRecoveryStartup();
    this.recoveryStartupTimer = setTimeout(() => {
      this.recoveryStartupTimer = null;
      this.failOutageRecovery(slot);
    }, STARTUP_TIMEOUT_MS);
  }

  private clearActiveStartup(): void {
    if (this.activeStartupTimer !== null) {
      clearTimeout(this.activeStartupTimer);
      this.activeStartupTimer = null;
    }
  }

  private clearStandbyStartup(): void {
    if (this.standbyStartupTimer !== null) {
      clearTimeout(this.standbyStartupTimer);
      this.standbyStartupTimer = null;
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private clearRecoveryStartup(): void {
    if (this.recoveryStartupTimer !== null) {
      clearTimeout(this.recoveryStartupTimer);
      this.recoveryStartupTimer = null;
    }
  }

  private clearOutageTimer(): void {
    if (this.outageTimer !== null) {
      clearTimeout(this.outageTimer);
      this.outageTimer = null;
    }
  }

  private clearCrossfadeTimers(): void {
    for (const timer of this.crossfadeTimers) {
      clearTimeout(timer);
    }
    this.crossfadeTimers.clear();
  }

  private emitHealth(streamHealth: StreamHealth): void {
    const spot = this.currentSpot();
    if (spot === null || this.totalOutage) {
      return;
    }
    this.activeHealth = streamHealth;
    if (this.state.spot?.id === spot.id && this.state.streamHealth === streamHealth) {
      return;
    }
    this.emit({
      spot,
      overlay: this.overlayFor(spot),
      streamHealth,
      dwellStartedAtMs: this.dwellStartedAtMs,
      totalOutage: false,
    });
  }

  private emit(state: ViewerState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
