import Hls from "hls.js";
import type {
  VideoFeed,
  VideoSlot,
  VideoSlotCallbacks,
  VideoSlotFactory,
} from "../contracts.js";
import { CROSSFADE_MS } from "../viewer/viewer.js";

const HLS_MIME_TYPE = "application/vnd.apple.mpegurl";

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/**
 * Thin hls.js adapter over a chromeless, permanently muted <video> element.
 * This is the only concrete VideoSlot in v1; no iframe, YouTube, or MP4 adapters.
 */
class HlsVideoSlot implements VideoSlot {
  private readonly video: HTMLVideoElement;
  private callbacks: VideoSlotCallbacks | null = null;
  private hls: Hls | null = null;
  private stalled = false;

  private readonly handlePlaying = (): void => {
    const callbacks = this.callbacks;
    if (callbacks === null) {
      return;
    }
    callbacks.onLive();
    if (this.stalled) {
      this.stalled = false;
      callbacks.onRecovered();
    }
  };

  private readonly handleWaiting = (): void => {
    if (this.callbacks === null) {
      return;
    }
    this.stalled = true;
    this.callbacks.onStall();
  };

  private readonly handleVideoError = (): void => {
    this.callbacks?.onError(new Error("Video playback failed"));
  };

  constructor(host: HTMLElement) {
    this.video = document.createElement("video");
    this.video.className = "video-slot";
    // Single source of truth for the crossfade duration shared with the CSS.
    this.video.style.setProperty("--crossfade-ms", `${String(CROSSFADE_MS)}ms`);
    this.video.muted = true;
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.video.controls = false;
    this.video.tabIndex = -1;
    this.video.setAttribute("muted", "");
    this.video.setAttribute("playsinline", "");
    this.video.setAttribute("autoplay", "");
    this.video.setAttribute("aria-hidden", "true");
    this.video.addEventListener("playing", this.handlePlaying);
    this.video.addEventListener("waiting", this.handleWaiting);
    this.video.addEventListener("error", this.handleVideoError);
    host.append(this.video);
  }

  load(feed: VideoFeed, callbacks: VideoSlotCallbacks): void {
    this.callbacks = callbacks;
    this.stalled = false;
    this.destroyHls();
    this.video.removeAttribute("src");
    this.video.load();

    if (Hls.isSupported()) {
      const hls = new Hls();
      this.hls = hls;

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          callbacks.onError(new Error(`HLS playback failed (${data.type})`));
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        this.play();
      });

      hls.loadSource(feed.url);
      hls.attachMedia(this.video);
      return;
    }

    if (this.video.canPlayType(HLS_MIME_TYPE) !== "") {
      this.video.src = feed.url;
      this.play();
      return;
    }

    callbacks.onError(new Error("HLS is not supported in this browser"));
  }

  activate(): void {
    this.video.classList.add("is-active");
  }

  destroy(): void {
    this.callbacks = null;
    this.destroyHls();
    this.video.removeEventListener("playing", this.handlePlaying);
    this.video.removeEventListener("waiting", this.handleWaiting);
    this.video.removeEventListener("error", this.handleVideoError);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.video.remove();
  }

  private play(): void {
    void this.video.play().catch((error: unknown) => {
      this.callbacks?.onError(toError(error));
    });
  }

  private destroyHls(): void {
    const hls = this.hls;
    this.hls = null;
    if (hls !== null) {
      hls.destroy();
    }
  }
}

export function createHlsVideoSlotFactory(host: HTMLElement): VideoSlotFactory {
  return {
    create() {
      return new HlsVideoSlot(host);
    },
  };
}
