import { afterEach, describe, expect, it, vi } from "vitest";
import Hls from "hls.js";
import type { VideoFeed, VideoSlot, VideoSlotHandlers } from "../src/contracts.js";
import { HlsVideoSlotFactory } from "../src/video/hls-video-slot.js";

const FEED: VideoFeed = {
  url: "https://example.test/lysa-hora.m3u8",
  feedType: "live",
};
const RECORDED_FEED: VideoFeed = {
  feedType: "recorded",
  provider: "holidayinfo",
  cameraId: "2187",
  cameraAlias: "ldsnezka",
  url: "https://holidayinfo.cz/hol3_data.php?type=camvideo&ext=mp4&camid=2187&dt=20261222110819",
};

type Listener = () => void;

/** Minimal stand-in for a media element: records listeners and lets tests fire events. */
class FakeVideoElement {
  readonly listeners = new Map<string, Set<Listener>>();
  readonly removed = vi.fn();
  readonly attributes = new Map<string, string>();
  readonly classList = { add: vi.fn(), remove: vi.fn() };
  muted = false;
  playsInline = false;
  loop = false;
  src = "";
  error: Error | null = null;
  canPlayTypeResult = "maybe";
  play = vi.fn(() => Promise.resolve());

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
    return this.canPlayTypeResult;
  }

  pause(): void {}

  load(): void {}

  removeAttribute(name: string): void {
    if (name === "src") {
      this.src = "";
    }
    this.attributes.delete(name);
  }

  remove(): void {
    this.removed();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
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
  vi.restoreAllMocks();
});

describe("VideoSlot recorded MP4 playback", () => {
  it("plays recorded feeds directly on the muted looping video element without initializing hls.js", () => {
    const isSupported = vi
      .spyOn(Hls, "isSupported")
      .mockImplementation(() => {
        throw new Error("hls.js must not initialize for recorded feeds");
      });
    const { slot, video } = createSlot();
    video.canPlayTypeResult = "";
    const { handlers, mocks } = createHandlers();

    slot.load(RECORDED_FEED, handlers);

    expect(isSupported).not.toHaveBeenCalled();
    expect(video.src).toBe(RECORDED_FEED.url);
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.attributes.get("muted")).toBe("");
    expect(video.attributes.get("playsinline")).toBe("");
    expect(mocks.onError).not.toHaveBeenCalled();
  });

  it("emits onLive, onStall, onRecovered, and onError for recorded playback", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(RECORDED_FEED, handlers);

    video.dispatch("playing");
    expect(mocks.onLive).toHaveBeenCalledTimes(1);

    video.dispatch("waiting");
    expect(mocks.onStall).toHaveBeenCalledTimes(1);

    video.dispatch("playing");
    expect(mocks.onRecovered).toHaveBeenCalledTimes(1);

    video.error = new Error("mp4 decode failed");
    video.dispatch("error");
    expect(mocks.onError).toHaveBeenCalledWith(video.error);
  });

  it("reports an error when a recorded feed has no resolved MP4 URL", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    const unresolved: VideoFeed = {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2187",
      cameraAlias: "ldsnezka",
    };

    slot.load(unresolved, handlers);

    expect(video.src).toBe("");
    expect(video.play).not.toHaveBeenCalled();
    expect(mocks.onError).toHaveBeenCalledTimes(1);
  });

  it("clears looping when switching back to a live HLS feed", () => {
    const { slot, video } = createSlot();
    const { handlers } = createHandlers();

    slot.load(RECORDED_FEED, handlers);
    expect(video.loop).toBe(true);

    slot.load(FEED, handlers);
    expect(video.loop).toBe(false);
    expect(video.src).toBe(FEED.url);
  });

  it("stops forwarding recorded events after destroy", () => {
    const { slot, video } = createSlot();
    const { handlers, mocks } = createHandlers();
    slot.load(RECORDED_FEED, handlers);

    slot.destroy();
    video.dispatch("playing");
    video.dispatch("waiting");
    video.dispatch("error");

    expect(mocks.onLive).not.toHaveBeenCalled();
    expect(mocks.onStall).not.toHaveBeenCalled();
    expect(mocks.onError).not.toHaveBeenCalled();
    expect(video.removed).toHaveBeenCalledTimes(1);
  });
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
