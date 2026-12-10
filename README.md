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
