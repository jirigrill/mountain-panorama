# Mountain Panorama

ČT Sport *Panorama*-style web application streaming live Czech mountain panoramas with ambient background music.

## Development

```bash
pnpm install
pnpm exec vite       # Vite dev server with zero-config first-Spot autoplay
pnpm exec vite build # Production SPA build
pnpm exec vite preview # Preview the production build
pnpm verify    # Offline typecheck + lint + test (<5s, zero network)
```

The v1 Catalog lives in `src/catalog.ts` and contains 14 verified `ACAO: *` Czech mountain HLS `Spot`s across Krkonoše, Krušné hory, Jeseníky, and Beskydy.

## Soundtrack

The continuous `Soundtrack` is independent of `Spot` transitions. Its self-hosted CC BY 4.0
`Track` assets live in `public/audio/`, are listed in `src/audio/tracks.ts`, and carry full
attribution in [CREDITS.md](./CREDITS.md).

Browsers normally block unmuted audio until a user gesture. Mountain Panorama attempts autoplay
immediately; if the browser blocks it, a subtle Czech pill at top-center invites the first
pointer or keyboard gesture to unlock the music. Installing the page as a PWA, allowing
autoplay for the site, or launching Chromium with
`--autoplay-policy=no-user-gesture-required` enables fully zero-click playback.
