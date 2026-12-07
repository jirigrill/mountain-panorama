import type { PlaybackResult, SoundtrackPlayer, Track } from "../contracts.js";
import { SOUNDTRACK_CROSSFADE_MS } from "../soundtrack/controller.js";

/** A Track must reach `canplay` within this window before it is considered verified. */
export const AUDIO_PRELOAD_TIMEOUT_MS = 8_000;

const FADE_STEP_MS = 50;

type Timer = ReturnType<typeof setInterval>;

interface PreparedTrack {
  readonly track: Track;
  readonly element: HTMLAudioElement;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function isAutoplayBlocked(error: unknown): boolean {
  return error instanceof Error && error.name === "NotAllowedError";
}

/**
 * Multi-deck <audio> adapter with self-hosted Track preloading and an audible
 * volume crossfade. The active deck reports remaining duration so the
 * controller can start the next Track ~2.5 s before the current one ends.
 *
 * Three decks are required so a Track can be verified for the next transition
 * while the incoming deck ramps in and the outgoing deck is still fading out.
 */
class HtmlSoundtrackPlayer implements SoundtrackPlayer {
  private readonly decks: readonly HTMLAudioElement[];
  private readonly endedListeners = new Set<() => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();
  private readonly remainingListeners = new Set<(remainingMs: number) => void>();

  private active: HTMLAudioElement | null = null;
  private current: HTMLAudioElement | null = null;
  private prepared: PreparedTrack | null = null;
  private fadingOut: HTMLAudioElement | null = null;
  private fadeTimer: Timer | null = null;
  private preloadCleanup: (() => void) | null = null;
  private preloadFail: ((error: Error) => void) | null = null;
  private destroyed = false;

  constructor() {
    this.decks = [this.createDeck(), this.createDeck(), this.createDeck()];
  }

  preload(track: Track): Promise<void> {
    if (this.destroyed) {
      return Promise.reject(new Error("Soundtrack player is destroyed"));
    }
    if (this.prepared?.track.id === track.id) {
      return Promise.resolve();
    }

    this.releasePrepared();
    const element = this.findIdleDeck();
    if (element === null) {
      return Promise.reject(new Error("No idle audio deck available for preloading"));
    }

    this.stopElement(element);
    element.src = track.url;
    element.load();
    this.prepared = { track, element };

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = (): void => {
        element.removeEventListener("canplay", handleReady);
        element.removeEventListener("error", handleError);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        this.preloadCleanup = null;
        this.preloadFail = null;
      };

      const fail = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        if (this.prepared?.element === element) {
          this.prepared = null;
        }
        this.stopElement(element);
        reject(error);
      };

      const handleReady = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      };

      const handleError = (): void => {
        fail(new Error(`Failed to preload Track "${track.id}"`));
      };

