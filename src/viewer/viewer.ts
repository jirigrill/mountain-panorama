import type {
  Catalog,
  Conditions,
  FetchFn,
  Logger,
  Overlay,
  Spot,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
  ViewerState,
} from "../contracts.js";
import { formatLocalTime } from "../format.js";
import { fetchSpotConditions } from "./conditions.js";
import { fetchRecordedFeed } from "./feed.js";

/** Fixed broadcast dwell per Spot. */
export const DWELL_MS = 20_000;
/** Standby preload starts this long before the dwell expires (within the 6-8 s window). */
export const PRELOAD_LEAD_MS = 7_000;
/** Smooth opacity crossfade between the outgoing and incoming video slots. */
export const CROSSFADE_MS = 900;
/** How often the dwell-progress hairline is refreshed. */
export const DWELL_PROGRESS_INTERVAL_MS = 200;
/** Hidden standby slots must confirm playback within this window. */
export const STARTUP_TIMEOUT_MS = 8_000;
/** Active playback must recover from a stall within this window. */
export const STALL_TIMEOUT_MS = 5_000;
/** Per-Spot exponential cooldown after the feed becomes unavailable. */
export const COOLDOWN_STEPS_MS = [5 * 60_000, 15 * 60_000, 30 * 60_000] as const;
/** Total-outage retry backoff when every Spot is unavailable. */
export const OUTAGE_BACKOFF_STEPS_MS = [15_000, 30_000, 60_000] as const;
/** A hidden tab keeps playing this long before video playback is fully paused. */
export const HIDDEN_PAUSE_LIMIT_MS = 60_000;
/** A Conditions request that has not settled by then is aborted and ignored. */
export const CONDITIONS_TIMEOUT_MS = 10_000;
/** A recorded-feed resolution that has not settled by then fails the Spot. */
export const FEED_RESOLVE_TIMEOUT_MS = 8_000;
/** Conditions are reused per Spot for one upstream cache window. */
export const CONDITIONS_CACHE_TTL_MS = 10 * 60_000;
/** Failed or empty Conditions are retried per Spot after this cooldown. */
export const CONDITIONS_RETRY_COOLDOWN_MS = 60_000;

const EMPTY_STATE: ViewerState = {
  spot: null,
  overlay: null,
  streamHealth: "unavailable",
  conditions: null,
  dwellProgress: 0,
  totalOutage: false,
};

export interface ViewerControllerDeps {
  catalog: Catalog;
  slots: VideoSlotFactory;
  fetch: FetchFn;
  onState?: (state: ViewerState) => void;
  log?: Logger;
}

interface ActiveSlot {
  slot: VideoSlot;
  spot: Spot;
  index: number;
}

interface StandbySlot extends ActiveSlot {
  ready: boolean;
}

interface CachedConditions {
  conditions: Conditions;
  cachedAtMs: number;
}

