import { CATALOG } from "../catalog.js";
import type { Conditions, FetchFn, Logger, Spot } from "../contracts.js";
import {
  chmiDataUrl,
  czechWeatherCondition,
  formatWindSpeed,
  latestObservation,
  parseChmiObservations,
  pragueDateStamp,
  previousDateStamp,
  type ChmiFileKind,
  type ChmiObservation,
} from "./chmi.js";

export interface ApiDeps {
  fetch: FetchFn;
  log?: Logger;
}

const CONDITIONS_PATH = "/api/conditions";
const CACHE_CONTROL = "public, max-age=600, stale-while-revalidate=60";
const NO_STORE = "no-store";
const UPSTREAM_TIMEOUT_MS = 8_000;

/** Observations older than a few upstream update cycles are treated as missing. */
const MAX_OBSERVATION_AGE_MS: Readonly<Record<ChmiFileKind, number>> = {
  "10m": 30 * 60_000,
  "1h": 2 * 60 * 60_000,
};

/**
 * Stateless Web Fetch handler for the ČHMÚ Open Data Conditions proxy.
 *
 * Accepts either a Catalog Spot id (`?spot=`) or a verified station WSI pair
 * (`?weatherStationId=&snowStationId=`), fetches the recorded ČHMÚ 10-minute
 * and 1-hour files, and normalizes whatever is available into `Conditions`.
 */
export async function handleApiRequest(
  request: Request,
  deps: ApiDeps,
): Promise<Response> {
  const startedAtMs = Date.now();
  const url = new URL(request.url);
  const path = `${url.pathname}${url.search}`;

  deps.log?.info("api.request", { method: request.method, path });

  if (!isConditionsRoute(url.pathname)) {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      status: 404,
      error: "not_found",
      durationMs: Date.now() - startedAtMs,
    });
    return errorResponse(404, "not_found", "Unknown API route");
  }
  if (request.method !== "GET") {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      status: 405,
      error: "method_not_allowed",
      durationMs: Date.now() - startedAtMs,
    });
    return errorResponse(405, "method_not_allowed", "Only GET is supported", {
      Allow: "GET",
    });
  }

  const resolution = resolveSpot(url.searchParams);
  if (resolution.error !== undefined) {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      status: 400,
      error: resolution.error,
      durationMs: Date.now() - startedAtMs,
    });
    return errorResponse(400, resolution.error, resolution.message);
  }

  const conditions = await fetchConditions(resolution.spot, deps.fetch, deps.log);
  const hasMetrics =
    conditions.temperatureC !== undefined ||
    conditions.snowDepthCm !== undefined ||
    conditions.wind !== undefined ||
    conditions.weatherCondition !== undefined;
  const cacheControl = hasMetrics ? CACHE_CONTROL : NO_STORE;

  deps.log?.info("api.response", {
    method: request.method,
    path,
    spot: resolution.spot.id,
    status: 200,
    durationMs: Date.now() - startedAtMs,
    source: "chmi-live",
    cacheControl,
    conditions: summarizeConditions(conditions),
  });

  return jsonResponse(conditions, 200, cacheControl);
}

function summarizeConditions(conditions: Conditions): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  if (conditions.temperatureC !== undefined) {
    summary.temperatureC = conditions.temperatureC;
  }
  if (conditions.snowDepthCm !== undefined) {
    summary.snowDepthCm = conditions.snowDepthCm;
  }
  if (conditions.wind !== undefined) {
    summary.wind = conditions.wind;
  }
  if (conditions.weatherCondition !== undefined) {
    summary.weatherCondition = conditions.weatherCondition;
  }
  return summary;
}

type SpotResolution =
  | { spot: Spot; error?: undefined }
  | { spot?: undefined; error: string; message: string };

function resolveSpot(params: URLSearchParams): SpotResolution {
  const spotId = params.get("spot");
  if (spotId !== null) {
    const spot = CATALOG.find((candidate) => candidate.id === spotId);
    return spot === undefined
      ? {
          error: "unknown_spot",
          message: `Unknown Spot: ${spotId}`,
        }
      : { spot };
  }

  const weatherStationId = params.get("weatherStationId");
  const snowStationId = params.get("snowStationId");
  if (weatherStationId === null && snowStationId === null) {
    return {
      error: "missing_spot",
      message: "Provide a spot or verified weatherStationId and snowStationId",
    };
  }
  if (weatherStationId === null || snowStationId === null) {
    return {
      error: "missing_station_pair",
      message: "Provide both weatherStationId and snowStationId",
    };
  }

  const spot = CATALOG.find(
    (candidate) =>
      candidate.weatherStationId === weatherStationId &&
      candidate.snowStationId === snowStationId,
  );
  return spot === undefined
    ? {
        error: "unknown_station_pair",
        message: "Station WSIs do not match any Catalog Spot",
      }
    : { spot };
}

