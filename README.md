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

The SPA boots directly into the first `Spot` from the static 14-Spot Czech mountain HLS `Catalog` and continuously cycles through all of them in region order with a 20-second dwell and ~900 ms crossfades, rendering a minimal Czech lower-third `Overlay` over muted, chromeless fullscreen playback. No configuration or interaction is required.

Failed or timed-out feeds are skipped invisibly, unavailable `Spot`s cool down exponentially (5 → 15 → 30 minutes), and a calm Czech total-outage screen retries with capped backoff (15 → 30 → 60 seconds) and immediately on the browser `online` event until playback resumes.