interface PendingConditions {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

interface SpotHealth {
  failures: number;
  cooldownUntilMs: number;
}

interface SlotTimers {
  startupTimer: ReturnType<typeof setTimeout> | null;
  stallTimer: ReturnType<typeof setTimeout> | null;
  failed: boolean;
}

interface PendingFeedResolution {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Full Variant A lower-third data: Spot identity, Czech elevation and local
 * time, plus only the Conditions metrics that have real values.
 */
export function createOverlay(
  spot: Spot,
  conditions: Conditions | null = null,
  nowMs: number = Date.now(),
): Overlay {
  const overlay: Overlay = {
    name: spot.name,
    region: spot.region,
    feedType: spot.feed.feedType,
    elevationMeters: spot.elevationMeters,
    localTime: formatLocalTime(nowMs),
  };

  if (spot.operator !== undefined && spot.operator !== "") {
    overlay.operator = spot.operator;
  }

  if (conditions === null) {
    return overlay;
  }

  if (isFiniteNumber(conditions.temperatureC)) {
    overlay.temperatureC = conditions.temperatureC;
  }
  // Summer stations report 0 cm or null; the Overlay must never show a snow metric then.
  if (isFiniteNumber(conditions.snowDepthCm) && conditions.snowDepthCm > 0) {
    overlay.snowDepthCm = conditions.snowDepthCm;
  }
  if (isNonEmptyString(conditions.wind)) {
    overlay.wind = conditions.wind;
  }

  return overlay;
}

/**
 * Passive dual-slot viewer.
 *
 * Boots the first Catalog Spot, preloads the next Spot into a hidden standby
 * slot seven seconds before the 20 s dwell expires, and commits the switch only
 * after the standby confirms playback. Failed startup feeds are skipped
 * invisibly; active stalls or errors switch early to the next healthy Spot.
 * Unavailable Spots cool down for 5 → 15 → 30 minutes, and a total outage
 * retries on a 15 → 30 → 60 second backoff plus an immediate browser online retry.
 */
export class ViewerController {
  private readonly catalog: Catalog;
  private readonly slots: VideoSlotFactory;
  private readonly fetchFn: FetchFn;
  private readonly onState: ((state: ViewerState) => void) | undefined;
  private readonly log: Logger | undefined;
  private readonly pendingTeardown = new Map<ReturnType<typeof setTimeout>, VideoSlot>();
  private readonly conditionsCache = new Map<string, CachedConditions>();
  private readonly conditionsCooldownUntilMs = new Map<string, number>();
  private readonly pendingConditions = new Map<string, PendingConditions>();
  private readonly pendingFeedResolutions = new Map<
    VideoSlot,
    PendingFeedResolution
  >();
  private readonly health = new Map<string, SpotHealth>();
  private readonly slotTimers = new Map<VideoSlot, SlotTimers>();
  private active: ActiveSlot | null = null;
  private standby: StandbySlot | null = null;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private outageTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private hidden = false;
  private hiddenPaused = false;
  private offline = false;
  private pausedSpot: Spot | null = null;
  private pausedIndex = 0;
  private dwellStartMs = 0;
  private dwellElapsed = false;
  private switching = false;
  private totalOutage = false;
  private outageAttempt = 0;
  private outageNextIndex = 0;
  private state: ViewerState = EMPTY_STATE;

  constructor(deps: ViewerControllerDeps) {
    this.catalog = deps.catalog;
    this.slots = deps.slots;
    this.fetchFn = deps.fetch;
    this.onState = deps.onState;
    this.log = deps.log;
  }

  start(initiallyHidden = false): ViewerState {
    this.stop();
    this.hidden = initiallyHidden;

    const spot = this.catalog[0] ?? null;
    if (!spot) {
      this.enterTotalOutage();
      return this.state;
    }

    if (initiallyHidden) {
      this.hiddenPaused = true;
      this.pausedSpot = spot;
      this.pausedIndex = 0;
      const conditions = this.cachedConditions(spot);
      this.emit({
        spot,
        overlay: createOverlay(spot, conditions),
        streamHealth: "unavailable",
        conditions,
        dwellProgress: 0,
        totalOutage: false,
      });
      return this.state;
    }

    this.startActiveSpot(spot, 0);
    return this.state;
  }

  private startActiveSpot(spot: Spot, index: number): void {
    const slot = this.slots.create();
    this.active = { slot, spot, index };
    slot.activate?.();
    this.log?.info("spot.show", {
      spot: spot.id,
      name: spot.name,
      region: spot.region,
    });

    const conditions = this.cachedConditions(spot);
    this.emit({
      spot,
      overlay: createOverlay(spot, conditions),
      streamHealth: "unavailable",
      conditions,
      dwellProgress: 0,
      totalOutage: false,
    });

    this.startDwell();
    this.prefetchConditions(spot);
    this.loadSlot(slot, spot, false);
  }

