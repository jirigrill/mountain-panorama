// Public domain types and injected seams for Mountain Panorama.
// All domain logic operates over these interfaces so tests run 100% offline and deterministically.

/** Injected HTTP seam. Defaults to the global `fetch` in composition code. */
export type FetchFn = typeof fetch;

/** Deterministic float source in [0, 1). Defaults to `Math.random` in composition code. */
export type Rng = () => number;

/** Czech mountain ranges covered by the v1 Catalog, in tour order. */
export type Region = "Krkonoše" | "Krušné hory" | "Jeseníky" | "Beskydy";

/**
 * Feed-type attribute on a VideoFeed. Retained explicitly so future non-live
 * feed types can be added without redesigning the model; v1 is live-only.
 */
export type FeedType = "live";

/** A continuous live video stream attached 1:1 to a Spot. */
export interface VideoFeed {
  readonly type: FeedType;
  readonly url: string;
}

/** A geographic place of interest with location metadata and a single VideoFeed. */
export interface Spot {
  readonly id: string;
  readonly name: string;
  readonly region: Region;
  readonly elevationMeters: number;
  readonly operator?: string;
  readonly feed: VideoFeed;
  readonly weatherStationId: string;
  readonly snowStationId: string;
}

/** The curated, region-ordered collection of Spots the viewer cycles through. */
export interface Catalog {
  readonly spots: readonly Spot[];
}

/** Whether a Spot's VideoFeed is currently playable or not. */
export type StreamHealth = "live" | "unavailable";

/** Current weather and snow readings fetched on demand for a Spot. */
export interface Conditions {
  readonly temperatureC?: number;
  readonly snowDepthCm?: number;
  readonly windSpeedMs?: number;
  readonly weatherCondition?: string;
  readonly fetchedAtMs: number;
}

/**
 * Non-intrusive metadata displayed over the live video. Optional fields are
 * omitted completely when unavailable (never rendered as placeholders).
 */
export interface Overlay {
  readonly name: string;
  readonly region: Region;
  readonly feedType: FeedType;
  readonly elevationMeters?: number;
  readonly operator?: string;
  readonly conditions?: Conditions;
}

/** Plain snapshot emitted by the viewer controller for the thin DOM layer. */
export interface ViewerState {
  readonly spot: Spot | null;
  readonly overlay: Overlay | null;
  readonly streamHealth: StreamHealth;
  /**
   * Wall-clock start of the current dwell. Advances whenever a fresh dwell
   * begins, including when no next Spot is eligible and the dwell is re-armed,
   * so the Overlay can restart its remaining-time animation.
   */
  readonly dwellStartedAtMs: number;
  /**
   * True while every Spot is unavailable or offline and the viewer is showing
   * the calm total-outage screen instead of a live Spot.
   */
  readonly totalOutage: boolean;
}

/**
 * Injected browser-connectivity seam. Composition wires the `online` event;
 * tests drive it directly so outage recovery stays deterministic and offline.
 */
export interface NetworkStatus {
  onOnline(listener: () => void): () => void;
}

export interface VideoSlotCallbacks {
  /** The feed confirmed playback and is now visible. */
  onLive(): void;
  /** The feed failed fatally and cannot be shown. */
  onError(error: Error): void;
  /** Playback stalled or froze mid-dwell. */
  onStall(): void;
  /** Playback resumed after a stall. */
  onRecovered(): void;
}

/** One fullscreen HLS playback surface. */
export interface VideoSlot {
  load(feed: VideoFeed, callbacks: VideoSlotCallbacks): void;
  /**
   * Reveals a loaded slot with the crossfade transition. Standby slots stay
   * hidden until the viewer commits the switch; optional so simple doubles
   * that have no DOM do not need to implement it.
   */
  activate?(): void;
  destroy(): void;
}

/** Creates VideoSlots; composition code supplies the hls.js adapter. */
export interface VideoSlotFactory {
  create(): VideoSlot;
}

/** A single self-hosted audio piece in the Soundtrack. */
export interface Track {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export type PlaybackResult = "playing" | "blocked";

/** Observable Soundtrack state consumed by the thin autoplay-hint DOM layer. */
export interface SoundtrackState {
  readonly currentTrack: Track | null;
  readonly status: "idle" | "starting" | "playing" | "blocked" | "retrying" | "stopped";
  /** True only while browser autoplay is blocked and a gesture can unlock audio. */
  readonly autoplayBlocked: boolean;
}

/** Injected Soundtrack seam; the audio controller supplies the concrete player. */
export interface SoundtrackPlayer {
  preload(track: Track): Promise<void>;
  play(track: Track, crossfadeMs: number): Promise<PlaybackResult>;
  /**
   * Must call the underlying media element's `play()` synchronously so it runs
   * inside the caller's pointer/keyboard gesture.
   */
  unlock(): Promise<PlaybackResult>;
  onEnded(listener: () => void): void;
  onError(listener: (error: Error) => void): void;
  /** Reports the current Track's remaining duration for pre-end crossfades. */
  onTimeRemaining(listener: (remainingMs: number) => void): void;
  destroy(): void;
}
