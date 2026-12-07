# Mountain Panorama

ČT Sport *Panorama*-style web application streaming Czech mountain live views with royalty-free ambient music.

## Development

```sh
pnpm install
pnpm dev       # Vite dev server
pnpm verify    # typecheck + lint + zero-network unit tests
pnpm build     # production build in dist/
pnpm preview   # serve the production build
```

The SPA boots directly into the first `Spot` from the static 14-Spot Czech mountain HLS `Catalog` and continuously cycles through all of them in region order with a 20-second dwell and ~900 ms crossfades. The full Variant A Czech lower-third `Overlay` shows each `Spot`'s region, Czech-formatted elevation, operator attribution, local Prague time, a `LIVE` badge, and available ČHMÚ `Conditions` — temperature, snow depth, wind, and a localized weather label — using tabular numerals. Missing readings and `null` / `0 cm` summer snow depth are omitted entirely rather than rendered as placeholders.

`Conditions` are fetched on demand from `/api/conditions` for the incoming `Spot` when its `VideoFeed` enters the hidden standby slot, with a strictly bounded per-`Spot` in-memory cache. A conditions timeout, HTTP error, or network failure degrades to an overlay without metrics and never delays or interrupts the live video transition.

Failed or timed-out feeds are skipped invisibly, unavailable `Spot`s cool down exponentially (5 → 15 → 30 minutes), and a calm Czech total-outage screen retries with capped backoff (15 → 30 → 60 seconds) and immediately on the browser `online` event until playback resumes.

## Conditions API

The stateless Cloudflare Worker entry point (`src/worker.ts`) exposes a ČHMÚ Open Data proxy backed by the pure `handleApiRequest` function:

```http
GET /api/conditions?spot=lysa-hora-rokytnice
```

The `spot` id is resolved against the shared static `Catalog`. A successful response is normalized `Conditions` JSON with any available `temperatureC`, `snowDepthCm`, `windSpeedMs`, `weatherCondition` (Czech label), and always `fetchedAtMs`. Missing metrics are omitted rather than sent as `null`. Unknown ids return `404`, missing ids `400`, unsupported methods `405`, and a complete ČHMÚ outage returns a clean `502` without throwing. Successful responses are cached for one minute in the browser and ten minutes at the edge (`s-maxage=600`) to match ČHMÚ's 10-minute observation cadence.