  stop(): void {
    this.clearDwellTimers();
    this.stopProgress();
    this.clearOutageTimer();
    this.clearHiddenTimer();
    this.clearConditionsRequests();

    for (const [timer, slot] of this.pendingTeardown) {
      clearTimeout(timer);
      this.destroySlot(slot);
    }
    this.pendingTeardown.clear();

    if (this.active) {
      this.destroySlot(this.active.slot);
      this.active = null;
    }
    if (this.standby) {
      this.destroySlot(this.standby.slot);
      this.standby = null;
    }
    for (const slot of [...this.slotTimers.keys()]) {
      this.destroySlot(slot);
    }

    this.health.clear();
    this.conditionsCooldownUntilMs.clear();
    this.switching = false;
    this.dwellElapsed = false;
    this.totalOutage = false;
    this.outageAttempt = 0;
    this.outageNextIndex = 0;
    this.hidden = false;
    this.hiddenPaused = false;
    this.offline = false;
    this.pausedSpot = null;
    this.pausedIndex = 0;
  }

  getState(): ViewerState {
    return this.state;
  }

  /** Called by the browser online listener to retry immediately after an outage. */
  handleOnline(): void {
    this.offline = false;
    if (this.hidden || !this.totalOutage) {
      return;
    }
    this.retryOutageImmediately();
  }

  /** Called by the browser offline listener so a dropped network never leaves a frozen frame. */
  handleOffline(): void {
    this.offline = true;
    if (this.hidden) {
      if (!this.totalOutage) {
        this.pauseForHidden();
      }
      return;
    }
    this.enterTotalOutage();
  }

  /**
   * Called by the browser visibilitychange listener. The first hidden phase
   * keeps the tour running for quick tab switches; a failed slot or the 60 s
   * cap then releases every video slot while retaining the current Overlay.
   */
  handleVisibilityChange(hidden: boolean): void {
    if (hidden === this.hidden) {
      return;
    }
    this.hidden = hidden;
    if (hidden) {
      this.handleHidden();
      return;
    }
    this.handleVisible();
  }

  private handleHidden(): void {
    this.clearHiddenTimer();
    if (this.totalOutage) {
      this.clearOutageTimer();
      if (this.standby) {
        this.destroySlot(this.standby.slot);
        this.standby = null;
      }
      return;
    }
    if (this.hiddenPaused) {
      return;
    }
    this.hiddenTimer = setTimeout(() => {
      this.hiddenTimer = null;
      this.pauseForHidden();
    }, HIDDEN_PAUSE_LIMIT_MS);
  }

  private handleVisible(): void {
    this.clearHiddenTimer();
    if (this.hiddenPaused) {
      const spot = this.pausedSpot;
      const index = this.pausedIndex;
      this.hiddenPaused = false;
      this.pausedSpot = null;
      if (this.offline) {
        this.enterTotalOutage();
        return;
      }
      if (spot) {
        this.startActiveSpot(spot, index);
      }
      return;
    }
    if (this.totalOutage && !this.offline) {
      this.retryOutageImmediately();
    }
  }

  private pauseForHidden(): void {
    if (!this.hidden || this.hiddenPaused || this.totalOutage) {
      return;
    }
    this.hiddenPaused = true;
    this.clearHiddenTimer();
    this.clearDwellTimers();
    this.stopProgress();
    this.clearOutageTimer();
    this.clearConditionsRequests();

    const current = this.active ?? this.standby;
    if (current) {
      this.pausedSpot = current.spot;
      this.pausedIndex = current.index;
    }

    if (this.active) {
      this.destroySlot(this.active.slot);
      this.active = null;
    }
    if (this.standby) {
      this.destroySlot(this.standby.slot);
      this.standby = null;
    }
    for (const [timer, slot] of this.pendingTeardown) {
      clearTimeout(timer);
      this.destroySlot(slot);
    }
    this.pendingTeardown.clear();
    for (const slot of [...this.slotTimers.keys()]) {
      this.destroySlot(slot);
    }

    this.switching = false;
    this.dwellElapsed = false;
    this.emit({ ...this.state, dwellProgress: 0, totalOutage: false });
  }

