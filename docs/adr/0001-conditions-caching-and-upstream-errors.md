# Workers Cache and upstream error semantics for Conditions

We keep `/api/conditions` as a stateless Cloudflare Worker fronted by **Workers Cache** (`"cache": { "enabled": true }` in `wrangler.jsonc`) rather than adding the programmatic Cache API (`caches.default`), upstream `fetch(..., { cf })` caching, or persistent per-metric storage (KV/Durable Objects). Workers Cache provides tiered caching, per-PoP request collapsing, zero Worker CPU on `HIT`, and native `stale-while-revalidate` / `stale-if-error` across `workers.dev`, Preview URLs, and custom domains with zero Worker cache boilerplate — accepting the trade-off that static asset requests also count toward the Workers request quota (negligible at our traffic level) and that edge caching must be verified on Preview URLs rather than local `wrangler dev`.

To work cleanly with Cloudflare's `stale-if-error` semantics and keep the Worker stateless, `/api/conditions` distinguishes three outcomes:
- **At least one fresh metric** (`10m` ≤ 60 min, `1h` ≤ 2 h): `200 OK` with `Cache-Control: public, max-age=600, stale-while-revalidate=60, stale-if-error=1800`. Missing individual metrics are simply omitted for the `Overlay` to hide, without merging stale per-metric values across requests.
- **Zero metrics and at least one ČHMÚ upstream error** (timeout, network error, non-404 HTTP error): `503 Service Unavailable` with `Cache-Control: no-store`, so Cloudflare serves a cached `STALE` response within the 30-minute `stale-if-error` window instead of replacing valid weather with an empty payload.
- **Zero metrics with no upstream error** (ČHMÚ responded `200`/`404`, readings older than freshness window): `200 OK` with `{ fetchedAtMs }` and `Cache-Control: no-store`.

## Consequences

- Local `wrangler dev` does not emulate Workers Cache; `Cf-Cache-Status` (`MISS` → `HIT` → `UPDATING` / `STALE` / `BYPASS`) is verified on Cloudflare Preview URLs.
- Frontend `ViewerController` uses a 60-second per-Spot retry cooldown for `no-store`/empty or error responses (instead of caching empty `{}` for 10 minutes), preventing degraded 1–2 Spot tours from hammering the Worker while still retrying on the next pass of a normal 14-Spot tour (~4.5 min).
