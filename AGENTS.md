# Mountain Panorama — Agent Guide

Offline-first TypeScript Czech mountain panorama & ambient audio viewer (ČT Sport Panorama style).

## Verification
- Run `pnpm verify` before finishing any change; keep it fast (<5s) and 100% zero-network.

## Non-Inferable Invariants
- Inject dependency seams from `src/contracts.ts` into domain modules rather than calling ambient I/O or randomness directly.
- Browser/Playwright end-to-end tests live under `tests/e2e/` and run separately from offline `pnpm verify`.

## Key Pointers
- [GLOSSARY.md](./GLOSSARY.md) — canonical domain vocabulary (`Spot`, `Catalog`, `VideoFeed`, `StreamHealth`, `Conditions`, `Overlay`, `Soundtrack`, `Track`).
- [CODING_STANDARDS.md](./CODING_STANDARDS.md) — engineering standards and property-based testing rules.
- `src/contracts.ts` — shared domain types and dependency seams.
- `tests/e2e/` — Playwright end-to-end tests.

## Agent skills
- **Issue tracker:** GitHub Issues (`jirigrill/mountain-panorama`) via `gh` CLI — see `docs/agents/issue-tracker.md`.
- **Triage labels:** `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` — see `docs/agents/triage-labels.md`.
- **Domain docs:** `GLOSSARY.md` and `docs/adr/` — see `docs/agents/domain.md`.