  private retryOutageImmediately(): void {
    this.clearOutageTimer();
    this.outageAttempt = 0;
    if (this.standby) {
      this.destroySlot(this.standby.slot);
      this.standby = null;
    }
    this.attemptOutageRetry();
  }

  private createHandlers(slot: VideoSlot): VideoSlotHandlers {
    return {
      onLive: () => {
        this.handleLive(slot);
      },
      onError: () => {
        this.handleSlotFailure(slot);
      },
      onStall: () => {
        this.handleStall(slot);
      },
      onRecovered: () => {
        this.handleRecovered(slot);
      },
    };
  }

  /**
   * Loads a slot. Hidden standby and outage probes enforce the 8 s startup
   * timeout; the initial visible slot is left to its own error/stall signals so
   * a browser that is still attaching HLS never loses the first Spot to a timer.
   */
  private loadSlot(
    slot: VideoSlot,
    spot: Spot,
    startupTimeout = true,
  ): void {
    const timers: SlotTimers = {
      startupTimer: null,
      stallTimer: null,
      failed: false,
    };
    if (startupTimeout) {
      timers.startupTimer = setTimeout(() => {
        this.handleSlotFailure(slot);
      }, STARTUP_TIMEOUT_MS);
    }
    this.slotTimers.set(slot, timers);
    const handlers = this.createHandlers(slot);
    if (spot.feed.feedType === "live") {
      slot.load(spot.feed, handlers);
      return;
    }
    this.resolveRecordedSlot(slot, spot, handlers);
  }

  private resolveRecordedSlot(
    slot: VideoSlot,
    spot: Spot,
    handlers: VideoSlotHandlers,
  ): void {
    if (spot.feed.feedType !== "recorded") {
      return;
    }
    const recordedFeed = spot.feed;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      this.abortFeedResolution(slot);
      this.handleSlotFailure(slot);
    }, FEED_RESOLVE_TIMEOUT_MS);
    this.pendingFeedResolutions.set(slot, { controller, timer });

    void fetchRecordedFeed(
      spot,
      this.fetchFn,
      controller.signal,
      this.log,
    ).then((resolved) => {
      const pending = this.pendingFeedResolutions.get(slot);
      if (pending?.controller !== controller) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingFeedResolutions.delete(slot);
      if (resolved === null || controller.signal.aborted) {
        this.handleSlotFailure(slot);
        return;
      }
      if (this.isFailed(slot) || !this.slotTimers.has(slot)) {
        return;
      }
      slot.load(
        {
          feedType: "recorded",
          provider: recordedFeed.provider,
          cameraId: recordedFeed.cameraId,
          cameraAlias: recordedFeed.cameraAlias,
          url: resolved.url,
        },
        handlers,
      );
    });
  }

  private abortFeedResolution(slot: VideoSlot): void {
    const pending = this.pendingFeedResolutions.get(slot);
    if (pending === undefined) {
      return;
    }
    clearTimeout(pending.timer);
    this.pendingFeedResolutions.delete(slot);
    pending.controller.abort();
  }

