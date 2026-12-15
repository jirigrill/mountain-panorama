# Mountain Panorama

ČT Sport *Panorama*-style web application streaming live Czech mountain panoramas with
ambient background music, current ČHMÚ mountain `Conditions`, and a Czech broadcast `Overlay`.

## Local development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
pnpm exec vite          # Vite dev server
pnpm exec vite build    # Production SPA build into dist/
pnpm exec vite preview  # Preview the production build
pnpm exec vite build && pnpm exec wrangler dev  # Full Worker + remote R2 locally
```

The v1 Catalog lives in `src/catalog.ts` and contains 14 verified `ACAO: *` Czech mountain
HLS `Spot`s across Krkonoše, Krušné hory, Jeseníky, and Beskydy.

## Verification

```bash
pnpm verify  # Offline typecheck + lint + Vitest (<5 s, zero network)
```

## Deployment

Mountain Panorama deploys as a single zero-secret Cloudflare Workers with Static Assets
project. The built Vite SPA in `dist/` is served from static assets, while
`/api/conditions` and `/api/audio/<id>.mp3` are handled by the stateless Worker in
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
