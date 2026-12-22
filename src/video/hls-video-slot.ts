import Hls from "hls.js";
import type {
  VideoFeed,
  VideoSlot,
  VideoSlotFactory,
  VideoSlotHandlers,
} from "../contracts.js";

const HLS_MIME_TYPE = "application/vnd.apple.mpegurl";

/** Chromeless `<video>` slot for live HLS streams and direct recorded MP4 clips. */
class HlsVideoSlot implements VideoSlot {
  private hls: Hls | null = null;
  private handlers: VideoSlotHandlers | null = null;
  private stalled = false;

  private readonly handlePlaying = (): void => {
    if (this.stalled) {
      this.stalled = false;
      this.handlers?.onRecovered();
      return;
    }
    this.handlers?.onLive();
  };

  private readonly handleStalled = (): void => {
    if (this.stalled) {
      return;
    }
    this.stalled = true;
    this.handlers?.onStall();
  };

  private readonly handleMediaError = (): void => {
    this.handlers?.onError(this.video.error ?? new Error("Video playback failed"));
  };

  constructor(private readonly video: HTMLVideoElement) {
    this.video.addEventListener("playing", this.handlePlaying);
    this.video.addEventListener("stalled", this.handleStalled);
    // MSE playback underruns surface as `waiting`, not `stalled`; both must arm the stall timeout.
    this.video.addEventListener("waiting", this.handleStalled);
    this.video.addEventListener("error", this.handleMediaError);
  }

  activate(): void {
    this.video.classList.add("active");
  }

  deactivate(): void {
    this.video.classList.remove("active");
  }

  load(feed: VideoFeed, handlers: VideoSlotHandlers): void {
    this.handlers = handlers;
    this.stalled = false;
    this.destroyPlayer();
    this.video.muted = true;
    this.video.playsInline = true;

    if (feed.feedType === "recorded") {
      this.loadRecorded(feed.url, handlers);
      return;
    }

    this.video.loop = false;
    if (this.video.canPlayType(HLS_MIME_TYPE) !== "") {
      this.video.src = feed.url;
      this.tryPlay();
      return;
    }

    if (!Hls.isSupported()) {
      handlers.onError(new Error("HLS playback is not supported in this browser"));
      return;
    }

    const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
    this.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      this.tryPlay();
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        this.handlers?.onError(new Error(`HLS playback failed: ${data.details}`));
      }
    });
    hls.loadSource(feed.url);
    hls.attachMedia(this.video);
  }

  private loadRecorded(
    url: string | undefined,
    handlers: VideoSlotHandlers,
  ): void {
    if (url === undefined || url.trim() === "") {
      handlers.onError(new Error("Recorded feed is missing a resolved MP4 URL"));
      return;
    }
    this.video.loop = true;
    this.video.src = url;
    this.tryPlay();
  }

  destroy(): void {
    this.destroyPlayer();
    this.handlers = null;
    this.video.removeEventListener("playing", this.handlePlaying);
    this.video.removeEventListener("stalled", this.handleStalled);
    this.video.removeEventListener("waiting", this.handleStalled);
    this.video.removeEventListener("error", this.handleMediaError);
    this.video.remove();
  }

  private tryPlay(): void {
    void this.video.play().catch((error: unknown) => {
      this.handlers?.onError(error);
    });
  }

  private destroyPlayer(): void {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    this.video.pause();
    this.video.loop = false;
    this.video.removeAttribute("src");
    this.video.load();
  }
}

export class HlsVideoSlotFactory implements VideoSlotFactory {
  constructor(private readonly stage: HTMLElement) {}

  create(): VideoSlot {
    const video = document.createElement("video");
    video.className = "video-slot";
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("muted", "");
    video.setAttribute("autoplay", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("aria-hidden", "true");
    this.stage.appendChild(video);
    return new HlsVideoSlot(video);
  }
}
