import type { SoundtrackPlayback, SoundtrackPlayer, Track } from "../contracts.js";

const DEFAULT_LOAD_TIMEOUT_MS = 8000;
const FADE_STEP_MS = 50;

interface MediaEntry {
  track: Track;
  element: HTMLAudioElement;
}

function isAutoplayBlocked(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "NotAllowedError"
  );
}

/**
 * Browser adapter for the SoundtrackPlayer seam.
 *
 * A pair of HTMLAudioElements crossfades same-origin self-hosted Tracks while
 * preloading verifies the next Track ahead of time. Every load is bounded by a
 * timeout and all timers, media nodes, and listeners are released on destroy.
 */
export class HtmlAudioSoundtrackPlayer implements SoundtrackPlayer {
  private readonly preloaded = new Map<string, HTMLAudioElement>();
  private readonly elements = new Set<HTMLAudioElement>();
  private readonly pendingLoadCancels = new Set<() => void>();
  private active: MediaEntry | null = null;
  private pending: MediaEntry | null = null;
  private fadingOut: HTMLAudioElement | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private endedHandler: (() => void) | null = null;
  private errorHandler: ((error: unknown) => void) | null = null;
  private destroyed = false;

  private readonly handleEnded = (event: Event): void => {
    if (event.target === this.active?.element) {
      this.endedHandler?.();
    }
  };

  private readonly handleMediaError = (event: Event): void => {
    if (event.target === this.active?.element || event.target === this.pending?.element) {
      this.errorHandler?.(new Error("Audio playback failed"));
    }
  };

  async preload(track: Track): Promise<void> {
    if (this.destroyed) {
      throw new Error("Soundtrack player has been destroyed");
    }
    if (this.preloaded.has(track.id) || this.active?.track.id === track.id) {
      return;
    }

    const element = this.createElement(track);
    this.preloaded.set(track.id, element);
    try {
      await this.waitForCanPlay(element);
    } catch (error) {
      this.preloaded.delete(track.id);
      this.disposeElement(element);
      throw error instanceof Error ? error : new Error("Audio preload failed");
    }
  }

  async play(track: Track, crossfadeMs: number): Promise<SoundtrackPlayback> {
    if (this.destroyed) {
      throw new Error("Soundtrack player has been destroyed");
    }

    const element = this.takeElement(track);
    const previous = this.active;
    const shouldFade = crossfadeMs > 0 && previous !== null && previous.element !== element;
    const stale = this.pending;
    this.pending = null;
    if (stale && stale.element !== element) {
      this.disposeElement(stale.element);
    }
    element.volume = shouldFade ? 0 : 1;

    try {
      await element.play();
    } catch (error) {
      if (isAutoplayBlocked(error)) {
        element.volume = 1;
        this.pending = { element, track };
        return "blocked";
      }
      this.disposeElement(element);
      throw error instanceof Error ? error : new Error("Audio playback failed");
    }

    if (this.isDestroyed()) {
      this.disposeElement(element);
      return "playing";
    }

    // Another play() may have resolved while this one was awaiting play().
    this.disposeSupersededActive(element, previous);

    const incoming: MediaEntry = { element, track };
    this.active = incoming;

    if (previous && shouldFade) {
      this.crossfade(previous, incoming, crossfadeMs);
    } else {
      if (previous) {
        this.disposeElement(previous.element);
      }
      element.volume = 1;
    }
    return "playing";
  }

  async unlock(): Promise<SoundtrackPlayback> {
    const pending = this.pending;
    if (!pending) {
      return this.active ? "playing" : "blocked";
    }

    const playAttempt = pending.element.play();
    try {
      await playAttempt;
    } catch (error) {
      if (isAutoplayBlocked(error)) {
        return "blocked";
      }
      if (this.pending === pending) {
        this.pending = null;
      }
      this.disposeElement(pending.element);
      throw error instanceof Error ? error : new Error("Audio playback failed");
    }

    if (this.destroyed) {
      return "playing";
    }

    if (this.pending === pending) {
      this.pending = null;
    }
    if (this.active && this.active.element !== pending.element) {
      this.disposeElement(this.active.element);
    }
    pending.element.volume = 1;
    this.active = pending;
    return "playing";
  }