async function fetchConditions(
  spot: Spot,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<Conditions> {
  const nowMs = Date.now();
  const dateStamp = pragueDateStamp(nowMs);
  const deadline = nowMs + UPSTREAM_TIMEOUT_MS;
  const weatherStationId = spot.weatherStationId;
  const snowStationId = spot.snowStationId;

  const tenMinuteRequests = new Map<string, Promise<unknown>>();
  for (const stationId of new Set([weatherStationId, snowStationId])) {
    tenMinuteRequests.set(
      stationId,
      fetchChmiFile("10m", stationId, dateStamp, fetchFn, deadline, log),
    );
  }

  const [weatherPayload, snowPayload, synopticPayload] = await Promise.all([
    tenMinuteRequests.get(weatherStationId),
    tenMinuteRequests.get(snowStationId),
    fetchChmiFile("1h", weatherStationId, dateStamp, fetchFn, deadline, log),
  ]);

  const weather = freshObservations(
    parseChmiObservations(weatherPayload, weatherStationId),
    "10m",
    nowMs,
  );
  const snow = freshObservations(
    parseChmiObservations(snowPayload, snowStationId),
    "10m",
    nowMs,
  );
  const synoptic = freshObservations(
    parseChmiObservations(synopticPayload, weatherStationId),
    "1h",
    nowMs,
  );

  const conditions: Conditions = { fetchedAtMs: nowMs };
  const temperature = latestObservation(weather, ["T"]);
  const wind = latestObservation(weather, ["F", "Fprum"]);
  const snowDepth =
    latestObservation(snow, ["SCEa"]) ?? latestObservation(weather, ["SCEa"]);
  const weatherCondition = czechWeatherCondition(
    latestObservation(synoptic, ["ww"])?.value,
  );

  if (temperature !== undefined) {
    conditions.temperatureC = temperature.value;
  }
  if (wind !== undefined) {
    conditions.windSpeedMs = wind.value;
    conditions.wind = formatWindSpeed(wind.value);
  }
  if (snowDepth !== undefined) {
    conditions.snowDepthCm = snowDepth.value;
  }
  if (weatherCondition !== undefined) {
    conditions.weatherCondition = weatherCondition;
  }

  return conditions;
}

function freshObservations(
  observations: ReadonlyMap<string, ChmiObservation>,
  kind: ChmiFileKind,
  nowMs: number,
): ReadonlyMap<string, ChmiObservation> {
  const fresh = new Map<string, ChmiObservation>();
  for (const [element, observation] of observations) {
    if (nowMs - observation.observedAtMs <= MAX_OBSERVATION_AGE_MS[kind]) {
      fresh.set(element, observation);
    }
  }
  return fresh;
}

type ChmiFetchResult =
  | { status: "ok"; payload: unknown }
  | { status: "not_found" }
  | { status: "error" };

async function fetchChmiFile(
  kind: ChmiFileKind,
  stationId: string,
  dateStamp: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<unknown> {
  const current = await fetchChmiJson(
    chmiDataUrl(kind, stationId, dateStamp),
    fetchFn,
    deadline,
    log,
  );
  if (current.status === "ok") {
    return current.payload;
  }
  if (current.status !== "not_found") {
    return null;
  }
  const previous = await fetchChmiJson(
    chmiDataUrl(kind, stationId, previousDateStamp(dateStamp)),
    fetchFn,
    deadline,
    log,
  );
  return previous.status === "ok" ? previous.payload : null;
}

async function fetchChmiJson(
  url: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<ChmiFetchResult> {
  const startedAtMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, Math.max(0, deadline - Date.now()));

  try {
    const response = await fetchFn(url, { signal: controller.signal });
    const durationMs = Date.now() - startedAtMs;
    if (!response.ok) {
      log?.warn("chmi.fetch", { url, status: response.status, durationMs });
      void response.body?.cancel().catch((error: unknown) => error);
      return {
        status: response.status === 404 ? "not_found" : "error",
      };
    }
    const payload = (await response.json()) as unknown;
    log?.info("chmi.fetch", { url, status: response.status, durationMs });
    return { status: "ok", payload };
  } catch {
    log?.warn("chmi.fetch", {
      url,
      error: controller.signal.aborted ? "timeout" : "network_or_json",
      durationMs: Date.now() - startedAtMs,
    });
    return { status: "error" };
  } finally {
    clearTimeout(timer);
  }
}

function isConditionsRoute(pathname: string): boolean {
  return pathname === CONDITIONS_PATH || pathname === `${CONDITIONS_PATH}/`;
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
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function errorResponse(
  status: number,
  error: string,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return jsonResponse(
    { error, message },
    status,
    NO_STORE,
    extraHeaders,
  );
}
