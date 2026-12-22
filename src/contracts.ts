// Public domain types and injected seams for Mountain Panorama.
// All domain logic operates over these interfaces so tests run 100% offline and deterministically.

export type FetchFn = typeof fetch;

export type Rng = () => number;

export interface Logger {
  info(event: string, details?: Readonly<Record<string, unknown>>): void;
  warn(event: string, details?: Readonly<Record<string, unknown>>): void;
}

export interface AudioByteRange {
  offset: number;
  length: number;
}

export interface AudioObjectMeta {
  size: number;
  etag?: string;
  httpEtag?: string;
}

export interface AudioObject extends AudioObjectMeta {
  body: ReadableStream<Uint8Array>;
}

/** Minimal injected seam for reading allowlisted Soundtrack audio objects by key. */
export interface AudioBucket {
  head(key: string): Promise<AudioObjectMeta | null>;
  get(key: string, range?: AudioByteRange): Promise<AudioObject | null>;
}

/** Czech mountain and hill regions in West-to-East broadcast tour order. */
export type Region =
  | "Ašsko"
  | "Krušné hory"
  | "Šumava"
  | "Česká Sibiř"
  | "Ještědský hřbet"
  | "Jizerské hory"
  | "Krkonoše"
  | "Orlické hory"
  | "Králický Sněžník"
  | "Jeseníky"
  | "Beskydy"
  | "Javorníky";

export type FeedType = "live" | "recorded";

/** Playable means either live streaming or a fresh recorded clip; never a static snapshot. */
export type StreamHealth = "live" | "unavailable";

export interface LiveVideoFeed {
  feedType: "live";
  url: string;
}

/** Holidayinfo panoramic sweep camera metadata; `url` is filled with the resolved direct MP4 URL. */
export interface RecordedVideoFeed {
  feedType: "recorded";
  provider: "holidayinfo";
  cameraId: string;
  cameraAlias: string;
  url?: string;
}

export type VideoFeed = LiveVideoFeed | RecordedVideoFeed;

export interface Coordinates {
  lat: number;
  lon: number;
}

export type ObservationSource =
  | { provider: "chmi-10m"; stationId: string }
  | { provider: "dwd-poi"; stationId: string };

export interface SpotObservationSources {
  temperature: readonly ObservationSource[];
  wind: readonly ObservationSource[];
  snowDepth: readonly ObservationSource[];
}

export interface Spot {
  id: string;
  name: string;
  region: Region;
  coordinates: Coordinates;
  elevationMeters: number;
  operator?: string;
  feed: VideoFeed;
  sources: SpotObservationSources;
}

/** Curated, region-ordered collection of Spots cycled by the viewer. */
export type Catalog = readonly Spot[];

export interface Conditions {
  temperatureC?: number;
  snowDepthCm?: number;
  windSpeedMs?: number;
  wind?: string;
  fetchedAtMs: number;
}

export interface Overlay {
  name: string;
  region: Region;
  feedType: FeedType;
  elevationMeters?: number;
  operator?: string;
  temperatureC?: number;
  snowDepthCm?: number;
  wind?: string;
  localTime?: string;
}

export interface ViewerState {
  spot: Spot | null;
  overlay: Overlay | null;
  streamHealth: StreamHealth;
  conditions: Conditions | null;
  /** Fraction of the current 20 s dwell that has elapsed, from 0 to 1. */
  dwellProgress: number;
  /** True while every Spot is unavailable or the network is offline. */
  totalOutage: boolean;
}

export interface VideoSlotHandlers {
  onLive(): void;
  onError(error: unknown): void;
  onStall(): void;
  onRecovered(): void;
}

export interface VideoSlot {
  load(feed: VideoFeed, handlers: VideoSlotHandlers): void;
  /** Reveal the slot, starting the ~900 ms crossfade into it. */
  activate?(): void;
  /** Fade the slot out while the incoming slot crossfades over it. */
  deactivate?(): void;
  destroy(): void;
}

export interface VideoSlotFactory {
  create(): VideoSlot;
}

export interface Track {
  id: string;
  title: string;
  url: string;
  durationSec: number;
}

export type SoundtrackPlayback = "playing" | "blocked";

export type SoundtrackStatus = SoundtrackPlayback | "idle";

export interface SoundtrackState {
  currentTrack: Track | null;
  playback: SoundtrackStatus;
  /** Whether the subtle Czech autoplay-unlock hint pill must be visible. */
  hintVisible: boolean;
}

export interface SoundtrackPlayer {
  preload(track: Track): Promise<void>;
  play(track: Track, crossfadeMs: number): Promise<SoundtrackPlayback>;
  unlock(): Promise<SoundtrackPlayback>;
  onEnded(handler: () => void): void;
  onError(handler: (error: unknown) => void): void;
  destroy(): void;
}

export interface FullscreenState {
  supported: boolean;
  active: boolean;
  /** True while the fullscreen toggle button should be visible. */
  controlVisible: boolean;
  /** True while the mouse cursor should be hidden (fullscreen and idle). */
  cursorHidden: boolean;
}

/** Minimal injected seam over the browser Fullscreen API. */
export interface FullscreenHost {
  readonly isSupported: boolean;
  isFullscreen(): boolean;
  enter(): Promise<void>;
  exit(): Promise<void>;
  onChange(handler: () => void): () => void;
}
