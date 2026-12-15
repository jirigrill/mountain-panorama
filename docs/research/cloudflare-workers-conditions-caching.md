# Cloudflare Workers Caching Research for `/api/conditions`

**Date:** 2026-12-15  
**Scope:** Caching behavior for `src/worker.ts` + `src/api/conditions.ts` under `wrangler.jsonc` (Wrangler `4.172.1`, Miniflare `5.20261207.1`) in context of [issue #32](https://github.com/jirigrill/mountain-panorama/issues/32).

## Executive Summary

1. **`"cache": { "enabled": true }` in `wrangler.jsonc` is a real, active Cloudflare feature — *Workers Cache* — and it already edge-caches `/api/conditions` in production and Preview URLs.** Because it is enabled, returning `Cache-Control: public, max-age=600, stale-while-revalidate=60` from `src/api/conditions.ts` automatically caches responses in front of the Worker (with Tiered Caching, per-datacenter request collapsing, native async `stale-while-revalidate`, and zero Worker CPU on `HIT`) on `workers.dev`, Preview URLs, and custom domains alike — **without** using `caches.default`.
2. **Without `cache.enabled = true`, `Cache-Control` headers alone do not edge-cache a Worker's own response.** By default, Workers run *before* Cloudflare's zone cache, so `Cache-Control` only instructs browsers/downstream caches.
3. **Important billing trade-off with Static Assets:** Enabling `cache: { enabled: true }` causes **every** request to the Worker — including static asset requests that are normally free and unlimited — to be billed at the standard Workers request rate (or counted against Free-tier request limits).
4. **Local `wrangler dev` does not emulate Workers Cache (`cache.enabled`).** `config.cache` is uploaded on deploy/preview only. Locally, `wrangler dev` runs the Worker on every request (so you will not see `Cf-Cache-Status`), whereas the programmatic Cache API (`caches.default`) *is* emulated by Miniflare.
5. **Do not add `caches.default` on top of Workers Cache.** `caches.default` is independent of Workers Cache, does not support `stale-while-revalidate` or `stale-if-error`, does not collapse concurrent requests, does not use Tiered Caching, and still executes the Worker on every request.

---

## Current Repo Context

- **`wrangler.jsonc`** (Wrangler `4.172.1`):
  - `"main": "src/worker.ts"`, `"compatibility_date": "2026-12-11"`
  - `"workers_dev": true`, `"preview_urls": true`
  - `"cache": { "enabled": true }`
  - `"assets": { "directory": "./dist", "not_found_handling": "single-page-application", "run_worker_first": ["/api/*"] }`
- **`src/api/conditions.ts`**:
  - Handles `GET /api/conditions` (`?spot=...` or `?weatherStationId=...&snowStationId=...`).
  - Fetches 2–3 ČHMÚ Open Data JSON files (`10m` weather/snow + `1h` synoptic, with previous-day `404` fallback, up to 6 subrequests worst-case) from `opendata.chmi.cz`.
  - Returns `200 OK` with `Cache-Control: public, max-age=600, stale-while-revalidate=60` when at least one fresh metric is present, or `200 OK` with `{ fetchedAtMs }` and `Cache-Control: no-store` when no fresh metrics are available. Error responses (`400`/`404`/`405`) also return `Cache-Control: no-store`.

---

## 1. `Cache-Control` Alone vs. Cloudflare Cache API (`caches.default`) vs. Workers Cache

Cloudflare Workers has **three distinct caching mechanisms** that are independent of one another:

| Mechanism | Where it runs | Triggered by | Tiered Cache | Request collapsing | `stale-while-revalidate` | Runs Worker on `HIT`? |
| --- | --- | --- | --- | --- | --- | --- |
| **Default (no `cache.enabled`, no Cache API)** | Browser / downstream only | `Cache-Control` header | N/A | No | Browser only | Yes (always) |
| **Workers Cache (`cache: { enabled: true }`)** | **In front of** the Worker | `Cache-Control` / `CDN-Cache-Control` / `Cloudflare-CDN-Cache-Control` | **Yes** (lower + upper tier) | **Yes** (per key, per DC) | **Yes** (async `UPDATING`) | **No** (0 CPU billed) |
| **Cache API (`caches.default` / `caches.open`)** | **Inside** the Worker | Explicit `cache.match()` / `cache.put()` | **No** (DC-local only) | **No** | **No** (unsupported) | **Yes** |

### Does `Cache-Control` alone edge-cache a Worker?

- **Without `cache: { enabled: true }`:** **No.** Cloudflare Workers execute *before* the zone cache:
  > "Cloudflare Workers run before the cache... The browser cache is controlled through the `Cache-Control` header sent in the response to the client (the `Response` instance return from the handler)."  
  — [How the Cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/#edge-versus-browser-caching)
- **With `cache: { enabled: true }` (Workers Cache, already set in our `wrangler.jsonc`):** **Yes.**
  > "Workers Cache lets Cloudflare return cached HTTP responses from your Worker without executing your Worker code. When an incoming request matches a cached response, Cloudflare serves the response directly from its edge cache — reducing latency and Workers CPU usage... You control caching with standard HTTP `Cache-Control` directives on your responses."  
  — [Workers Cache](https://developers.cloudflare.com/workers/cache/)

### Effect of `workers_dev: true` / `preview_urls: true` vs. Custom Domains

- **Workers Cache (`cache: { enabled: true }`):**
  - **Zoneless and works identically across `workers.dev`, Preview URLs, custom domains, routes, and service bindings.**
  - > "A Worker is a zoneless entity — a Worker can be bound to any number of zones, run on `workers.dev`, or be invoked entirely through service bindings without ever touching a zone. The cache follows the Worker, not a zone... The cache key does not include the host, so a request to `/api/users/42` hits the same cached entry whether it came in through `api.example.com`, `api.example.net`, a service binding, or a `workers.dev` URL."  
    — [Workers Cache](https://developers.cloudflare.com/workers/cache/#your-workers-cache), [Cache keys](https://developers.cloudflare.com/workers/cache/cache-keys/#the-cache-belongs-to-the-worker-not-to-a-domain)
  - **Preview URLs (`preview_urls: true`) are supported and isolated:**
    > "Previews are supported. Each Preview caches independently of your production deployment, so testing a cache-affecting change in a Preview never touches production's cached responses."  
    — [Workers Cache — What gets cached](https://developers.cloudflare.com/workers/cache/#what-gets-cached)
  - **Zone-level Cache Rules / Page Rules have no effect on Workers Cache** — even on a custom domain, only the Worker's response headers, `ctx.props`, and `ctx.cache.purge()`/`invalidate()` control it ([Limitations — Zone-level cache configuration](https://developers.cloudflare.com/workers/cache/limitations/#zone-level-cache-configuration)).
- **Cache API (`caches.default`):**
  - Tied to the zone cache model rather than Workers Cache:
    > "Workers deployed to custom domains have access to functional `cache` operations. So do Pages functions, whether attached to custom domains or `*.pages.dev` domains. However, any Cache API operations in the Cloudflare Workers dashboard editor and Playground previews will have no impact."  
    — [Cache API — Background](https://developers.cloudflare.com/workers/runtime-apis/cache/#background)
  - Note that the Cache API docs also mention `.workers.dev` behavior in the redirect-caching note (`"This restriction does not apply on .workers.dev domains, which include the query string in the cache key by default"` — [Cache API — Put](https://developers.cloudflare.com/workers/runtime-apis/cache/#put)), while explicitly recommending **Workers Cache** over the Cache API for new Workers ([Limitations — Cache API](https://developers.cloudflare.com/workers/cache/limitations/#cache-api-cachesdefault)).
  - Separately, note that `workers.dev` (including Preview URLs) is treated as a Free website and always runs Cloudflare's Browser Integrity Check, which cannot be disabled on `workers.dev` ([workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)).

---

## 2. `"cache": { "enabled": true }` in `wrangler.jsonc` + Static Assets (`run_worker_first`) + `wrangler dev`

### What `cache.enabled` actually controls

- **`cache.enabled` is a documented, first-class Wrangler schema property** (introduced in Wrangler `4.69.0`; `cross_version_cache` and per-entrypoint `exports.<name>.cache.enabled` added in Wrangler `4.107.0`).
  - Verified directly in `node_modules/wrangler/config-schema.json` (`definitions.CacheOptions`): accepts `enabled` (`boolean`, required) and `cross_version_cache` (`boolean`, optional); `additionalProperties: false`.
  - Official reference: [Workers Cache — Configuration](https://developers.cloudflare.com/workers/cache/configuration/#enable-caching).
- **In production & Previews:**
  - Places a two-tier cache (lower tier near eyeball + upper tier aggregating misses globally) in front of every `fetch()` entrypoint of the Worker ([Tiered cache](https://developers.cloudflare.com/workers/cache/#tiered-cache)).
  - By default, the **Worker version ID** is included in the cache key, so every new deployment starts with a cold cache and never serves responses from a previous version unless `"cross_version_cache": true` is set ([Cache keys — Invalidating cache across deployments](https://developers.cloudflare.com/workers/cache/cache-keys/#invalidating-cache-across-deployments)).
  - **Key composition:** target entrypoint + path + query string (parameter order and trailing slashes matter) + Worker version (by default) + `ctx.props` (if invoked via service binding/RPC). Hostname is *not* in the key; `GET` and `HEAD` share one entry ([Cache keys](https://developers.cloudflare.com/workers/cache/cache-keys/#what-goes-into-the-cache-key)).
  - **Responses with NO `Cache-Control` header are still cached** under RFC 9111 heuristic freshness defaults (`200` → 2 h, `404` → 3 min, `405` → 1 min). Always set explicit `Cache-Control` (like our `NO_STORE` on errors/empty responses) to opt out ([Cache-Control semantics](https://developers.cloudflare.com/workers/cache/configuration/#cache-control-semantics)).

### Interaction with Static Assets (`assets.run_worker_first: ["/api/*"]`)

- Normally, Static Assets requests that do not match `run_worker_first` are served directly from Cloudflare's asset router and are **free and unlimited**, while requests matching `run_worker_first: ["/api/*"]` invoke the Worker script and are billed as Worker requests ([Static Assets — Billing and Limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#billing)).
- **Critical billing caveat when `cache: { enabled: true }` is set:**
  > "When caching is enabled, every request to your Worker is charged at the standard Workers request rate, including requests that are normally free: **static asset requests** and worker-to-worker invocations through service bindings or `ctx.exports`."  
  — [Workers Cache — Pricing](https://developers.cloudflare.com/workers/cache/#pricing)
  - On the **Workers Free plan** (100,000 requests/day), every HTML/JS/CSS/icon static asset request counts against the daily Worker request quota when `cache.enabled = true`. On the **Paid plan**, they count toward the 10M included requests ($0.30/M thereafter), though CPU time is still $0 for static assets and cache hits.

### Local `wrangler dev` behavior (`cache.enabled` vs. `caches.default`)

- **`cache: { enabled: true }` (Workers Cache) is NOT emulated in local `wrangler dev` or Vitest:**
  - Verified in `node_modules/wrangler/wrangler-dist/cli.js`: `config.cache` is forwarded to the Worker deploy/versions upload API and Preview config, not to Miniflare's local dev runtime.
  - Confirmed by Cloudflare docs:
    > "Local Vitest tests do not exercise Workers Caching. Test cache behavior on a Preview with its own cache or a deployed test Worker with caching enabled. Check for `Cf-Cache-Status: HIT` using the two-request debugging example."  
    — [Workers Cache — Limitations: Local tests](https://developers.cloudflare.com/workers/cache/limitations/#local-tests)
- **`caches.default` (Cache API) IS emulated in `wrangler dev` via Miniflare:**
  - Verified in `node_modules/.pnpm/miniflare@5.20261207.1_@types+node@22.20.7/node_modules/miniflare/dist/src/index.js` (`CACHE_PLUGIN`): enabled by default (`options.dev?.cacheAPI ?? true`), backed by a local `CacheObject` Durable Object and disk storage under the Wrangler local persistence directory (`.wrangler/state/v3/cache` when persistence is enabled, or temp/in-memory when disabled).
  - Official Miniflare docs: [Miniflare — Cache](https://developers.cloudflare.com/workers/testing/miniflare/storage/cache/) (also notes: `"note that cache using fetch is unsupported"` locally).

---

## 3. `stale-while-revalidate`, `no-store`, and Cache API Gotchas

### `stale-while-revalidate=60` and `no-store`

| Directive | Workers Cache (`cache.enabled = true`) | Cache API (`caches.default`) |
| --- | --- | --- |
| `public, max-age=600, stale-while-revalidate=60` | **Fully supported.** Serves `HIT` for 600 s. Between 600–660 s, the first request gets the stale response immediately (`Cf-Cache-Status: UPDATING`) while Cloudflare refreshes from the Worker asynchronously in the background. ([Configuration](https://developers.cloudflare.com/workers/cache/configuration/#use-stale-while-revalidate-for-low-latency-refreshes), [Cache-Control](https://developers.cloudflare.com/cache/concepts/cache-control/#revalidation)) | **`stale-while-revalidate` is NOT supported.** `cache.match()` returns `undefined` once `max-age=600` expires; there is no background revalidation. ([Cache API — Put / Match](https://developers.cloudflare.com/workers/runtime-apis/cache/#put)) |
| `no-store` | **Not stored; `Cf-Cache-Status: BYPASS`.** Worker runs on every request. ([Automatic bypass conditions](https://developers.cloudflare.com/workers/cache/configuration/#automatic-bypass-conditions)) | **Not stored.** `cache.put()` respects `Cache-Control`; passing a `no-store` response causes an internal `413` rejection and `put()` resolves to `undefined` without storing. ([Cache API — Put Errors](https://developers.cloudflare.com/workers/runtime-apis/cache/#errors)) |
| `s-maxage`, `must-revalidate`, `proxy-revalidate` | **Disables both `stale-while-revalidate` and `stale-if-error`** per [RFC 9111 §4.2.4](https://www.rfc-editor.org/rfc/rfc9111#section-4.2.4). Use `max-age` (or `CDN-Cache-Control` / `Cloudflare-CDN-Cache-Control` if edge TTL should differ from browser TTL). ([Configuration](https://developers.cloudflare.com/workers/cache/configuration/#use-stale-while-revalidate-for-low-latency-refreshes)) | `s-maxage` is supported for TTL, but `stale-while-revalidate` and `stale-if-error` are already unsupported. |

### Subtle `stale-if-error` behavior in Workers Cache (relevant to `src/api/conditions.ts`)

- When `cache: { enabled: true }` is active and a response sets `public, max-age=600, stale-while-revalidate=60` **without** `s-maxage`, `must-revalidate`, `proxy-revalidate`, or an explicit `stale-if-error`:
  - **Cloudflare defaults to serving stale cached responses indefinitely if the Worker throws, times out, or returns `5xx` during revalidation** (`Cf-Cache-Status: STALE`). Set `stale-if-error=<seconds>` (or `stale-if-error=0`) to bound this explicitly ([Serve stale on error with `stale-if-error`](https://developers.cloudflare.com/workers/cache/configuration/#serve-stale-on-error-with-stale-if-error)).
  - **Interaction with our empty `{}` response:** In `src/api/conditions.ts`, when ČHMÚ fails or observations are too old, the Worker returns `200 OK` with `{ fetchedAtMs }` and `Cache-Control: no-store`. Because that is `200` (not `5xx`), `stale-if-error` does **not** trigger; the expired entry is not replaced (due to `no-store` → `BYPASS`), and the client receives the empty `200` response. If you *want* Cloudflare to serve the last good `Conditions` during a brief ČHMÚ outage instead of an empty `{}` object, returning a `502`/`503` (or keeping an explicit `stale-if-error=1800` window) is how `stale-if-error` activates.

### Cache API (`caches.default`) gotchas (if ever used)

- **Response cloning (`response.clone()`):** A `Response` body stream can only be consumed once. To both return the response to the client and store it via `cache.put()`, you must pass `response.clone()` to `cache.put()` ([Using the Cache API](https://developers.cloudflare.com/workers/examples/cache-api/)).
- **`ctx.waitUntil(cache.put(...))`:** Required if you don't `await cache.put()` before returning the `Response`, so the Workers runtime keeps the isolate alive until the async cache write completes without adding write latency to the client response ([Using the Cache API](https://developers.cloudflare.com/workers/examples/cache-api/)). Note that `src/worker.ts` currently only accepts `(request: Request)` and would need `(request, env, ctx)` to use `ctx.waitUntil()`.
- **Per-datacenter isolation:** Entries written via `cache.put()` exist only in the originating Cloudflare PoP; they do not replicate globally and do not participate in Tiered Caching ([Cache API — Background](https://developers.cloudflare.com/workers/runtime-apis/cache/#background)).
- **No request collapsing:** Concurrent misses in the same PoP each run the Worker and each hit upstream ČHMÚ ([Workers Cache — Request collapsing](https://developers.cloudflare.com/workers/cache/#request-collapsing)).
- **Log noise (`504`):** `cache.match()` misses/expirations generate internal `504` log entries with `RequestSource: edgeWorkerCacheAPI` in Cloudflare Logs (even though JS receives `undefined`) ([Cache API — Match Errors](https://developers.cloudflare.com/workers/runtime-apis/cache/#errors-1)).
- **No `ignoreSearch`/`ignoreVary`:** Unlike browser Cache API, `cache.match()` only supports `{ ignoreMethod }` ([Cache API — Match](https://developers.cloudflare.com/workers/runtime-apis/cache/#match)).

---

## 4. Caching Upstream ČHMÚ `fetch()` (`cf` options) vs. Caching `/api/conditions`

Our Worker fetches 2–3 ČHMÚ JSON files (`10m` weather, `10m` snow if distinct station, `1h` synoptic, plus possible previous-day `404` fallback) from `opendata.chmi.cz` (a third-party origin not on Cloudflare) and combines them into a single small JSON response (~150 bytes).

| Dimension | Caching `/api/conditions` via Workers Cache (`cache.enabled = true`) | Caching `/api/conditions` via `caches.default` | Caching upstream ČHMÚ via `fetch(url, { cf: { cacheTtl, cacheEverything } })` |
| --- | --- | --- | --- |
| **Worker runs on `HIT`?** | **No** (0 ms CPU, 0 subrequests) | Yes (CPU + `cache.match` on every request) | Yes (CPU + 2–3 subrequests + JSON parsing of full ČHMÚ station files on every request) |
| **Tiered Cache** | **Yes** (automatic) | No (PoP-local) | Yes (follows zone Tiered Cache settings; [How the Cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/#fetch)) |
| **Request collapsing** | **Yes** | No | Yes (per upstream URL in edge cache) |
| **`stale-while-revalidate=60`** | **Yes** (native async `UPDATING`) | No | Controlled by origin headers / `cf.cacheTtl` override (`cacheTtl` overrides origin headers; [Request `cf`](https://developers.cloudflare.com/workers/runtime-apis/request/#requestinitcfproperties)) |
| **`workers.dev` vs. Custom Domain** | **Identical** on `workers.dev`, Preview URLs, and custom domains | Documented as functional on custom domains; zone-coupled | `fetch()` reads through the Worker's own zone cache when fetching non-Cloudflare origins ([How the Cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/#fetch)); on `workers.dev` there is no user-owned zone for Cache Rules/purging, and `cf.cacheKey` is Enterprise-only ([Cache using fetch](https://developers.cloudflare.com/workers/examples/cache-using-fetch/)) |
| **Local `wrangler dev`** | Not emulated | Emulated (Miniflare) | Not emulated (`"cache using fetch is unsupported"` — [Miniflare Cache](https://developers.cloudflare.com/workers/testing/miniflare/storage/cache/)) |
| **Cross-spot station sharing** | Keyed per `/api/conditions?spot=...` (14 Spots → max 14 keys) | Keyed per `/api/conditions?spot=...` | Keyed per ČHMÚ file URL (deduplicates if two Spots share a station WSI) |
| **Empty / stale ČHMÚ handling** | Worker decides `no-store` vs `max-age=600` *after* parsing & checking observation freshness | Same | Cannot inspect JSON freshness before caching — `cacheTtl` caches raw ČHMÚ files blindly (must use `cacheTtlByStatus` to avoid caching `404`/`5xx`) |

---

## Tailored Recommendation for `mountain-panorama` (Issue #32)

1. **Keep Workers Cache (`"cache": { "enabled": true }`) in `wrangler.jsonc` — do NOT add `caches.default` or `cf.cacheTtl` to `src/api/conditions.ts`.**
   - With only 14 Spots and a 10-minute freshness window (`max-age=600, stale-while-revalidate=60`), Workers Cache already gives us the best possible edge behavior: tiered caching across PoPs, request collapsing during bursts, zero Worker CPU on hits, native async `stale-while-revalidate`, and identical behavior on `workers.dev`, Preview URLs, and any future custom domain — with zero extra code in `src/worker.ts` or `src/api/conditions.ts`.
   - **Check the Static Assets billing impact:** Because `cache: { enabled: true }` makes static asset requests count as billable/quota Worker requests ([Pricing](https://developers.cloudflare.com/workers/cache/#pricing)), confirm this is acceptable for our traffic volume (for a personal/hobby viewer, 14 Spots + SPA assets is tiny relative to the 100k/day Free quota; if traffic ever grew large, we would separate the static SPA and `/api/*` into separate Workers or use per-entrypoint caching).
2. **Be explicit about `stale-if-error` and query canonicalization in `src/api/conditions.ts`:**
   - Decide during the issue #32 `/grill-with-docs` session whether `Cache-Control` should include an explicit `stale-if-error` bound (e.g., `stale-if-error=1800` or `stale-if-error=0`) instead of inheriting Cloudflare's indefinite `stale-if-error` default on Worker errors.
   - Because Workers Cache keys include the exact query string (parameter order and trailing slash matter), keep frontend requests canonical (`/api/conditions?spot=<id>`, no trailing slash) so all clients share the same 14 cache entries.
   - Note that returning `200 OK` + `{ fetchedAtMs }` + `Cache-Control: no-store` on ČHMÚ failure bypasses edge cache cleanly (`Cf-Cache-Status: BYPASS`), which means the issue #32 empty-`{}` caching bug is purely on the **frontend** (`ViewerController` caching `{ fetchedAtMs }` for 10 minutes), not in Cloudflare's edge cache.
3. **Verify edge caching on a Cloudflare Preview URL, not `wrangler dev`:**
   - Because local `wrangler dev` does not emulate Workers Cache, validate `Cf-Cache-Status: MISS` → `HIT` → `UPDATING` (and `BYPASS` on `no-store`) against a deployed Preview URL (`wrangler versions upload` / `wrangler deploy`) with two `curl -I` calls.
   - Consider logging `Cf-Cache-Status` in frontend dev/debug logs (if CORS exposes it via `Access-Control-Expose-Headers: Cf-Cache-Status`, though same-origin SPA requests can already read it directly) so observability in issue #32 clearly distinguishes frontend memory cache hits, Cloudflare edge `HIT`/`UPDATING`/`STALE`/`MISS`/`BYPASS`, and live ČHMÚ fetches.

---

## Primary Sources

- [Cloudflare Workers — Workers Cache](https://developers.cloudflare.com/workers/cache/) (Tiered cache, request collapsing, pricing, `workers.dev` & Preview support)
- [Cloudflare Workers — Workers Cache Configuration](https://developers.cloudflare.com/workers/cache/configuration/) (`cache.enabled`, `cross_version_cache`, `exports` per-entrypoint caching, `Cache-Control` / `stale-while-revalidate` / `stale-if-error` / `no-store` / `no-cache`, header precedence)
- [Cloudflare Workers — Workers Cache Keys](https://developers.cloudflare.com/workers/cache/cache-keys/) (Key composition, host-agnostic caching, per-version keying)
- [Cloudflare Workers — Workers Cache Limitations](https://developers.cloudflare.com/workers/cache/limitations/) (Local tests, relationship to `caches.default` and `fetch()` subrequest caching)
- [Cloudflare Workers — Workers Cache Debugging](https://developers.cloudflare.com/workers/cache/debugging/) (`Cf-Cache-Status` states: `HIT`, `MISS`, `UPDATING`, `STALE`, `BYPASS`, `EXPIRED`, `REVALIDATED`)
- [Cloudflare Workers — Cache API (`caches.default`)](https://developers.cloudflare.com/workers/runtime-apis/cache/) (`put`, `match`, `delete`, unsupported `stale-while-revalidate`/`stale-if-error`, `413`/`504` behaviors, custom domains vs. Playground)
- [Cloudflare Workers — How the Cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/) (Workers running before zone cache, `fetch()` vs. Cache API, tiered caching)
- [Cloudflare Workers — Request `cf` Properties](https://developers.cloudflare.com/workers/runtime-apis/request/#requestinitcfproperties) (`cacheEverything`, `cacheTtl`, `cacheTtlByStatus`, `cacheKey`)
- [Cloudflare Workers — Example: Cache using `fetch`](https://developers.cloudflare.com/workers/examples/cache-using-fetch/)
- [Cloudflare Workers — Example: Using the Cache API](https://developers.cloudflare.com/workers/examples/cache-api/) (`response.clone()`, `ctx.waitUntil()`)
- [Cloudflare Workers — Static Assets Billing and Limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- [Cloudflare Workers — `workers.dev`](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- [Cloudflare Cache — `Cache-Control` Directives](https://developers.cloudflare.com/cache/concepts/cache-control/)
- [Miniflare — Cache](https://developers.cloudflare.com/workers/testing/miniflare/storage/cache/)
- [RFC 9111 — HTTP Caching (§4.2.4, §5.2.2.10)](https://www.rfc-editor.org/rfc/rfc9111)
- Local installed packages verified directly: `node_modules/wrangler/config-schema.json` (Wrangler `4.172.1`), `node_modules/wrangler/wrangler-dist/cli.js`, and `node_modules/.pnpm/miniflare@5.20261207.1_@types+node@22.20.7/node_modules/miniflare/dist/src/index.js`.