      element.addEventListener("canplay", handleReady);
      element.addEventListener("error", handleError);
      timer = setTimeout(() => {
        fail(new Error(`Timed out preloading Track "${track.id}"`));
      }, AUDIO_PRELOAD_TIMEOUT_MS);
      this.preloadCleanup = cleanup;
      this.preloadFail = fail;
    });
  }

  play(track: Track, crossfadeMs: number): Promise<PlaybackResult> {
    if (this.destroyed) {
      return Promise.resolve("blocked");
    }

    const outgoing = this.active;
    let incoming: HTMLAudioElement;
    const prepared = this.prepared;
    if (prepared?.track.id === track.id) {
      incoming = prepared.element;
      this.prepared = null;
    } else {
      this.releasePrepared();
      const idle = this.findIdleDeck();
      if (idle === null) {
        return Promise.reject(new Error("No idle audio deck available for playback"));
      }
      incoming = idle;
      this.stopElement(incoming);
      incoming.src = track.url;
      incoming.load();
    }

    this.current = incoming;
    incoming.volume = outgoing === null || outgoing === incoming || crossfadeMs <= 0 ? 1 : 0;
    const attempt = incoming.play();

    return attempt.then(() => {
      if (this.destroyed) {
        this.stopElement(incoming);
        return "blocked";
      }
      this.active = incoming;
      this.startFade(outgoing, incoming, crossfadeMs);
      return "playing";
    }).catch((error: unknown) => {
      if (isAutoplayBlocked(error)) {
        return "blocked";
      }
      if (this.current === incoming) {
        this.current = outgoing;
      }
      this.stopElement(incoming);
      throw toError(error);
    });
  }

  unlock(): Promise<PlaybackResult> {
    if (this.destroyed) {
      return Promise.resolve("blocked");
    }
    const incoming = this.current;
    if (incoming === null) {
      return Promise.resolve("blocked");
    }

    const outgoing = this.active;
    // Invoked before any await so the call stays inside the user gesture.
    const attempt = incoming.play();

    return attempt.then(() => {
      if (this.destroyed) {
        this.stopElement(incoming);
        return "blocked";
      }
      this.active = incoming;
      this.startFade(outgoing, incoming, SOUNDTRACK_CROSSFADE_MS);
      return "playing";
    }).catch((error: unknown) => {
      if (isAutoplayBlocked(error)) {
        return "blocked";
      }
      throw toError(error);
    });
  }

  onEnded(listener: () => void): void {
    this.endedListeners.add(listener);
  }

  onError(listener: (error: Error) => void): void {
    this.errorListeners.add(listener);
  }

  onTimeRemaining(listener: (remainingMs: number) => void): void {
    this.remainingListeners.add(listener);
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.clearFade();
    this.preloadFail?.(new Error("Soundtrack player was destroyed"));
    this.preloadCleanup?.();
    this.releasePrepared();
    this.active = null;
    this.current = null;
    for (const deck of this.decks) {
      this.removeDeckListeners(deck);
      this.stopElement(deck);
    }
    this.endedListeners.clear();
    this.errorListeners.clear();
    this.remainingListeners.clear();
  }

  private createDeck(): HTMLAudioElement {
    const audio = new Audio();
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.addEventListener("timeupdate", this.handleTimeUpdate);
    audio.addEventListener("ended", this.handleEnded);
    audio.addEventListener("error", this.handleError);
    return audio;
  }

  private removeDeckListeners(audio: HTMLAudioElement): void {
    audio.removeEventListener("timeupdate", this.handleTimeUpdate);
    audio.removeEventListener("ended", this.handleEnded);
    audio.removeEventListener("error", this.handleError);
  }

  private findIdleDeck(): HTMLAudioElement | null {
    return (
      this.decks.find(
        (deck) =>
          deck !== this.active &&
          deck !== this.current &&
          deck !== this.fadingOut &&
          deck !== this.prepared?.element,
      ) ?? null
    );
  }

  private releasePrepared(): void {
    const prepared = this.prepared;
    this.prepared = null;
    if (prepared !== null) {
      this.stopElement(prepared.element);
    }
  }

  private stopElement(element: HTMLAudioElement): void {
    element.pause();
    element.removeAttribute("src");
    element.load();
    element.volume = 1;
  }

  private startFade(
    outgoing: HTMLAudioElement | null,
    incoming: HTMLAudioElement,
    crossfadeMs: number,
  ): void {
    this.clearFade();
    if (outgoing === null || outgoing === incoming) {
      incoming.volume = 1;
      return;
    }
    if (crossfadeMs <= 0) {
      this.stopElement(outgoing);
      incoming.volume = 1;
      return;
    }

    this.fadingOut = outgoing;
    const startedAt = Date.now();
    incoming.volume = 0;
    this.fadeTimer = setInterval(() => {
      const progress = Math.min(1, (Date.now() - startedAt) / crossfadeMs);
      incoming.volume = progress;
      outgoing.volume = 1 - progress;
      if (progress >= 1) {
        this.clearFade();
        incoming.volume = 1;
      }
    }, FADE_STEP_MS);
  }

  private clearFade(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    const fadingOut = this.fadingOut;
    this.fadingOut = null;
    if (fadingOut !== null) {
      this.stopElement(fadingOut);
    }
  }

  private readonly handleTimeUpdate = (event: Event): void => {
    const element = event.currentTarget;
    if (!(element instanceof HTMLAudioElement) || element !== this.active) {
      return;
    }
    const duration = element.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const remainingMs = Math.max(0, (duration - element.currentTime) * 1_000);
    for (const listener of this.remainingListeners) {
      listener(remainingMs);
    }
  };

  private readonly handleEnded = (event: Event): void => {
    const element = event.currentTarget;
    if (!(element instanceof HTMLAudioElement) || element !== this.active) {
      return;
    }
    for (const listener of this.endedListeners) {
      listener();
    }
  };

  private readonly handleError = (event: Event): void => {
    const element = event.currentTarget;
    if (!(element instanceof HTMLAudioElement) || element !== this.active) {
      return;
    }
    const error = new Error(`Audio playback failed for ${element.currentSrc}`);
    for (const listener of this.errorListeners) {
      listener(error);
    }
  };
}

export function createHtmlSoundtrackPlayer(): SoundtrackPlayer {
  return new HtmlSoundtrackPlayer();
}
