import type {
  Rng,
  SoundtrackPlayback,
  SoundtrackPlayer,
  SoundtrackState,
  SoundtrackStatus,
  Track,
} from "../contracts.js";
import { ShuffleBag } from "./shuffle-bag.js";

const DEFAULT_CROSSFADE_MS = 2500;
const RETRY_BASE_MS = 15_000;
const RETRY_CAP_MS = 60_000;

export interface SoundtrackControllerDeps {
  tracks: readonly Track[];
  player: SoundtrackPlayer;
  rng: Rng;
  onState?: (state: SoundtrackState) => void;
  crossfadeMs?: number;
}

type AttemptOutcome = "playing" | "blocked" | "failed";

/**
 * Orchestrates the endless Soundtrack independently of the video tour.
 *
 * Tracks are drawn from a non-repeating shuffle bag, verified/preloaded ahead
 * of time, and started shortly before the current Track ends so the player can
 * overlap them in a true audible crossfade. If every candidate fails to load,
 * preloading retries with capped backoff and resumes immediately on `online`.
 */
export class SoundtrackController {
  private readonly tracks: readonly Track[];
  private readonly player: SoundtrackPlayer;
  private readonly onState: ((state: SoundtrackState) => void) | undefined;
  private readonly crossfadeMs: number;
  private readonly bag: ShuffleBag<Track>;

  private state: SoundtrackState = {
    currentTrack: null,
    hintVisible: false,
    playback: "idle",
  };
  private current: Track | null = null;
  private preloaded: Track | null = null;
  private preloadInFlight: Promise<void> | null = null;
  private crossfadeTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = RETRY_BASE_MS;
  private failureStreak = 0;
  private started = false;
  private stopped = false;
  private starting = false;
  private advancing = false;
  private unlocking = false;

  constructor(deps: SoundtrackControllerDeps) {
    this.tracks = deps.tracks;
    this.player = deps.player;
    this.onState = deps.onState;
    this.crossfadeMs = deps.crossfadeMs ?? DEFAULT_CROSSFADE_MS;
    this.bag = new ShuffleBag(deps.tracks, deps.rng);
  }

  start(): SoundtrackState {
    if (this.started) {
      return this.state;
    }
    this.started = true;
    this.player.onEnded(() => {
      void this.advance("ended");
    });
    this.player.onError((error: unknown) => {
      this.handlePlaybackError(error);
    });
    void this.playInitial();
    return this.state;
  }

  /**
   * Invoked from the first pointer/keyboard gesture while the hint is visible.
   * `player.unlock()` is called synchronously so browsers see the gesture.
   */
  unlock(): Promise<SoundtrackState> {
    if (this.stopped || !this.state.hintVisible || this.unlocking) {
      return Promise.resolve(this.state);
    }

    this.unlocking = true;
    const attempt = this.player.unlock();
    return attempt
      .then((result: SoundtrackPlayback) => {
        if (this.stopped) {
          return this.state;
        }
        if (result !== "playing") {
          this.setPlayback("blocked");
          return this.state;
        }

        const track = this.current;
        if (!track) {
          this.setPlayback("idle");
          void this.playInitial();
          return this.state;
        }

        this.bag.markPlayed(track);
        this.failureStreak = 0;
        this.retryDelayMs = RETRY_BASE_MS;
        this.clearRetryTimer();
        this.setPlayback("playing");
        this.scheduleCrossfade(track);
        this.preloadNext();
        return this.state;
      })
      .catch(() => {
        if (!this.stopped) {
          this.setPlayback("blocked");
        }
        return this.state;
      })
      .finally(() => {
        this.unlocking = false;
      });
  }

