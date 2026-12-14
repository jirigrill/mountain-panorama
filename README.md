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
```

The v1 Catalog lives in `src/catalog.ts` and contains 14 verified `ACAO: *` Czech mountain
HLS `Spot`s across Krkonoše, Krušné hory, Jeseníky, and Beskydy.

## Verification

```bash
pnpm verify  # Offline typecheck + lint + Vitest (<5 s, zero network)
```

## Deployment

Mountain Panorama deploys as a single zero-secret Cloudflare Workers with Static Assets
project. The built Vite SPA — including the self-hosted `Soundtrack` files in
`public/audio/` — is served from static assets, while `/api/conditions` is handled by the
stateless Worker in `src/worker.ts`. Configuration lives in `wrangler.jsonc`; no environment
variables or secrets are required, and v1 targets the default `*.workers.dev` URL.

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

## Soundtrack and browser autoplay

The continuous `Soundtrack` is independent of `Spot` transitions. Its self-hosted CC BY 4.0
`Track` assets live in `public/audio/`, are listed in `src/audio/tracks.ts`, and carry full
attribution in [CREDITS.md](./CREDITS.md).

Browsers normally block unmuted audio until a user gesture. Mountain Panorama attempts
autoplay immediately; if the browser blocks it, a subtle Czech pill at top-center unlocks
the music on the first pointer or keyboard gesture. For fully zero-click playback, allow
autoplay for the site in the browser's per-site settings.
