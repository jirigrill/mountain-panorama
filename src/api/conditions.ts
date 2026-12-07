import { CATALOG } from "../catalog.js";
import type { Conditions, FetchFn, Spot } from "../contracts.js";

/** Stateless ČHMÚ Open Data proxy used by the browser SPA. */
const UPSTREAM_BASE = "https://opendata.chmi.cz/meteorology/climate/now/data";

/**
 * ČHMÚ publishes 10-minute observations and refreshes each daily JSON file
 * every hour. Cache for one minute in browsers while allowing the edge to hold
 * a response for the full 10-minute observation cadence.
 */
const SUCCESS_CACHE_CONTROL =
  "public, max-age=60, s-maxage=600, stale-while-revalidate=120";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
} as const;

export interface ApiDeps {
  readonly fetch: FetchFn;
}

interface UpstreamResult {
  readonly ok: boolean;
  readonly payload: unknown;
}

interface SpotPayloads {
  readonly weatherTenMinute: UpstreamResult;
  readonly snowTenMinute: UpstreamResult;
  readonly synopticHourly: UpstreamResult;
}

const FAILED: UpstreamResult = { ok: false, payload: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractRows(payload: unknown): readonly unknown[] | null {
  if (!isRecord(payload)) {
    return null;
  }
  const data = payload["data"];
  if (!isRecord(data)) {
    return null;
  }
  const collection = data["data"];
  if (!isRecord(collection)) {
    return null;
  }
  const values = collection["values"];
  if (!Array.isArray(values)) {
    return null;
  }
  const rows: readonly unknown[] = values;
  return rows;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Returns the value of the most recent observation for `element`, or null when
 * that observation is missing. Deliberately does not walk backwards in time:
 * an unavailable current metric must be omitted rather than shown as stale.
 */
function latestValue(payload: unknown, element: string): number | null {
  const rows = extractRows(payload);
  if (rows === null) {
    return null;
  }

  let latestMs = Number.NEGATIVE_INFINITY;
  let latest: number | null = null;
  for (const row of rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const entries: readonly unknown[] = row;
    const [station, name, observedAt, value] = entries;
    if (typeof station !== "string" || name !== element || typeof observedAt !== "string") {
      continue;
    }
    const observedMs = Date.parse(observedAt);
    if (!Number.isFinite(observedMs) || observedMs < latestMs) {
      continue;
    }
    latestMs = observedMs;
    latest = toFiniteNumber(value);
  }
  return latest;
}

function conditionFromLowWeatherCode(code: number): string | null {
  if (code < 4) return null;
  if (code < 10) return "Zákal";
  if (code < 13) return "Mlha";
  if (code < 20) return "Bouřka";
  if (code === 24) return "Mrholení";
  if (code === 26) return "Sněhové přeháňky";
  if (code === 27) return "Kroupy";
  if (code === 28) return "Mlha";
  if (code === 29) return "Bouřka";
  return "Přeháňky";
}

function conditionFromHighWeatherCode(code: number): string {
  if (code < 40) return "Zákal";
  if (code < 50) return "Mlha";
  if (code < 60) return "Mrholení";
  if (code < 70) return "Déšť";
  if (code < 80) return "Sněžení";
  if (code < 85) return "Přeháňky";
  if (code < 87) return "Sněhové přeháňky";
  if (code < 91) return "Kroupy";
  if (code < 95) return "Bouřka s deštěm";
  return "Bouřka";
}

function conditionFromWeatherCode(code: number): string | null {
  if (code < 0 || code > 99) {
    // ČHMÚ uses out-of-range placeholders (e.g. 508) when a synoptic
    // observation is unavailable; fall back to cloud cover instead.
    return null;
  }
  return code < 30 ? conditionFromLowWeatherCode(code) : conditionFromHighWeatherCode(code);
}

function conditionFromCloudCover(oktas: number): string | null {
  if (oktas <= 1) return "Jasno";
  if (oktas <= 4) return "Polojasno";
  if (oktas <= 6) return "Oblačno";
  if (oktas <= 8) return "Zataženo";
  if (oktas <= 9) return "Mlha";
  return null;
}

function weatherCondition(code: number | null, cloudCover: number | null): string | null {
  const fromCode = code === null ? null : conditionFromWeatherCode(code);
  if (fromCode !== null) {
    return fromCode;
  }
  return cloudCover === null ? null : conditionFromCloudCover(cloudCover);
}

function buildConditions(payloads: SpotPayloads, nowMs: number): Conditions {
  const temperatureC = latestValue(payloads.weatherTenMinute.payload, "T");
  const windSpeedMs =
    latestValue(payloads.weatherTenMinute.payload, "F") ??
    latestValue(payloads.weatherTenMinute.payload, "Fprum");
  const snowDepthCm =
    latestValue(payloads.snowTenMinute.payload, "SCEa") ??
    latestValue(payloads.weatherTenMinute.payload, "SCEa");
  const condition = weatherCondition(
    latestValue(payloads.synopticHourly.payload, "ww"),
    latestValue(payloads.synopticHourly.payload, "N"),
  );

  return {
    fetchedAtMs: nowMs,
    ...(temperatureC === null ? {} : { temperatureC }),
    ...(snowDepthCm === null ? {} : { snowDepthCm }),
    ...(windSpeedMs === null ? {} : { windSpeedMs }),
    ...(condition === null ? {} : { weatherCondition: condition }),
  };
}

function dateStamp(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10).replaceAll("-", "");
}

function fileUrl(interval: "10m" | "1h", stationId: string, date: string): string {
  return `${UPSTREAM_BASE}/${interval}-${stationId}-${date}.json`;
}

async function fetchJson(fetchFn: FetchFn, url: string): Promise<UpstreamResult> {
  try {
    const response = await fetchFn(url, { headers: { Accept: "application/json" } });
    if (!response.ok) {
      return FAILED;
    }
    return { ok: true, payload: await response.json() };
  } catch {
    // Upstream ČHMÚ failures degrade into omitted metrics; playlist playback
    // must never be interrupted by a weather outage.
    return FAILED;
  }
}

async function fetchSpotPayloads(
  fetchFn: FetchFn,
  spot: Spot,
  nowMs: number,
): Promise<SpotPayloads> {
  const date = dateStamp(nowMs);
  const tenMinuteStationIds =
    spot.snowStationId === spot.weatherStationId
      ? [spot.weatherStationId]
      : [spot.weatherStationId, spot.snowStationId];

  const [tenMinuteResults, synopticHourly] = await Promise.all([
    Promise.all(tenMinuteStationIds.map((stationId) => fetchJson(fetchFn, fileUrl("10m", stationId, date)))),
    fetchJson(fetchFn, fileUrl("1h", spot.weatherStationId, date)),
  ]);

  const weatherTenMinute = tenMinuteResults[0] ?? FAILED;
  const snowTenMinute =
    spot.snowStationId === spot.weatherStationId ? weatherTenMinute : (tenMinuteResults[1] ?? FAILED);

  return { weatherTenMinute, snowTenMinute, synopticHourly };
}

function jsonResponse(
  body: unknown,
  status: number,
  cacheControl: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_HEADERS,
      "Cache-Control": cacheControl,
      ...extraHeaders,
    },
  });
}