  handleOnline(): void {
    if (this.stopped || this.starting) {
      return;
    }
    this.clearRetryTimer();
    this.retryDelayMs = RETRY_BASE_MS;
    this.recover();
  }

  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.clearCrossfadeTimer();
    this.clearRetryTimer();
    this.unlocking = false;
    this.player.destroy();
  }

  getState(): SoundtrackState {
    return this.state;
  }

  private async playInitial(): Promise<void> {
    if (this.starting) {
      return;
    }
    this.starting = true;
    try {
      while (!this.stopped) {
        const track = this.bag.draw();
        if (!track) {
          this.enterRetry();
          return;
        }
        const outcome = await this.attemptPlay(track, 0);
        if (outcome !== "failed") {
          return;
        }
        if (this.failureStreak >= this.tracks.length) {
          this.enterRetry();
          return;
        }
      }
    } finally {
      this.starting = false;
    }
  }

  private async advance(trigger: "crossfade" | "ended"): Promise<void> {
    if (this.stopped || this.advancing) {
      return;
    }
    this.advancing = true;
    this.clearCrossfadeTimer();
    try {
      await this.playNextAvailable(this.crossfadeMs, trigger === "ended");
    } finally {
      this.advancing = false;
    }
  }

  private async playNextAvailable(crossfadeMs: number, idleWhenExhausted: boolean): Promise<void> {
    while (!this.stopped) {
      const track = await this.takeNextTrack();
      if (!track) {
        if (idleWhenExhausted) {
          this.setPlayback("idle");
        }
        this.enterRetry();
        return;
      }

      const outcome = await this.attemptPlay(track, crossfadeMs);
      if (outcome !== "failed") {
        return;
      }
      if (this.failureStreak >= this.tracks.length) {
        this.enterRetry();
        return;
      }
    }
  }

  private async attemptPlay(track: Track, crossfadeMs: number): Promise<AttemptOutcome> {
    try {
      const result = await this.player.play(track, crossfadeMs);
      if (this.stopped) {
        return "failed";
      }
      if (result === "blocked") {
        this.current = track;
        this.setPlayback("blocked");
        return "blocked";
      }

      this.current = track;
      this.bag.markPlayed(track);
      this.failureStreak = 0;
      this.retryDelayMs = RETRY_BASE_MS;
      this.clearRetryTimer();
      this.setPlayback("playing");
      this.scheduleCrossfade(track);
      this.preloadNext();
      return "playing";
    } catch {
      if (this.stopped) {
        return "failed";
      }
      this.bag.requeue(track);
      this.failureStreak += 1;
      return "failed";
    }
  }

  private async takeNextTrack(): Promise<Track | null> {
    if (this.preloaded) {
      return this.consumePreloaded();
    }
    if (this.preloadInFlight) {
      await this.preloadInFlight;
    }
    const verifiedWhileWaiting = this.consumePreloaded();
    if (verifiedWhileWaiting) {
      return verifiedWhileWaiting;
    }
    if (this.stopped || this.failureStreak >= this.tracks.length) {
      return null;
    }

    this.preloadNext();
    if (this.preloadInFlight) {
      await this.preloadInFlight;
    }
    return this.consumePreloaded();
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private consumePreloaded(): Track | null {
    const track = this.preloaded;
    this.preloaded = null;
    return track;
  }

  private preloadNext(): void {
    if (this.stopped || this.preloaded || this.preloadInFlight) {
      return;
    }
    const promise = this.runPreload();
    this.preloadInFlight = promise;
    void promise.finally(() => {
      if (this.preloadInFlight === promise) {
        this.preloadInFlight = null;
      }
    });
  }

  private async runPreload(): Promise<void> {
    while (!this.stopped && !this.preloaded) {
      if (this.failureStreak >= this.tracks.length) {
        this.enterRetry();
        return;
      }

      const candidate = this.bag.draw();
      if (!candidate) {
        this.enterRetry();
        return;
      }

      if (!(await this.verifyCandidate(candidate))) {
        if (this.failureStreak >= this.tracks.length) {
          this.enterRetry();
          return;
        }
        continue;
      }

      if (this.isStopped()) {
        this.bag.requeue(candidate);
        return;
      }
      this.preloaded = candidate;
      this.failureStreak = 0;
      this.retryDelayMs = RETRY_BASE_MS;
      this.clearRetryTimer();
      return;
    }
  }

  private async verifyCandidate(candidate: Track): Promise<boolean> {
    try {
      await this.player.preload(candidate);
      return true;
    } catch {
      this.bag.requeue(candidate);
      this.failureStreak += 1;
      return false;
    }
  }

  private scheduleCrossfade(track: Track): void {
    this.clearCrossfadeTimer();
    const delay = Math.max(0, track.durationSec * 1000 - this.crossfadeMs);
    this.crossfadeTimer = setTimeout(() => {
      this.crossfadeTimer = null;
      void this.advance("crossfade");
    }, delay);
  }

  private clearCrossfadeTimer(): void {
    if (this.crossfadeTimer !== null) {
      clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
  }

  private enterRetry(): void {
    if (this.stopped || this.tracks.length === 0 || this.retryTimer !== null) {
      return;
    }
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(delay * 2, RETRY_CAP_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.recover();
    }, delay);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private recover(): void {
    if (this.stopped || this.starting || this.state.playback === "blocked") {
      return;
    }
    this.failureStreak = 0;
    if (this.state.playback === "playing" && this.current) {
      if (this.crossfadeTimer !== null) {
        this.preloadNext();
      } else {
        void this.advance("ended");
      }
      return;
    }
    void this.playInitial();
  }

  private handlePlaybackError(_error: unknown): void {
    if (this.stopped) {
      return;
    }
    this.clearCrossfadeTimer();
    this.failureStreak = 0;
    void this.advance("ended");
  }

  private setPlayback(playback: SoundtrackStatus): void {
    const next: SoundtrackState = {
      currentTrack: this.current,
      hintVisible: playback === "blocked",
      playback,
    };
    if (
      next.currentTrack === this.state.currentTrack &&
      next.playback === this.state.playback &&
      next.hintVisible === this.state.hintVisible
    ) {
      return;
    }
    this.state = next;
    this.onState?.(next);
  }
}
