import type {
  NetworkStatus,
  Rng,
  SoundtrackPlayer,
  SoundtrackState,
  Track,
} from "../contracts.js";
import { backoffFor } from "../backoff.js";
import { ShuffleBag } from "./shuffle-bag.js";

/** Audible overlap between the outgoing and incoming Track. */
export const SOUNDTRACK_CROSSFADE_MS = 2_500;

/** Begin the crossfade when this much of the current Track remains. */
export const SOUNDTRACK_PRELOAD_LEAD_MS = 2_500;

/** Capped retry backoff when no Track can be preloaded (e.g. network outage). */
export const SOUNDTRACK_RETRY_BACKOFF_MS = [15_000, 30_000, 60_000] as const;

type Timer = ReturnType<typeof setTimeout>;

export interface SoundtrackControllerDeps {
  readonly tracks: readonly Track[];
  readonly rng: Rng;
  readonly player: SoundtrackPlayer;
  readonly network?: NetworkStatus;
}

/**
 * Endless ambient Soundtrack orchestration, independent of video playback.
 *
 * `start()` attempts zero-click playback immediately. If the browser blocks it,
 * the controller emits a blocked state for the hint pill; `unlock()` must be
 * called synchronously from the first pointer/keyboard gesture. The next Track
 * is preloaded before the current one ends, failed Tracks are skipped without
 * stopping the soundtrack, and preload exhaustion enters capped-backoff retry
 * (recovered immediately by the injected `online` seam).
 */
export class SoundtrackController {
  private readonly listeners = new Set<(state: SoundtrackState) => void>();
  private readonly bag: ShuffleBag;

  private state: SoundtrackState = {
    currentTrack: null,
    status: "idle",
    autoplayBlocked: false,
  };

  private started = false;
  private destroyed = false;
  private unlocking = false;
  private autoplayBlocked = false;

  private currentTrack: Track | null = null;
  private pendingTrack: Track | null = null;
  private preloadedTrack: Track | null = null;
  private currentAudible = false;
  private transitioning = false;
  private preloading = false;
  private awaitingTransition = false;

  private retryAttempt = 0;
  private retryTimer: Timer | null = null;
  private unsubscribeOnline: (() => void) | null = null;

  constructor(private readonly deps: SoundtrackControllerDeps) {
    this.bag = new ShuffleBag(deps.tracks, deps.rng);
  }