function normalizePath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * Pure Web Fetch handler for the stateless `/api/conditions` endpoint.
 *
 * Resolves a Catalog Spot, fetches its ČHMÚ 10-minute and synoptic 1-hour JSON,
 * and returns normalized `Conditions` with edge cache headers. Unknown routes,
 * methods, and Spot ids return clean 4xx responses; upstream failures return a
 * 502 JSON response instead of throwing.
 */
export async function handleApiRequest(request: Request, deps: ApiDeps): Promise<Response> {
  const url = new URL(request.url);
  if (normalizePath(url.pathname) !== "/api/conditions") {
    return jsonResponse({ error: "not-found" }, 404, "no-store");
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "method-not-allowed" }, 405, "no-store", { Allow: "GET" });
  }

  const spotId = url.searchParams.get("spot")?.trim() ?? "";
  if (spotId === "") {
    return jsonResponse({ error: "missing-spot" }, 400, "no-store");
  }

  const spot = CATALOG.spots.find((candidate) => candidate.id === spotId);
  if (spot === undefined) {
    return jsonResponse({ error: "unknown-spot" }, 404, "no-store");
  }

  const nowMs = Date.now();
  const payloads = await fetchSpotPayloads(deps.fetch, spot, nowMs);
  if (!payloads.weatherTenMinute.ok && !payloads.snowTenMinute.ok && !payloads.synopticHourly.ok) {
    return jsonResponse({ error: "upstream-unavailable" }, 502, "no-store");
  }

  return jsonResponse(buildConditions(payloads, nowMs), 200, SUCCESS_CACHE_CONTROL);
}
