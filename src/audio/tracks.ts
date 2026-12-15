import type { Track } from "../contracts.js";

/**
 * Static Soundtrack manifest. Audio files are hosted privately in Cloudflare
 * R2 under the Pixabay Content License and streamed by the Worker at
 * `/api/audio/<id>.mp3`; no raw audio files live in this public repository.
 */
export const SOUNDTRACK_TRACKS: readonly Track[] = [
  {
    durationSec: 549,
    id: "upbeat-corporate-294608",
    title: "Upbeat Corporate Presentation",
    url: "/api/audio/upbeat-corporate-294608.mp3",
  },
  {
    durationSec: 633,
    id: "corporate-background-563313",
    title: "Corporate Background",
    url: "/api/audio/corporate-background-563313.mp3",
  },
  {
    durationSec: 749,
    id: "corporate-business-569149",
    title: "Corporate Business",
    url: "/api/audio/corporate-business-569149.mp3",
  },
];
