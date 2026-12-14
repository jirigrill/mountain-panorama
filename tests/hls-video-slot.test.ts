import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoFeed, VideoSlot, VideoSlotHandlers } from "../src/contracts.js";
import { HlsVideoSlotFactory } from "../src/video/hls-video-slot.js";

const FEED: VideoFeed = {
  url: "https://example.test/lysa-hora.m3u8",
  feedType: "live",
};

type Listener = () => void;

/** Minimal stand-in for a media element: records listeners and lets tests fire events. */
class FakeVideoElement {
  readonly listeners = new Map<string, Set<Listener>>();
  readonly removed = vi.fn();
  readonly classList = { add: vi.fn(), remove: vi.fn() };
  muted = false;
  src = "";
  error: Error | null = null;

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }

  canPlayType(): string {
    // Desktop Chromium reports no native HLS; the fake claims it so load() keeps
    // the test on the media-element event path instead of booting hls.js.
    return "maybe";
  }

  play(): Promise<void> {
    return Promise.resolve();
  }

  pause(): void {}

  load(): void {}

  removeAttribute(): void {
    this.src = "";
  }

  remove(): void {
    this.removed();
  }

  setAttribute(): void {}
}

function createSlot(): { slot: VideoSlot; video: FakeVideoElement } {
  const video = new FakeVideoElement();
  vi.stubGlobal("document", {
    createElement: () => video,
  });
  const stage = { appendChild: () => undefined } as unknown as HTMLElement;
  return { slot: new HlsVideoSlotFactory(stage).create(), video };
}

function createHandlers() {
  const handlers = {
    onLive: vi.fn(),
    onError: vi.fn(),
    onStall: vi.fn(),
    onRecovered: vi.fn(),
  };
  return { handlers: handlers satisfies VideoSlotHandlers, mocks: handlers };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HlsVideoSlot stall signalling", () => {
  it("reports a mid-dwell MSE underrun surfaced as waiting", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(FEED, handlers);

    video.dispatch("waiting");

    expect(mocks.onStall).toHaveBeenCalledTimes(1);
    expect(mocks.onError).not.toHaveBeenCalled();
  });

  it("arms the stall timeout only once per underrun", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(FEED, handlers);

    video.dispatch("waiting");
    video.dispatch("waiting");
    video.dispatch("stalled");

    expect(mocks.onStall).toHaveBeenCalledTimes(1);
  });

  it("reports recovery when playback resumes after a waiting stall", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(FEED, handlers);

    video.dispatch("waiting");
    video.dispatch("playing");

    expect(mocks.onRecovered).toHaveBeenCalledTimes(1);
    expect(mocks.onLive).not.toHaveBeenCalled();

    video.dispatch("playing");

    expect(mocks.onLive).toHaveBeenCalledTimes(1);
    expect(mocks.onRecovered).toHaveBeenCalledTimes(1);
  });

  it("stops forwarding waiting stalls after destroy", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(FEED, handlers);

    slot.destroy();
    video.dispatch("waiting");

    expect(mocks.onStall).not.toHaveBeenCalled();
    expect(video.removed).toHaveBeenCalledTimes(1);
  });
});