  subscribe(listener: (state: SoundtrackState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): SoundtrackState {
    return this.state;
  }

  start(): void {
    if (this.started || this.destroyed) {
      return;
    }
    this.started = true;
    this.unsubscribeOnline = this.deps.network?.onOnline(this.handleOnline) ?? null;
    this.deps.player.onEnded(this.handleEnded);
    this.deps.player.onError(this.handleError);
    this.deps.player.onTimeRemaining(this.handleTimeRemaining);

    if (this.deps.tracks.length === 0) {
      this.emitState("stopped");
      return;
    }

    this.bag.reset();
    const first = this.bag.peek();
    if (first === null) {
      this.emitState("stopped");
      return;
    }
    this.currentTrack = first;
    this.emitState("starting");
    this.beginPlayback(first, 0);
  }

  unlock(): Promise<void> {
    if (this.destroyed || !this.state.autoplayBlocked || this.unlocking) {
      return Promise.resolve();
    }
    const track = this.pendingTrack ?? this.currentTrack;
    if (track === null) {
      return Promise.resolve();
    }

    this.unlocking = true;
    // `player.unlock()` invokes the media element's play() before any await so
    // the call remains inside the originating pointer/keyboard gesture.
    return this.deps.player
      .unlock()
      .then((result) => {
        this.unlocking = false;
        if (this.destroyed) {
          return;
        }
        if (result === "playing") {
          this.handlePlaySuccess(track);
        } else {
          this.emitState("blocked");
        }
      })
      .catch(() => {
        this.unlocking = false;
        if (!this.destroyed) {
          // Keep the hint visible so the next gesture can retry the unlock.
          this.emitState("blocked");
        }
      });
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.clearRetryTimer();
    this.unsubscribeOnline?.();
    this.unsubscribeOnline = null;
    this.deps.player.destroy();
    this.listeners.clear();
  }

  private beginPlayback(track: Track, crossfadeMs: number): void {
    this.transitioning = true;
    this.deps.player
      .play(track, crossfadeMs)
      .then((result) => {
        if (this.destroyed) {
          return;
        }
        if (result === "blocked") {
          this.transitioning = false;
          this.pendingTrack = track;
          this.autoplayBlocked = true;
          if (!this.currentAudible) {
            this.currentTrack = track;
            // Nothing is audible, so keep retrying on the capped backoff
            // instead of leaving permanent silence until a user gesture.
            this.scheduleBlockedRetry();
          }
          this.emitState("blocked");
          return;
        }
        this.handlePlaySuccess(track);
      })
      .catch(() => {
        if (this.destroyed) {
          return;
        }
        this.transitioning = false;
        this.bag.skip(track);
        if (this.pendingTrack?.id === track.id) {
          this.pendingTrack = null;
        }
        if (this.currentAudible) {
          this.awaitingTransition = false;
          this.preloadNext();
          return;
        }
        this.currentTrack = null;
        this.playNextCandidate(0);
      });
  }

  private handlePlaySuccess(track: Track): void {
    if (this.destroyed) {
      return;
    }
    this.transitioning = false;
    this.currentTrack = track;
    this.pendingTrack = null;
    this.preloadedTrack = null;
    this.currentAudible = true;
    this.awaitingTransition = false;
    this.autoplayBlocked = false;
    this.retryAttempt = 0;
    this.clearRetryTimer();
    this.bag.commitPlayed(track);
    this.emitState("playing");
    this.preloadNext();
  }

  private preloadNext(): void {
    if (this.destroyed || this.preloading || this.preloadedTrack !== null) {
      return;
    }
    if (!this.currentAudible) {
      this.playNextCandidate(0);
      return;
    }

    const track = this.bag.peek();
    if (track === null) {
      this.enterRetry();
      return;
    }

    this.preloading = true;
    this.deps.player
      .preload(track)
      .then(() => {
        this.preloading = false;
        if (this.destroyed) {
          return;
        }
        this.preloadedTrack = track;
        this.retryAttempt = 0;
        this.clearRetryTimer();

        if (!this.currentAudible) {
          this.preloadedTrack = null;
          this.beginPlayback(track, 0);
          return;
        }
        if (this.awaitingTransition) {
          this.beginTransition();
          return;
        }
        if (this.state.status === "retrying") {
          this.emitState("playing");
        }
      })
      .catch(() => {
        this.preloading = false;
        if (this.destroyed) {
          return;
        }
        this.bag.skip(track);
        this.preloadNext();
      });
  }

  private playNextCandidate(crossfadeMs: number): void {
    if (this.destroyed || this.transitioning) {
      return;
    }
    const track = this.bag.peek();
    if (track === null) {
      this.enterRetry();
      return;
    }
    this.awaitingTransition = false;
    this.beginPlayback(track, crossfadeMs);
  }

  private beginTransition(): void {
    const track = this.preloadedTrack;
    if (track === null || this.transitioning) {
      return;
    }
    this.preloadedTrack = null;
    this.awaitingTransition = false;
    this.beginPlayback(track, SOUNDTRACK_CROSSFADE_MS);
  }

  private enterRetry(): void {
    if (this.destroyed) {
      return;
    }
    if (this.deps.tracks.length === 0) {
      this.emitState("stopped");
      return;
    }
    if (!this.currentAudible) {
      this.currentTrack = null;
    }
    this.emitState("retrying");
    if (this.retryTimer !== null) {
      return;
    }
    const delay = backoffFor(SOUNDTRACK_RETRY_BACKOFF_MS, this.retryAttempt);
    this.retryAttempt = Math.min(this.retryAttempt + 1, SOUNDTRACK_RETRY_BACKOFF_MS.length);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryCycle();
    }, delay);
  }

  private retryCycle(): void {
    if (this.destroyed) {
      return;
    }
    if (this.bag.isEmpty()) {
      this.bag.reset();
    }
    this.preloadNext();
  }

  /**
   * Retries starting the pending Track while none is audible (e.g. a blocked
   * crossfade followed by the outgoing Track ending). Each attempt either
   * resumes playback or re-emits the blocked state for the hint pill.
   */
  private scheduleBlockedRetry(): void {
    if (this.retryTimer !== null) {
      return;
    }
    const delay = backoffFor(SOUNDTRACK_RETRY_BACKOFF_MS, this.retryAttempt);
    this.retryAttempt = Math.min(this.retryAttempt + 1, SOUNDTRACK_RETRY_BACKOFF_MS.length);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      const track = this.pendingTrack;
      if (track !== null) {
        this.beginPlayback(track, 0);
      }
    }, delay);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private emitState(status: SoundtrackState["status"]): void {
    const state: SoundtrackState = {
      currentTrack: this.currentTrack,
      status,
      autoplayBlocked: this.autoplayBlocked,
    };
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  private readonly handleTimeRemaining = (remainingMs: number): void => {
    if (
      this.destroyed ||
      !this.currentAudible ||
      this.transitioning ||
      this.awaitingTransition ||
      !Number.isFinite(remainingMs) ||
      remainingMs > SOUNDTRACK_PRELOAD_LEAD_MS
    ) {
      return;
    }

    this.awaitingTransition = true;
    if (this.preloadedTrack !== null) {
      this.beginTransition();
      return;
    }
    if (!this.preloading) {
      this.preloadNext();
    }
  };

  private readonly handleEnded = (): void => {
    if (this.destroyed) {
      return;
    }
    if (this.transitioning) {
      // The outgoing Track is gone while its replacement is still starting. If
      // that start resolves blocked, beginPlayback arms the capped retry because
      // nothing remains audible.
      this.currentAudible = false;
      this.awaitingTransition = false;
      return;
    }
    this.currentAudible = false;
    this.awaitingTransition = false;

    const pending = this.pendingTrack;
    if (pending !== null) {
      // A blocked crossfade left a verified next Track pending while the old
      // Track kept playing. It has now ended, so start the pending Track
      // immediately rather than leaving dead air.
      this.pendingTrack = null;
      this.beginPlayback(pending, 0);
      return;
    }

    const track = this.preloadedTrack;
    if (track !== null) {
      this.preloadedTrack = null;
      this.beginPlayback(track, 0);
      return;
    }
    if (this.preloading) {
      return;
    }
    this.playNextCandidate(0);
  };

  private readonly handleError = (): void => {
    if (this.destroyed || this.transitioning || !this.currentAudible) {
      return;
    }
    this.currentAudible = false;
    this.awaitingTransition = false;

    const track = this.preloadedTrack;
    if (track !== null) {
      this.preloadedTrack = null;
      this.beginPlayback(track, 0);
      return;
    }
    if (!this.preloading) {
      this.playNextCandidate(0);
    }
  };

  private readonly handleOnline = (): void => {
    if (this.destroyed || this.retryTimer === null) {
      return;
    }
    this.clearRetryTimer();
    this.retryAttempt = 0;
    this.retryCycle();
  };
}
