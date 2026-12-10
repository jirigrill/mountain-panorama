import type { Track } from "../contracts.js";

/**
 * Curated starter Soundtrack bundled with the app as self-hosted static assets.
 * Every Track is CC BY 4.0; full attribution lives in CREDITS.md, never on screen.
 */
export const SOUNDTRACK_TRACKS: readonly Track[] = [
  {
    durationSec: 36,
    id: "hrebenova-pohoda",
    title: "Hřebenová pohoda",
    url: "/audio/hrebenova-pohoda.mp3",
  },
  {
    durationSec: 42,
    id: "lanovka-bossa",
    title: "Lanovka bossa",
    url: "/audio/lanovka-bossa.mp3",
  },
  {
    durationSec: 48,
    id: "snezna-kava",
    title: "Sněžná káva",
    url: "/audio/snezna-kava.mp3",
  },
];
