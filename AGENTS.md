# Mountain Panorama — Agent Guide

Offline-first TypeScript Czech mountain panorama & ambient audio viewer (ČT Sport Panorama style).

## Verification
- Run `pnpm verify` before finishing any change; keep it fast (<5s) and 100% zero-network.

## Non-Inferable Invariants
- Inject dependency seams from `src/contracts.ts` into domain modules rather than calling ambient I/O or randomness directly.
- Use standard `Date.now()` and `setTimeout`/`clearTimeout` in domain code, and test time with Vitest fake timers. There is no custom `Clock` seam.
- Video is live HLS or periodic recorded Holidayinfo MP4 clips via the injected `VideoSlot`/`VideoSlotFactory` seam, with recorded clip URLs resolved through the Worker `/api/feed/:spotId` metadata endpoint; there is no static JPEG snapshot support or `ImageDecoder` seam.
- Browser/Playwright end-to-end tests live under `tests/e2e/` and run separately from offline `pnpm verify`.
- Opt-in live deployment smoke tests (`LIVE_URL=... pnpm test:live`) live under `tests/live/` with `playwright.live.config.ts` and never run during `pnpm verify` or `pnpm test:e2e`.

## Key Pointers
- [GLOSSARY.md](./GLOSSARY.md) — canonical domain vocabulary (`Spot`, `Catalog`, `VideoFeed`, `StreamHealth`, `Conditions`, `Overlay`, `Soundtrack`, `Track`).
- [CODING_STANDARDS.md](./CODING_STANDARDS.md) — engineering standards and property-based testing rules.
- `src/contracts.ts` — shared domain types and dependency seams.
- `src/catalog.ts` — static typed Catalog of 36 verified Czech mountain Spots (14 live HLS + 22 recorded Holidayinfo clips) across the Western/Central regions, within the 12-region West-to-East taxonomy.
- `tests/e2e/` — Playwright end-to-end tests.
- `pnpm dev` / `.logs/dev.jsonl` — unified Vite + Worker dev server and JSONL logs (see [README.md](./README.md#debug-logging-and-observability)).

## Agent skills
- **Issue tracker:** GitHub Issues (`jirigrill/mountain-panorama`) via `gh` CLI — see `docs/agents/issue-tracker.md`.
- **Triage labels:** `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` — see `docs/agents/triage-labels.md`.
- **Domain docs:** `GLOSSARY.md` and `docs/adr/` — see `docs/agents/domain.md`.
