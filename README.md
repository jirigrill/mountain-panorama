# Mountain Panorama

ČT Sport *Panorama*-style web application streaming live Czech mountain panoramas with
ambient background music, current ČHMÚ mountain `Conditions`, and a Czech broadcast `Overlay`.

## Local development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
pnpm dev                # Unified Vite + Worker dev server (writes .logs/dev.jsonl)
pnpm exec vite          # Vite dev server only
pnpm exec vite build    # Production SPA build into dist/
pnpm exec vite preview  # Preview the production build
pnpm exec vite build && pnpm exec wrangler dev  # Full Worker + remote R2 locally
```

The Catalog lives in `src/catalog.ts` and contains 48 verified Czech mountain `Spot`s
across all 12 ČT Panorama regions in West-to-East order (`Ašsko`, `Krušné hory`, `Šumava`,
`Česká Sibiř`, `Ještědský hřbet`, `Jizerské hory`, `Krkonoše`, `Orlické hory`,
`Králický Sněžník`, `Jeseníky`, `Beskydy`, `Javorníky`). It combines 14 live `ACAO: *` HLS
`Spot`s with 34 recorded Holidayinfo panoramic clips, including `Sněžka – horní stanice`.
Recorded clip URLs are resolved on demand through the Worker `GET /api/feed/:spotId`
endpoint (2-hour freshness cutoff, short-TTL cached metadata, direct MP4 playback without
proxying video bytes).

## Verification

```bash
pnpm verify                                           # Offline typecheck + lint + Vitest (<5 s, zero network)
pnpm test:e2e                                         # Offline Playwright E2E against vite preview
LIVE_URL=https://<preview>.workers.dev pnpm test:live # Opt-in live Playwright checks (R2 audio, Conditions, edge cache, browser smoke)
```

In GitHub Actions, **Live Smoke Tests** (`.github/workflows/live.yml`) runs automatically on same-repo PRs once Cloudflare posts a `Deployed` Preview URL comment (and reports a `Live Smoke Tests` commit status), or manually via `workflow_dispatch` with any `live_url`.

## Debug logging and observability

Frontend browser console logs are silent by default in production builds. They are enabled
automatically while running the Vite dev server (`import.meta.env.DEV`), or in production
without redeploying via either:

- `?debug=1` on the page URL, or
- `localStorage.setItem("panorama:debug", "1")` followed by a reload
  (`localStorage.removeItem("panorama:debug")` turns them off again).

In debug mode the console emits timestamped events for `VideoFeed`, `Conditions`, and
`Soundtrack` activity. When running `pnpm dev`, frontend `Logger` events, uncaught browser
errors, and Worker logs/errors are also written to the gitignored unified JSONL file
`.logs/dev.jsonl` (`{"ts","source","level","event","details"}`, truncated on startup and
capped at 5 MB) so you or a coding agent can search them with `rg` or `jq`. `conditions.response` includes `cacheControl`, `cfCacheStatus` from
the `Cf-Cache-Status` response header, and `age` from `Age` when present. Use these to
distinguish frontend memory hits (`conditions.cache_hit`), Cloudflare edge results
(`HIT` / `UPDATING` / `STALE` / `MISS` / `BYPASS`), and live ČHMÚ fetches.

The Worker emits one concise structured JSON `api.response` line per handled request
(method, path, spot, status, duration, source, `Cache-Control`, and returned metrics) plus
`warn` logs for ČHMÚ upstream errors/non-OK statuses and 4xx/5xx API responses. Routine
`api.request` and successful `200 OK` `chmi.fetch` info logs are omitted.

`/api/conditions` responses use:

- **At least one fresh metric:** `200 OK` with
  `Cache-Control: public, max-age=600, stale-while-revalidate=60, stale-if-error=1800`.
- **Zero fresh metrics after a ČHMÚ upstream error:** `503 Service Unavailable` with
  `Cache-Control: no-store`, letting Cloudflare serve a cached `STALE` response within the
  30-minute `stale-if-error` window.
- **Zero fresh metrics with no upstream error:** `200 OK` with `{ fetchedAtMs }` and
  `Cache-Control: no-store`.

Workers Cache (`"cache": { "enabled": true }` in `wrangler.jsonc`) is not emulated by local
`wrangler dev`. Verify edge caching on a Cloudflare Preview URL
(`pnpm exec wrangler versions upload`) by requesting the same canonical path twice with
`GET` and printing response headers only:

```bash
curl -s -D - -o /dev/null "https://<preview-url>/api/conditions?spot=lysa-hora-rokytnice"
curl -s -D - -o /dev/null "https://<preview-url>/api/conditions?spot=lysa-hora-rokytnice"
```

`/api/conditions` is `GET`-only, so non-`GET` methods (including `HEAD` / `curl -I`)
return `405` with `Cache-Control: no-store` and bypass the edge cache; use `GET` for this
check. Expect `Cf-Cache-Status: MISS` on the first request and `HIT` on the second, with
`BYPASS` on `no-store` responses and `UPDATING`/`STALE` during revalidation or brief
upstream outages.

`GET /api/feed/:spotId` resolves recorded `Spot` metadata from Holidayinfo, enforces the
2-hour freshness cutoff, caches fresh metadata briefly, and returns the direct MP4 URL.
Unknown/live-only Spots, stale clips, malformed upstream payloads, and upstream failures
return clean non-playable/error responses with structured `api.response`/`holidayinfo.fetch`
logs.

## Deployment

Mountain Panorama deploys as a single zero-secret Cloudflare Workers with Static Assets
project. The built Vite SPA in `dist/` is served from static assets, while
`/api/conditions`, `/api/feed/:spotId`, and `/api/audio/<id>.mp3` are handled by the stateless Worker in
`src/worker.ts`. Configuration lives in `wrangler.jsonc`; no environment variables or
secrets are required, and v1 targets the default `*.workers.dev` URL.

**Cloudflare Git integration:** connect the repository in the Cloudflare dashboard, select
the `main` branch, and configure:

- **Build command:** `pnpm exec vite build`
- **Deploy command:** `pnpm exec wrangler deploy`
- **Non-production branch deploy command:** `pnpm exec wrangler versions upload`

Pushes to `main` deploy to production automatically, and pull requests receive Preview URLs
(`preview_urls: true` in `wrangler.jsonc`) without affecting production.

**Manual fallback:** authenticate once with `pnpm exec wrangler login`, then run the same
build-and-deploy script locally:

```bash
pnpm run deploy   # the deploy script
```

## Soundtrack hosting (Cloudflare R2)

`Soundtrack` MP3 files are not committed to Git. They live in the private Cloudflare R2
bucket `mountain-panorama-audio` and are streamed same-origin by the Worker at
`/api/audio/<id>.mp3` with byte-range support, `Content-Disposition: inline`, and
`Cache-Control: public, max-age=86400`. The free R2 tier covers storage and egress.

`wrangler.jsonc` binds the bucket as `AUDIO_BUCKET` with `"remote": true`, so local
`pnpm exec wrangler dev`, PR Preview URLs, and production all stream the exact same Tracks
from the shared bucket. No local audio copies or credentials are needed beyond your
Cloudflare login. To recreate the bucket from scratch, run
`pnpm exec wrangler r2 bucket create mountain-panorama-audio`.

### Adding or replacing a Track

1. Download and verify the audio under the Pixabay Content License (integrated background
   use only; never redistribute raw MP3 files in this repository).
2. Upload the MP3 to R2 with an explicit audio content type:

   ```bash
   pnpm exec wrangler r2 object put mountain-panorama-audio/<id>.mp3 \
     --file <path-to-mp3> --content-type audio/mpeg --remote
   ```

3. Add or update the matching entry in `src/audio/tracks.ts` (`id`, `title`,
   `url: "/api/audio/<id>.mp3"`, exact `durationSec`). Commit only this metadata; the
   Worker allowlist is derived from the static manifest.

## Soundtrack and browser autoplay

The continuous `Soundtrack` is independent of `Spot` transitions. Its `Track` metadata lives
in `src/audio/tracks.ts`, audio is streamed from Cloudflare R2 through the Worker, and
licensing is documented in [CREDITS.md](./CREDITS.md).

Browsers normally block unmuted audio until a user gesture. Mountain Panorama attempts
autoplay immediately; if the browser blocks it, a subtle Czech pill at top-center unlocks
the music on the first pointer or keyboard gesture. For fully zero-click playback, allow
autoplay for the site in the browser per-site settings.
