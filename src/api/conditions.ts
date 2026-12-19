import { CATALOG } from "../catalog.js";
import type { Conditions, FetchFn, Logger, Spot } from "../contracts.js";
import {
  chmiDataUrl,
  formatWindSpeed,
  latestObservation,
  parseChmiObservations,
  pragueDateStamp,
  previousDateStamp,
  type ChmiObservation,
} from "./chmi.js";

export interface ApiDeps {
  fetch: FetchFn;
  log?: Logger;
}

const CONDITIONS_PATH = "/api/conditions";
const CACHE_CONTROL =
  "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800";
const NO_STORE = "no-store";
const UPSTREAM_TIMEOUT_MS = 8_000;

/**
 * ČHMÚ 10-minute files publish in hourly batches (HH:02 UTC with rows up to
 * (HH-1):40:00Z), so a 2-hour freshness window covers normal publication lag
 * while still rejecting genuinely offline stations.
 */
const MAX_OBSERVATION_AGE_MS = 2 * 60 * 60_000;

/**
 * Stateless Web Fetch handler for the ČHMÚ Open Data Conditions proxy.
 *
 * Accepts either a Catalog Spot id (`?spot=`) or a verified station WSI pair
 * (`?weatherStationId=&snowStationId=`), fetches the recorded ČHMÚ 10-minute
 * files, and normalizes whatever is available into `Conditions`.
 */
export async function handleApiRequest(
  request: Request,
  deps: ApiDeps,
): Promise<Response> {
  const startedAtMs = Date.now();
  const url = new URL(request.url);
  const path = `${url.pathname}${url.search}`;

  if (!isConditionsRoute(url.pathname)) {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      spot: url.searchParams.get("spot"),
      status: 404,
      durationMs: Date.now() - startedAtMs,
      source: "api",
      cacheControl: NO_STORE,
      conditions: {},
      error: "not_found",
    });
    return errorResponse(404, "not_found", "Unknown API route");
  }
  if (request.method !== "GET") {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      spot: url.searchParams.get("spot"),
      status: 405,
      durationMs: Date.now() - startedAtMs,
      source: "api",
      cacheControl: NO_STORE,
      conditions: {},
      error: "method_not_allowed",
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
      spot: url.searchParams.get("spot"),
      status: 400,
      durationMs: Date.now() - startedAtMs,
      source: "api",
      cacheControl: NO_STORE,
      conditions: {},
      error: resolution.error,
    });
    return errorResponse(400, resolution.error, resolution.message);
  }

  const { conditions, upstreamError } = await fetchConditions(
    resolution.spot,
    deps.fetch,
    deps.log,
  );
  if (hasFreshMetrics(conditions)) {
    deps.log?.info("api.response", {
      method: request.method,
      path,
      spot: resolution.spot.id,
      status: 200,
      durationMs: Date.now() - startedAtMs,
      source: "chmi-live",
      cacheControl: CACHE_CONTROL,
      conditions: summarizeConditions(conditions),
    });
    return jsonResponse(conditions, 200, CACHE_CONTROL);
  }

  if (upstreamError) {
    deps.log?.warn("api.response", {
      method: request.method,
      path,
      spot: resolution.spot.id,
      status: 503,
      durationMs: Date.now() - startedAtMs,
      source: "chmi-live",
      cacheControl: NO_STORE,
      conditions: summarizeConditions(conditions),
      error: "upstream_unavailable",
    });
    return errorResponse(
      503,
      "upstream_unavailable",
      "ČHMÚ upstream is unavailable",
    );
  }

  deps.log?.info("api.response", {
    method: request.method,
    path,
    spot: resolution.spot.id,
    status: 200,
    durationMs: Date.now() - startedAtMs,
    source: "chmi-live",
    cacheControl: NO_STORE,
    conditions: summarizeConditions(conditions),
  });
  return jsonResponse(conditions, 200, NO_STORE);
}

function hasFreshMetrics(conditions: Conditions): boolean {
  return (
    conditions.temperatureC !== undefined ||
    conditions.snowDepthCm !== undefined ||
    conditions.windSpeedMs !== undefined ||
    conditions.wind !== undefined
  );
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

interface FetchedConditions {
  conditions: Conditions;
  upstreamError: boolean;
}

interface FetchedChmiFile {
  payload: unknown;
  hadError: boolean;
}

async function fetchConditions(
  spot: Spot,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<FetchedConditions> {
  const nowMs = Date.now();
  const dateStamp = pragueDateStamp(nowMs);
  const deadline = nowMs + UPSTREAM_TIMEOUT_MS;
  const weatherStationId = spot.weatherStationId;
  const snowStationId = spot.snowStationId;

  const tenMinuteRequests = new Map<string, Promise<FetchedChmiFile>>();
  const fetchTenMinute = (stationId: string): Promise<FetchedChmiFile> => {
    const existing = tenMinuteRequests.get(stationId);
    if (existing !== undefined) {
      return existing;
    }
    const request = fetchChmiFile(
      stationId,
      dateStamp,
      fetchFn,
      deadline,
      log,
    );
    tenMinuteRequests.set(stationId, request);
    return request;
  };

  const [weatherFile, snowFile] = await Promise.all([
    fetchTenMinute(weatherStationId),
    fetchTenMinute(snowStationId),
  ]);

  const weather = freshObservations(
    parseChmiObservations(weatherFile.payload, weatherStationId),
    nowMs,
  );
  const snow = freshObservations(
    parseChmiObservations(snowFile.payload, snowStationId),
    nowMs,
  );

  const conditions: Conditions = { fetchedAtMs: nowMs };
  const temperature = latestObservation(weather, ["T"]);
  const wind = latestObservation(weather, ["F", "Fprum"]);
  const snowDepth =
    latestObservation(snow, ["SCEa"]) ?? latestObservation(weather, ["SCEa"]);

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

  return {
    conditions,
    upstreamError: weatherFile.hadError || snowFile.hadError,
  };
}

function freshObservations(
  observations: ReadonlyMap<string, ChmiObservation>,
  nowMs: number,
): ReadonlyMap<string, ChmiObservation> {
  const fresh = new Map<string, ChmiObservation>();
  for (const [element, observation] of observations) {
    if (nowMs - observation.observedAtMs <= MAX_OBSERVATION_AGE_MS) {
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
  stationId: string,
  dateStamp: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<FetchedChmiFile> {
  const current = await fetchChmiJson(
    chmiDataUrl(stationId, dateStamp),
    fetchFn,
    deadline,
    log,
  );
  if (current.status === "ok") {
    return { payload: current.payload, hadError: false };
  }
  if (current.status === "error") {
    return { payload: null, hadError: true };
  }
  const previous = await fetchChmiJson(
    chmiDataUrl(stationId, previousDateStamp(dateStamp)),
    fetchFn,
    deadline,
    log,
  );
  if (previous.status === "ok") {
    return { payload: previous.payload, hadError: false };
  }
  return { payload: null, hadError: previous.status === "error" };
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
