# Host Soundtrack MP3 Tracks in Cloudflare R2 behind a Worker proxy

We host `Soundtrack` MP3 files in a private **Cloudflare R2** bucket and stream them same-origin through our existing Cloudflare Worker (`GET`/`HEAD /api/audio/<id>.mp3`) instead of committing audio files to the public GitHub repository (`public/audio/`), hotlinking third-party servers, or switching to live internet radio streams. The repository retains only the static `Track` metadata manifest (`id`, `title`, `url`, `durationSec`), mirroring how `Catalog` defines `Spot`s, while Cloudflare R2's free tier (10 GB storage, 10M Class B reads/month, $0 egress) keeps hosting at zero cost.

This boundary is driven by licensing compliance as much as architecture: `jirigrill/mountain-panorama` is a public GitHub repository, and **Pixabay Content License** permits using Pixabay music as integrated background audio in a web application without mandatory attribution, but explicitly prohibits redistributing raw audio files on a standalone basis (such as committing them into a public repository).

## Considered Options

- **Keep MP3s in `public/audio/` on GitHub:** Works only for freely redistributable licenses (CC0 / CC BY 4.0) and bloats the repository as longer Tracks are added; violates Pixabay Content License standalone-redistribution rules on a public repo.
- **Hotlink third-party audio or embed live internet radio (e.g., SomaFM / Pixabay):** Pixabay does not provide stable direct streaming URLs, and public internet radio stations typically restrict third-party embedding/re-streaming or lack reliable CORS/uptime guarantees.
- **Public R2 custom domain (`audio.<domain>`):** Avoids Worker invocations for audio bytes, but requires managing a custom domain on Cloudflare DNS and CORS headers; `*.r2.dev` is rate-limited and discouraged for production.
- **Dynamic R2 manifest / bucket listing (`/api/soundtrack`):** Would allow adding Tracks without a deploy, but adds a startup network dependency, a new failure mode, and forces `SoundtrackController` to drop static `durationSec` crossfade scheduling.

## Consequences

- `public/audio/*.mp3` is removed from Git; the public repository contains no raw third-party audio files.
- The Worker audio handler must support HTTP `Range` requests (`206 Partial Content`, `Accept-Ranges: bytes`) for reliable browser/Safari streaming, restrict keys to the allowlist of IDs in `SOUNDTRACK_TRACKS`, set `Content-Disposition: inline`, and emit `Cache-Control` headers so repeat playback loops hit browser/edge cache.
- Local `wrangler dev` uses a remote R2 binding (`"remote": true`) pointing at the shared R2 bucket so local development plays the exact same Tracks as production with a single source of truth; offline `pnpm verify` tests the Worker handler via an injected R2 seam, and Playwright E2E tests intercept `/api/audio/*.mp3` offline.
- Because Pixabay Content License requires no attribution, `CREDITS.md` no longer lists per-Track CC BY 4.0 credits, and the manifest test validates Track shape/URLs rather than per-Track `CREDITS.md` entries.
