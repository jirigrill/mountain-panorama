# Mountain Panorama

ČT Sport *Panorama*-style web application streaming Czech mountain live views with royalty-free ambient music. It is a Vanilla TypeScript + Vite SPA backed by a stateless Cloudflare Worker, deployed as a single zero-secret Workers with Static Assets project.

## Local development

```sh
pnpm install
pnpm exec playwright install chromium  # once, for pnpm test:e2e
pnpm dev                     # Vite dev server
pnpm build                   # production build in dist/
pnpm preview                 # serve the production build
pnpm build && pnpm exec wrangler dev   # full Worker + static assets locally
pnpm verify                  # typecheck + lint + zero-network unit tests
pnpm test:e2e                # offline Chromium Playwright smoke suite
```

`pnpm test:e2e` builds the production bundle, serves it with `vite preview`, and runs a Chromium-only Playwright smoke suite. All HLS playlists/segments, `/api/conditions` responses, and Soundtrack audio are intercepted with local fixtures, so the suite makes zero live internet calls and stays independent of `pnpm verify`.

The SPA boots directly into the first `Spot` from the static 14-Spot Czech mountain HLS `Catalog` and continuously cycles through all of them in region order with a 20-second dwell and ~900 ms crossfades. The full Variant A Czech lower-third `Overlay` shows each `Spot`'s region, Czech-formatted elevation, operator attribution, local Prague time, a `LIVE` badge, and available ČHMÚ `Conditions` — temperature, snow depth, wind, and a localized weather label — using tabular numerals. Missing readings and `null` / `0 cm` summer snow depth are omitted entirely rather than rendered as placeholders.

`Conditions` are fetched on demand from `/api/conditions` for the incoming `Spot` when its `VideoFeed` enters the hidden standby slot, with a strictly bounded per-`Spot` in-memory cache. A conditions timeout, HTTP error, or network failure degrades to an overlay without metrics and never delays or interrupts the live video transition.

Failed or timed-out feeds are skipped invisibly, unavailable `Spot`s cool down exponentially (5 → 15 → 30 minutes), and a calm Czech total-outage screen retries with capped backoff (15 → 30 → 60 seconds) and immediately on the browser `online` event until playback resumes.

## Verification

```sh
pnpm verify     # typecheck + lint + zero-network Vitest, under 5 seconds
pnpm test:e2e   # offline Chromium Playwright smoke suite
```

`pnpm verify` is pure Node, deterministic, and makes no network calls. The browser smoke suite runs separately against the built app with all requests intercepted.

## Deployment

`wrangler.jsonc` configures one Cloudflare Workers with Static Assets project: `src/worker.ts` handles `/api/conditions`, while the Vite build in `dist/` (including the self-hosted `Soundtrack` audio in `public/audio/`) is served as static assets with SPA fallback. No runtime environment variables or secrets are required (Wrangler authentication is only needed to deploy), and v1 targets the default `*.workers.dev` URL.

Manual deploy:

```sh
pnpm exec wrangler login   # once
pnpm deploy                # builds the Vite app, then runs wrangler deploy
```

Cloudflare Git integration: connect the repository, set the production branch to `main`, use `pnpm build` as the build command and `npx wrangler deploy` as the deploy command. Alternatively set the deploy command to `pnpm deploy`, which rebuilds the SPA before deploying. Every push to `main` then publishes the SPA, audio, and API together; `pnpm deploy` remains the manual fallback.

## Conditions API

The stateless Worker exposes a ČHMÚ Open Data proxy backed by the pure `handleApiRequest` function:

```http
GET /api/conditions?spot=lysa-hora-rokytnice
```

The `spot` id is resolved against the shared static `Catalog`. A successful response is normalized `Conditions` JSON with any available `temperatureC`, `snowDepthCm`, `windSpeedMs`, `weatherCondition` (Czech label), and always `fetchedAtMs`. Missing metrics are omitted rather than sent as `null`. Unknown ids return `404`, missing ids `400`, unsupported methods `405`, and a complete ČHMÚ outage returns a clean `502` without throwing. Successful responses are cached for one minute in the browser and ten minutes at the edge (`s-maxage=600`) to match ČHMÚ's 10-minute observation cadence.

## Soundtrack and autoplay

A continuous ambient `Soundtrack` plays independently of `Spot` switches and video-feed outages. It cycles endlessly through the self-hosted CC BY 4.0 Tracks in `public/audio/` using a non-repeating shuffle bag: every Track plays once before reshuffling, and the first Track of a new cycle never repeats the last Track of the previous cycle. The next Track is preloaded and verified before the current one ends, consecutive Tracks overlap in a ~2.5 s crossfade, and failed Tracks are skipped automatically. If preloading fails for every Track, playback retries with capped backoff (15 → 30 → 60 seconds) and immediately on the browser `online` event. Full attribution lives in [CREDITS.md](./CREDITS.md), never on screen.

Playback starts automatically on page load. When the browser blocks audible autoplay, a subtle frosted Czech pill appears at top-center (`Kliknutím povolíte hudbu na pozadí`); the first pointer or keyboard gesture unlocks audio and hides it. Browsers that allow autoplay for the site never show the pill. For zero-click passive monitor/TV viewing, add the site to your browser's autoplay allowlist (for example, Chrome *Settings → Privacy and security → Site settings → Sound → Allow*, or Firefox *Settings → Privacy & Security → Autoplay → Allow Audio and Video*). No browser launch flags or OS-level device management are required.
