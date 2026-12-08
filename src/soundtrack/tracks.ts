import type { Track } from "../contracts.js";

/**
 * Curated starter Soundtrack of self-hosted lounge/elevator Tracks.
 *
 * All Tracks are CC BY 4.0 by Kevin MacLeod (incompetech.com). The required
 * attribution lives in CREDITS.md, never on screen.
 */
export const SOUNDTRACK_TRACKS: readonly Track[] = [
  {
    id: "cool-vibes",
    title: "Cool Vibes",
    url: "/audio/cool-vibes.mp3",
  },
  {
    id: "local-forecast",
    title: "Local Forecast",
    url: "/audio/local-forecast.mp3",
  },
  {
    id: "airport-lounge",
    title: "Airport Lounge",
    url: "/audio/airport-lounge.mp3",
  },
  {
    id: "bossa-antigua",
    title: "Bossa Antigua",
    url: "/audio/bossa-antigua.mp3",
  },
];