  private handleLive(slot: VideoSlot): void {
    if (this.isFailed(slot)) {
      return;
    }
    this.clearSlotTimers(slot);

    if (this.active?.slot === slot) {
      this.resetSpotHealth(this.active.spot);
      this.log?.info("stream.live", { spot: this.active.spot.id, role: "active" });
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
    this.resetSpotHealth(standby.spot);
    this.log?.info("stream.live", { spot: standby.spot.id, role: "standby" });
    if (this.totalOutage || this.dwellElapsed || this.switching) {
      this.commitIfReady();
    }
  }

  private handleStall(slot: VideoSlot): void {
    const timers = this.slotTimers.get(slot);
    if (!timers || timers.failed) {
      return;
    }

    if (this.active?.slot !== slot && this.standby?.slot !== slot) {
      return;
    }

    // A hidden standby that confirmed live can still stall while buffering; it must
    // fail on the same 5 s timeout as the active slot or the tour freezes waiting.
    // Before its first onLive, a stall is routine initial HLS buffering and must be
    // left to the 8 s startup timeout instead of preempting a feed that is still loading.
    if (this.standby?.slot === slot) {
      if (!this.standby.ready) {
        return;
      }
      this.standby.ready = false;
    }
    if (timers.stallTimer !== null) {
      return;
    }
    this.logSlotStall(slot);
    timers.stallTimer = setTimeout(() => {
      timers.stallTimer = null;
      this.handleSlotFailure(slot);
    }, STALL_TIMEOUT_MS);
  }

  private logSlotStall(slot: VideoSlot): void {
    const entry = this.active?.slot === slot ? this.active : this.standby;
    if (entry?.slot === slot) {
      this.log?.warn("stream.stall", {
        spot: entry.spot.id,
        role: this.active?.slot === slot ? "active" : "standby",
      });
    }
  }

  private handleRecovered(slot: VideoSlot): void {
    if (this.isFailed(slot)) {
      return;
    }
    this.clearSlotTimers(slot);

    if (this.active?.slot === slot) {
      this.resetSpotHealth(this.active.spot);
      this.log?.info("stream.recovered", { spot: this.active.spot.id, role: "active" });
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
    this.resetSpotHealth(standby.spot);
    this.log?.info("stream.recovered", { spot: standby.spot.id, role: "standby" });
    if (this.totalOutage || this.dwellElapsed || this.switching) {
      this.commitIfReady();
    }
  }

  private handleSlotFailure(slot: VideoSlot): void {
    const timers = this.slotTimers.get(slot);
    if (!timers || timers.failed) {
      return;
    }
    timers.failed = true;
    this.abortFeedResolution(slot);
    this.clearSlotTimers(slot);

    if (this.hidden) {
      this.pauseForHidden();
      return;
    }

    const active = this.active;
    if (active?.slot === slot) {
      this.log?.warn("stream.unavailable", { spot: active.spot.id, role: "active" });
      this.markSpotUnavailable(active.spot);
      this.emit({ ...this.state, streamHealth: "unavailable" });
      this.handleActiveUnavailable();
      return;
    }

    const standby = this.standby;
    if (standby?.slot === slot) {
      this.log?.warn("stream.unavailable", { spot: standby.spot.id, role: "standby" });
      this.markSpotUnavailable(standby.spot);
      this.standby = null;
      this.destroySlot(slot);
      this.handleStandbyUnavailable();
    }
  }

  private handleActiveUnavailable(): void {
    this.switching = true;
    this.clearDwellTimers();
    this.stopProgress();

    if (this.standby) {
      if (this.standby.ready) {
        this.commitIfReady();
      }
      return;
    }

    if (!this.startNextCandidate()) {
      this.enterTotalOutage();
    }
  }

  private handleStandbyUnavailable(): void {
    if (this.totalOutage) {
      this.scheduleOutageRetry();
      return;
    }

    if (this.switching || this.state.streamHealth !== "live") {
      if (!this.startNextCandidate()) {
        this.enterTotalOutage();
      }
      return;
    }

    if (!this.startNextCandidate()) {
      this.continueActiveTour();
    }
  }

  private startNextCandidate(): boolean {
    if (this.standby) {
      return true;
    }
    const active = this.active;
    if (!active) {
      return false;
    }

    const index = this.nextEligibleIndex(active.index, active.index);
    if (index === null) {
      return false;
    }
    const spot = this.catalog[index];
    if (!spot) {
      return false;
    }

    const slot = this.slots.create();
    this.standby = { slot, spot, index, ready: false };
    this.log?.info("spot.preload", { spot: spot.id, name: spot.name });
    this.loadSlot(slot, spot);
    this.prefetchConditions(spot);
    return true;
  }

  private continueActiveTour(): void {
    if (this.hidden) {
      this.pauseForHidden();
      return;
    }
    if (this.active && this.state.streamHealth === "live") {
      if (this.dwellElapsed) {
        this.startDwell();
      }
      this.prefetchConditions(this.active.spot);
      return;
    }
    this.enterTotalOutage();
  }

  private nextEligibleIndex(fromIndex: number, excludeIndex: number): number | null {
    const now = Date.now();
    for (let offset = 1; offset <= this.catalog.length; offset += 1) {
      const index = (fromIndex + offset) % this.catalog.length;
      if (index === excludeIndex) {
        continue;
      }
      const spot = this.catalog[index];
      if (spot && !this.isCooling(spot, now)) {
        return index;
      }
    }
    return null;
  }

  private startDwell(): void {
    this.clearDwellTimers();
    this.stopProgress();
    this.dwellStartMs = Date.now();
    this.dwellElapsed = false;
    this.switching = false;

    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      if (!this.standby) {
        this.startNextCandidate();
      }
    }, DWELL_MS - PRELOAD_LEAD_MS);

    this.deadlineTimer = setTimeout(() => {
      this.deadlineTimer = null;
      this.dwellElapsed = true;
      if (!this.standby) {
        this.startNextCandidate();
      }
      if (this.standby) {
        this.commitIfReady();
      } else {
        this.continueActiveTour();
      }
    }, DWELL_MS);

    this.scheduleProgressTick();
  }

