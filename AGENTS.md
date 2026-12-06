# Mountain Panorama — Agent Guide

Offline-first TypeScript mountain webcam & ambient audio viewer (ČT Sport Panorama style).

## Verification
- Run `pnpm verify` (`pnpm typecheck && pnpm lint && pnpm test`) before finishing any change.
- Keep verification fast (<5s) and 100% zero-network.

## Non-Inferable Invariants
- Inject `FetchLike`, `Clock`, `Rng`, and `ImageDecoder` seams from `src/contracts.ts`—never call global `fetch`, `Date.now`, or `Math.random` in domain modules.
- Never branch on `process.env.VITEST` or `NODE_ENV === "test"` inside `src/`.
- Never swallow errors in silent `catch` blocks or weaken types with `as any`, `@ts-ignore`, or `eslint-disable`.
- Do not modify `package.json` scripts, `tsconfig.json`, `eslint.config.js`, or `vitest.config.ts` during feature/bugfix tasks.

## Key Pointers
- [GLOSSARY.md](./GLOSSARY.md) — domain vocabulary (`Webcam`, `Frame`, `Bright/Dark Frame`, `Overlay`).
- `src/contracts.ts` — shared dependency seams and types.
- `tests/smoke.test.ts` — deterministic fixture-backed unit tests.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`jirigrill/mountain-panorama`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
