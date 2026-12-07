import { vi } from "vitest";

interface FakeAudioConfig {
  canPlayOnLoad: boolean;
  playError: Error | null;
}

const config: FakeAudioConfig = {
  canPlayOnLoad: true,
  playError: null,
};

const created: FakeAudioElement[] = [];

/**
 * Minimal <audio> double for the HTML adapter tests.
 *
 * Installed as both `globalThis.Audio` and `globalThis.HTMLAudioElement` so the
 * adapter's `new Audio()` calls and `instanceof HTMLAudioElement` guards resolve
 * to the same fake. `load()` schedules a single `canplay` event on the microtask
 * queue, matching a successful decode without touching the network.
 */
export class FakeAudioElement extends EventTarget {
  preload = "";
  volume = 1;
  currentTime = 0;
  duration = 0;
  paused = true;
  playCallCount = 0;

  private source = "";
  private readonly attributes = new Map<string, string>();

  constructor() {
    super();
    created.push(this);
  }

  get src(): string {
    return this.source;
  }

  set src(value: string) {
    this.source = value;
  }

  get currentSrc(): string {
    return this.source;
  }

  play(): Promise<void> {
    this.playCallCount += 1;
    if (config.playError !== null) {
      return Promise.reject(config.playError);
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
  }

  load(): void {
    if (!config.canPlayOnLoad || this.source === "") {
      return;
    }
    queueMicrotask(() => {
      if (this.source !== "") {
        this.dispatchEvent(new Event("canplay"));
      }
    });
  }

  setAttribute(name: string, value: string): void {
    if (name === "src") {
      this.source = value;
      return;
    }
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === "src") {
      this.source = "";
    }
  }

  getAttribute(name: string): string | null {
    if (name === "src") {
      return this.source === "" ? null : this.source;
    }
    return this.attributes.get(name) ?? null;
  }
}

export interface FakeAudioHarness {
  readonly instances: readonly FakeAudioElement[];
  setCanPlayOnLoad(value: boolean): void;
  restore(): void;
}

/** Installs the fake audio globals for one test and returns its created decks. */
export function installFakeAudio(
  options: { canPlayOnLoad?: boolean; playError?: Error } = {},
): FakeAudioHarness {
  created.length = 0;
  config.canPlayOnLoad = options.canPlayOnLoad ?? true;
  config.playError = options.playError ?? null;

  vi.stubGlobal("Audio", FakeAudioElement);
  vi.stubGlobal("HTMLAudioElement", FakeAudioElement);

  return {
    get instances(): readonly FakeAudioElement[] {
      return created;
    },
    setCanPlayOnLoad(value) {
      config.canPlayOnLoad = value;
    },
    restore() {
      vi.unstubAllGlobals();
      created.length = 0;
      config.canPlayOnLoad = true;
      config.playError = null;
    },
  };
}
