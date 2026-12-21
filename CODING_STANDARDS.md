# Coding Standards

Judgement-call engineering standards for `mountain-panorama` (mechanical rules such as strict types, `as any`, `@ts-ignore`, `eslint-disable`, silent `catch`, and forbidden `fetch`/`Math.random` in domain modules are enforced automatically by `eslint.config.js`).

## Architecture & Domain Boundaries
- **Canonical vocabulary:** Match [GLOSSARY.md](./GLOSSARY.md) (`Spot`, `Catalog`, `VideoFeed`, `StreamHealth`, `Conditions`, `Overlay`, `Soundtrack`, `Track`).
- **Explicit seams:** Keep domain controllers, state machines, and parsers pure and testable by injecting seams from `src/contracts.ts`. Avoid hidden global state or ambient I/O.
- **Lifecycle & identity hygiene:** Clean up timers, abort controllers, listeners, and media handles on transitions and teardown. Avoid rebuilding unchanged snapshot sub-objects (such as `Overlay` or `Conditions`) on unrelated ticks when downstream consumers rely on reference stability.
- **Right-sized changes:** Prefer simple, explicit state transitions over speculative abstractions. Keep fix rounds minimal and scoped to the reported defect.

## External I/O & Resilience
- **Assume upstream can fail:** External feeds and APIs (HLS streams, ČHMÚ weather/snow endpoints) may return 404/5xx, partial/malformed JSON, stale timestamps, or fail around UTC/local midnight date rollovers.
- **Graceful degradation:** Map upstream failures to explicit typed fallbacks (e.g. `unavailable` health, omitted unavailable metrics in `Overlay`) without crashing playback or stalling transitions.
- **Authentic fixtures & assets:** Test external parsers against real recorded upstream payloads (e.g. ČHMÚ `DataCollection` JSON) and ship genuine audible media assets—never fabricate simplified API schemas or synthetic/near-silent placeholders.

## Property-Based Testing (`fast-check`)
- **Where required:** Write `fast-check` property tests for:
  - State machines and cycling logic (`Soundtrack` playback/shuffle/wrap-around, `Viewer` spot cycling and `StreamHealth` transitions).
  - External data parsers and date/time calculations (ČHMÚ payload parsers, UTC/local date rollover logic, metric normalization).
- **Determinism & speed (mandatory):** Always pass a fixed `seed` and bounded `numRuns` (e.g. `{ seed: 42, numRuns: 100 }`) to `fc.assert(...)`. Never use network calls or wall-clock sleeps; `pnpm verify` must stay 100% deterministic, zero-network, and `<5s`.
- **Test invariants, not implementation:** Assert structural properties—no uncaught throws on malformed inputs, bounded indices, valid state-machine invariants, monotonicity/idempotency, and graceful recovery from arbitrary failure sequences.
- **Use structure-aware generators for parsers:** Never rely solely on blind `fc.jsonValue()` for nested API/data parsers; pair arbitrary malformed payloads with structure-aware arbitraries (e.g., matching the expected envelope with fuzzed rows, boundary codes, non-finite numbers, and UTC/midnight timestamps) so property runs actually exercise inner parsing branches.
- **Use interleaved state-machine generators for controllers:** For stateful controllers (`Viewer`, `Soundtrack`), fuzz interleaved sequences of events, failures, timeouts, and recoveries—including cold-boot and post-outage recovery paths—rather than only varying linear loop counts.
