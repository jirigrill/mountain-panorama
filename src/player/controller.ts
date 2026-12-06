import type {
  AudioSink,
  AudioTrack,
  FetchLike,
  PlayerState,
  WebcamEntry,
} from "../contracts.js";
import { WebcamCycler } from "../webcam/cycler.js";

export interface PlayerControllerDeps {
  feeds: readonly WebcamEntry[];
  tracks: readonly AudioTrack[];
  audioSink: AudioSink;
  fetchLike: FetchLike;
}

/**
 * Minimal v0 player controller.
 * Currently advances webcams directly via WebcamCycler and fetches frames via FetchLike.
 */
export class PlayerController {
  private readonly cycler: WebcamCycler;
  private readonly audioSink: AudioSink;
  private readonly fetchLike: FetchLike;
  private readonly tracks: readonly AudioTrack[];

  constructor(deps: PlayerControllerDeps) {
    this.cycler = new WebcamCycler(deps.feeds);
    this.audioSink = deps.audioSink;
    this.fetchLike = deps.fetchLike;
    this.tracks = deps.tracks;
  }

  start(): PlayerState {
    const firstTrack = this.tracks[0] ?? null;
    if (firstTrack && !this.audioSink.isPlaying()) {
      this.audioSink.play(firstTrack);
    }
    return this.getState();
  }

  nextWebcam(): Promise<PlayerState> {
    this.cycler.next();
    return Promise.resolve(this.getState());
  }

  async fetchActiveFrame(): Promise<Uint8Array | null> {
    const active = this.cycler.current();
    if (!active) {
      return null;
    }
    const response = await this.fetchLike(active.imageUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch webcam frame: HTTP ${String(response.status)}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  getState(): PlayerState {
    const active = this.cycler.current();
    return {
      activeWebcam: active,
      overlay: active
        ? {
            name: active.name,
            region: active.region,
            elevationMeters: active.elevationMeters,
            tempC: null,
          }
        : null,
      fallbackMessage: active ? null : "No webcams configured",
      currentTrack: this.audioSink.currentTrack(),
      audioPlaying: this.audioSink.isPlaying(),
    };
  }
}