  private commitIfReady(): void {
    const standby = this.standby;
    const outgoing = this.active;
    if (!standby?.ready) {
      return;
    }
    if (!this.totalOutage && !this.dwellElapsed && !this.switching) {
      return;
    }

    this.standby = null;
    this.totalOutage = false;
    this.switching = false;
    this.clearOutageTimer();
    this.outageAttempt = 0;

    this.active = { slot: standby.slot, spot: standby.spot, index: standby.index };
    standby.slot.activate?.();
    this.log?.info("spot.show", {
      spot: standby.spot.id,
      name: standby.spot.name,
      region: standby.spot.region,
      from: outgoing?.spot.id ?? null,
    });
    if (outgoing) {
      outgoing.slot.deactivate?.();
      this.scheduleTeardown(outgoing.slot);
    }
    this.startDwell();

    const conditions = this.cachedConditions(standby.spot);
    this.emit({
      spot: standby.spot,
      overlay: createOverlay(standby.spot, conditions),
      streamHealth: "live",
      conditions,
      dwellProgress: 0,
      totalOutage: false,
    });
  }

  private enterTotalOutage(): void {
    if (this.totalOutage) {
      return;
    }

    const activeIndex = this.active?.index ?? this.pausedIndex;
    this.totalOutage = true;
    this.log?.warn("viewer.total_outage");
    this.switching = false;
    this.dwellElapsed = false;
    this.clearDwellTimers();
    this.stopProgress();
    this.clearOutageTimer();

    if (this.active) {
      this.destroySlot(this.active.slot);
      this.active = null;
    }
    if (this.standby) {
      this.destroySlot(this.standby.slot);
      this.standby = null;
    }
    for (const [timer, slot] of this.pendingTeardown) {
      clearTimeout(timer);
      this.destroySlot(slot);
    }
    this.pendingTeardown.clear();

    this.outageAttempt = 0;
    this.outageNextIndex =
      this.catalog.length === 0 ? 0 : (activeIndex + 1) % this.catalog.length;
    this.hiddenPaused = false;
    this.pausedSpot = null;

    this.emit({
      spot: null,
      overlay: null,
      streamHealth: "unavailable",
      conditions: null,
      dwellProgress: 0,
      totalOutage: true,
    });
    if (!this.hidden) {
      this.scheduleOutageRetry();
    }
  }

