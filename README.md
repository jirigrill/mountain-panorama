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
pnpm verify    # Offline typecheck + lint + Vitest (<5 s, zero network)
pnpm test:e2e  # Separate offline Chromium Playwright smoke suite
```

## Deployment

Mountain Panorama deploys as a single zero-secret Cloudflare Workers with Static Assets
project. The built Vite SPA — including the self-hosted `Soundtrack` files in
`public/audio/` — is served from static assets, while `/api/conditions` is handled by the
stateless Worker in `src/worker.ts`. Configuration lives in `wrangler.jsonc`; no environment
variables or secrets are required, and v1 targets the default `*.workers.dev` URL.

**Cloudflare Git integration:** connect the repository in the Cloudflare dashboard, select
the `main` branch, and use `pnpm exec vite build` as the build command and
`pnpm exec wrangler deploy` as the deploy command. Pushes to `main` then deploy automatically.

**Manual fallback:** authenticate once with `pnpm exec wrangler login`, then build the SPA
and deploy the Worker directly:

```bash
pnpm exec vite build && pnpm exec wrangler deploy
```

## Soundtrack and browser autoplay

The continuous `Soundtrack` is independent of `Spot` transitions. Its self-hosted CC BY 4.0
`Track` assets live in `public/audio/`, are listed in `src/audio/tracks.ts`, and carry full
attribution in [CREDITS.md](./CREDITS.md).

Browsers normally block unmuted audio until a user gesture. Mountain Panorama attempts
autoplay immediately; if the browser blocks it, a subtle Czech pill at top-center unlocks
the music on the first pointer or keyboard gesture. For fully zero-click playback, allow
autoplay for the site in the browser's per-site settings.