  onEnded(handler: () => void): void {
    this.endedHandler = handler;
  }

  onError(handler: (error: unknown) => void): void {
    this.errorHandler = handler;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.clearFade();
    for (const cancel of [...this.pendingLoadCancels]) {
      cancel();
    }
    this.pendingLoadCancels.clear();
    for (const element of [...this.elements]) {
      this.disposeElement(element);
    }
    this.elements.clear();
    this.preloaded.clear();
    this.active = null;
    this.pending = null;
    this.endedHandler = null;
    this.errorHandler = null;
  }

  private isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * Dispose an active entry that a concurrent play() left behind, unless it is
   * the intended previous element (handled by the crossfade below) or already
   * fading out, so concurrent calls can never leave two audible elements alive.
   */
  private disposeSupersededActive(element: HTMLAudioElement, previous: MediaEntry | null): void {
    const latestActive = this.active;
    if (
      latestActive !== null &&
      latestActive !== previous &&
      latestActive.element !== element &&
      latestActive.element !== this.fadingOut
    ) {
      this.disposeElement(latestActive.element);
    }
  }

  private createElement(track: Track): HTMLAudioElement {
    const element = document.createElement("audio");
    element.preload = "auto";
    element.volume = 0;
    element.src = track.url;
    element.addEventListener("ended", this.handleEnded);
    element.addEventListener("error", this.handleMediaError);
    this.elements.add(element);
    return element;
  }

  private takeElement(track: Track): HTMLAudioElement {
    const preloaded = this.preloaded.get(track.id);
    if (preloaded) {
      this.preloaded.delete(track.id);
      return preloaded;
    }
    return this.createElement(track);
  }

  private waitForCanPlay(element: HTMLAudioElement): Promise<void> {
    return new Promise((resolve, reject) => {
      if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        resolve();
        return;
      }

      let timeout: ReturnType<typeof setTimeout> | null = null;
      let settled = false;

      const cleanup = (): void => {
        if (timeout !== null) {
          clearTimeout(timeout);
          timeout = null;
        }
        element.removeEventListener("canplay", handleReady);
        element.removeEventListener("canplaythrough", handleReady);
        element.removeEventListener("loadeddata", handleReady);
        element.removeEventListener("error", handleError);
        this.pendingLoadCancels.delete(cancel);
      };
      const fail = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      };
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      };
      const handleReady = (): void => {
        finish();
      };
      const handleError = (): void => {
        fail(new Error(`Audio load failed for ${element.src}`));
      };
      const cancel = (): void => {
        fail(new Error("Soundtrack player destroyed during preload"));
      };

      this.pendingLoadCancels.add(cancel);
      timeout = setTimeout(() => {
        fail(new Error(`Audio load timed out for ${element.src}`));
      }, DEFAULT_LOAD_TIMEOUT_MS);

      element.addEventListener("canplay", handleReady);
      element.addEventListener("canplaythrough", handleReady);
      element.addEventListener("loadeddata", handleReady);
      element.addEventListener("error", handleError);
      try {
        element.load();
      } catch (error) {
        fail(error instanceof Error ? error : new Error("Audio load failed"));
      }
    });
  }

  private crossfade(previous: MediaEntry, incoming: MediaEntry, crossfadeMs: number): void {
    this.clearFade();
    const durationMs = Math.max(1, crossfadeMs);
    const startedAt = Date.now();
    this.fadingOut = previous.element;

    this.fadeTimer = setInterval(() => {
      const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
      incoming.element.volume = progress;
      previous.element.volume = 1 - progress;
      if (progress >= 1) {
        this.clearFade();
      }
    }, FADE_STEP_MS);
  }

  private clearFade(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.fadingOut) {
      this.disposeElement(this.fadingOut);
      this.fadingOut = null;
    }
  }

  private disposeElement(element: HTMLAudioElement): void {
    element.removeEventListener("ended", this.handleEnded);
    element.removeEventListener("error", this.handleMediaError);
    element.pause();
    element.removeAttribute("src");
    element.load();
    this.elements.delete(element);
    for (const [id, preloadedElement] of this.preloaded) {
      if (preloadedElement === element) {
        this.preloaded.delete(id);
      }
    }
  }
}