  private scheduleOutageRetry(): void {
    this.clearOutageTimer();
    const lastStep = OUTAGE_BACKOFF_STEPS_MS.length - 1;
    const step = Math.min(this.outageAttempt, lastStep);
    const delay = OUTAGE_BACKOFF_STEPS_MS[step] ?? 60_000;
    this.outageAttempt += 1;
    this.outageTimer = setTimeout(() => {
      this.outageTimer = null;
      this.attemptOutageRetry();
    }, delay);
  }

  private attemptOutageRetry(): void {
    if (!this.totalOutage || this.standby) {
      return;
    }
    const index = this.outageNextIndex;
    const spot = this.catalog[index];
    if (!spot) {
      this.scheduleOutageRetry();
      return;
    }
    this.outageNextIndex = (index + 1) % this.catalog.length;

    const slot = this.slots.create();
    this.standby = { slot, spot, index, ready: false };
    this.log?.info("spot.preload", { spot: spot.id, name: spot.name });
    this.loadSlot(slot, spot);
    this.prefetchConditions(spot);
  }

  private clearOutageTimer(): void {
    if (this.outageTimer !== null) {
      clearTimeout(this.outageTimer);
      this.outageTimer = null;
    }
  }

  private clearHiddenTimer(): void {
    if (this.hiddenTimer !== null) {
      clearTimeout(this.hiddenTimer);
      this.hiddenTimer = null;
    }
  }

  private isFailed(slot: VideoSlot): boolean {
    return this.slotTimers.get(slot)?.failed === true;
  }

  private clearSlotTimers(slot: VideoSlot): void {
    const timers = this.slotTimers.get(slot);
    if (!timers) {
      return;
    }
    if (timers.startupTimer !== null) {
      clearTimeout(timers.startupTimer);
      timers.startupTimer = null;
    }
    if (timers.stallTimer !== null) {
      clearTimeout(timers.stallTimer);
      timers.stallTimer = null;
    }
  }

  private destroySlot(slot: VideoSlot): void {
    this.abortFeedResolution(slot);
    this.clearSlotTimers(slot);
    this.slotTimers.delete(slot);
    slot.destroy();
  }

  private isCooling(spot: Spot, nowMs: number): boolean {
    const health = this.health.get(spot.id);
    return health !== undefined && health.cooldownUntilMs > nowMs;
  }

  private markSpotUnavailable(spot: Spot): void {
    const previous = this.health.get(spot.id);
    const failures = (previous?.failures ?? 0) + 1;
    const lastStep = COOLDOWN_STEPS_MS.length - 1;
    const step = Math.min(failures - 1, lastStep);
    const cooldown = COOLDOWN_STEPS_MS[step] ?? 1_800_000;
    this.health.set(spot.id, {
      failures,
      cooldownUntilMs: Date.now() + cooldown,
    });
  }

  private resetSpotHealth(spot: Spot): void {
    this.health.delete(spot.id);
  }

