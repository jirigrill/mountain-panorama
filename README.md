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

## Debug logging and observability

Frontend browser console logs are silent by default in production builds. They are enabled
automatically while running the Vite dev server (`import.meta.env.DEV`), or in production
without redeploying via either:

- `?debug=1` on the page URL, or
- `localStorage.setItem("panorama:debug", "1")` followed by a reload
  (`localStorage.removeItem("panorama:debug")` turns them off again).

In debug mode the console emits timestamped events for `VideoFeed`, `Conditions`, and
`Soundtrack` activity. `conditions.response` includes `cacheControl`, `cfCacheStatus` from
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
