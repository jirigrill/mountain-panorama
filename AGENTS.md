# Mountain Panorama — Agent Guide

Offline-first TypeScript mountain HLS panorama & ambient audio viewer (ČT Sport Panorama style).

## Verification
- Run `pnpm verify` (`pnpm typecheck && pnpm lint && pnpm test`) before finishing any change.
- Keep verification fast (<5s) and 100% zero-network.
- Run the SPA locally with `pnpm dev` (Vite dev server) or `pnpm preview` (built output).

## Non-Inferable Invariants
- Inject `FetchFn`, `Rng`, `VideoSlotFactory`, and `SoundtrackPlayer` seams from `src/contracts.ts`—never call global `fetch` or `Math.random` in domain modules.
- Use standard `Date.now()` and `setTimeout`/`clearTimeout` in domain code; test time-dependent behavior with Vitest fake timers.
- Never branch on `process.env.VITEST` or `NODE_ENV === "test"` inside `src/`.
- Never swallow errors in silent `catch` blocks or weaken types with `as any`, `@ts-ignore`, or `eslint-disable`.
- Direct HLS in a muted `<video>` via `hls.js` is the only v1 video path—no static JPEG snapshots, iframes, YouTube, or MP4 feeds.
- Do not modify `package.json` scripts, `tsconfig.json`, `eslint.config.js`, or `vitest.config.ts` unless the ticket explicitly authorizes the change.

## Key Pointers
- [GLOSSARY.md](./GLOSSARY.md) — domain vocabulary (`Spot`, `Catalog`, `VideoFeed`, `StreamHealth`, `Conditions`, `Overlay`, `Soundtrack`, `Track`).
- `src/contracts.ts` — shared domain types and dependency seams.
- `src/catalog.ts` — static typed Catalog of the 14 verified Czech mountain HLS `Spot`s.
- `src/viewer/viewer.ts` — viewer controller emitting plain `ViewerState` snapshots.
- `tests/catalog.test.ts` and `tests/viewer.test.ts` — deterministic, zero-network unit tests.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`jirigrill/mountain-panorama`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