  private prefetchConditions(spot: Spot): void {
    const previous = this.conditionsCache.get(spot.id);
    const cached = this.cachedConditionsEntry(spot);
    if (cached !== null) {
      this.log?.info("conditions.cache_hit", {
        spot: spot.id,
        ageMs: Date.now() - cached.cachedAtMs,
        ttlMs: CONDITIONS_CACHE_TTL_MS,
      });
      return;
    }
    if (
      previous !== undefined &&
      this.active?.spot.id === spot.id &&
      this.state.conditions !== null
    ) {
      this.emit({
        ...this.state,
        conditions: null,
        overlay: createOverlay(spot, null),
      });
    }
    const cooldownUntilMs = this.conditionsCooldownUntilMs.get(spot.id);
    if (cooldownUntilMs !== undefined) {
      const remainingMs = cooldownUntilMs - Date.now();
      if (remainingMs > 0) {
        this.log?.info("conditions.cooldown", {
          spot: spot.id,
          remainingMs,
        });
        return;
      }
      this.conditionsCooldownUntilMs.delete(spot.id);
    }
    if (this.pendingConditions.has(spot.id)) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (this.pendingConditions.get(spot.id)?.controller !== controller) {
        return;
      }
      this.pendingConditions.delete(spot.id);
      controller.abort();
      this.recordConditionsFailure(spot);
    }, CONDITIONS_TIMEOUT_MS);
    this.pendingConditions.set(spot.id, { controller, timer });

    void fetchSpotConditions(spot, this.fetchFn, controller.signal, this.log).then(
      (conditions) => {
        const pending = this.pendingConditions.get(spot.id);
        if (pending?.controller !== controller) {
          return;
        }
        this.pendingConditions.delete(spot.id);
        clearTimeout(timer);
        if (conditions === null || controller.signal.aborted) {
          this.recordConditionsFailure(spot);
          return;
        }
        this.conditionsCooldownUntilMs.delete(spot.id);
        this.storeConditions(spot, conditions);
        this.applyConditions(spot, conditions);
      },
    );
  }

  private cachedConditions(spot: Spot): Conditions | null {
    return this.cachedConditionsEntry(spot)?.conditions ?? null;
  }

  private cachedConditionsEntry(spot: Spot): CachedConditions | null {
    const cached = this.conditionsCache.get(spot.id);
    if (!cached) {
      return null;
    }
    if (Date.now() - cached.cachedAtMs > CONDITIONS_CACHE_TTL_MS) {
      this.conditionsCache.delete(spot.id);
      return null;
    }
    return cached;
  }

  private recordConditionsFailure(spot: Spot): void {
    this.conditionsCooldownUntilMs.set(
      spot.id,
      Date.now() + CONDITIONS_RETRY_COOLDOWN_MS,
    );
  }

  private storeConditions(spot: Spot, conditions: Conditions): void {
    // The Catalog is fixed, so the cache can never grow beyond its Spot count.
    this.conditionsCache.set(spot.id, { conditions, cachedAtMs: Date.now() });
  }

  private applyConditions(spot: Spot, conditions: Conditions): void {
    if (this.active?.spot.id !== spot.id) {
      return;
    }
    this.emit({
      ...this.state,
      conditions,
      overlay: createOverlay(spot, conditions),
    });
  }

  private clearConditionsRequests(): void {
    for (const pending of this.pendingConditions.values()) {
      clearTimeout(pending.timer);
      pending.controller.abort();
    }
    this.pendingConditions.clear();
  }

  private scheduleTeardown(slot: VideoSlot): void {
    const timer = setTimeout(() => {
      this.pendingTeardown.delete(timer);
      this.destroySlot(slot);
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
    const active = this.active;
    if (!active) {
      return;
    }
    const nowMs = Date.now();
    const conditions = this.cachedConditions(active.spot);
    let next: ViewerState | null = null;
    if (conditions === null && this.state.conditions !== null) {
      next = {
        ...this.state,
        conditions: null,
        overlay: createOverlay(active.spot, null, nowMs),
      };
    }
    const base = next ?? this.state;
    const elapsed = nowMs - this.dwellStartMs;
    const progress = Math.min(1, Math.max(0, elapsed / DWELL_MS));
    if (progress !== base.dwellProgress) {
      next = { ...base, dwellProgress: progress };
    }

    // A retained active Spot has no commit to refresh its Prague clock. Re-emit only
    // when the rendered minute changes so the Overlay reference stays stable otherwise.
    const overlay = base.overlay;
    const localTime = formatLocalTime(nowMs);
    if (overlay !== null && overlay.localTime !== localTime) {
      next = {
        ...(next ?? base),
        overlay: createOverlay(active.spot, conditions, nowMs),
      };
    }

    if (next !== null) {
      this.emit(next);
    }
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

function isFiniteNumber(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: string | undefined): value is string {
  return typeof value === "string" && value !== "";
}
