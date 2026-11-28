// Public domain types and injected seams for Mountain Panorama.
// All domain logic operates over these interfaces so tests run 100% offline and deterministically.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Clock {
  /** Current timestamp in epoch milliseconds. */
  now(): number;
}

export interface Rng {
  /** Deterministic float in [0, 1). */
  next(): number;
}

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA byte buffer, length === width * height * 4. */
  data: Uint8Array;
}

export interface ImageDecoder {
  decode(bytes: Uint8Array): DecodedImage;
}

export interface WebcamEntry {
  id: string;
  name: string;
  region: string;
  elevationMeters: number;
  imageUrl: string;
  sourceUrl: string;
  lat: number;
  lon: number;
}

export interface WeatherReading {
  tempC: number;
  fetchedAtMs: number;
}

export interface WebcamCatalogStore {
  load(): Promise<WebcamEntry[]>;
  save(entries: WebcamEntry[]): Promise<void>;
}

export interface WebcamSource {
  listFeeds(): Promise<WebcamEntry[]>;
  fetchFrame(feed: WebcamEntry): Promise<Uint8Array>;
}

export type FrameStatus = "bright" | "dark" | "corrupt";

export interface FrameClassification {
  status: FrameStatus;
  meanLuminance: number | null;
}

export type LivenessReason =
  | "ok"
  | "http_error"
  | "invalid_content_type"
  | "timeout"
  | "too_many_redirects"
  | "network_error";

export interface LivenessResult {
  alive: boolean;
  reason: LivenessReason;
  statusCode: number | null;
}

export interface AudioTrack {
  id: string;
  title: string;
  durationSec: number;
}

export interface AudioSink {
  play(track: AudioTrack): void;
  pause(): void;
  currentTrack(): AudioTrack | null;
  isPlaying(): boolean;
}

export interface PlayerOverlay {
  name: string;
  region: string;
  elevationMeters: number;
  tempC: number | null;
}

export interface PlayerState {
  activeWebcam: WebcamEntry | null;
  overlay: PlayerOverlay | null;
  fallbackMessage: string | null;
  currentTrack: AudioTrack | null;
  audioPlaying: boolean;
}
