import { CATALOG } from "../catalog.js";
import type {
  Conditions,
  FetchFn,
  Logger,
  ObservationSource,
  Spot,
} from "../contracts.js";
import {
  chmiDataUrl,
  formatWindSpeed,
  latestObservation,
  parseChmiObservations,
  pragueDateStamp,
  previousDateStamp,
  type ChmiObservation,
} from "./chmi.js";
import { dwdPoiUrl, parseDwdPoiObservations } from "./dwd.js";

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
 * Asymmetric freshness windows per ADR-0003:
 * - temperature & wind: <= 2 hours (covers ČHMÚ hourly upload lag & DWD hourly POI)
 * - snow depth: <= 24 hours (covers once-daily 07:00 CET snow measurements)
 */
const MAX_TEMPERATURE_AGE_MS = 2 * 60 * 60_000;
const MAX_WIND_AGE_MS = 2 * 60 * 60_000;
const MAX_SNOW_DEPTH_AGE_MS = 24 * 60 * 60_000;

type MetricName = "temperature" | "wind" | "snowDepth";

interface MetricObservation {
  value: number;
  observedAtMs: number;
}

interface ParsedSourceObservations {
  temperature?: MetricObservation;
  wind?: MetricObservation;
  snowDepth?: MetricObservation;
}

interface FetchedSource {
  observations: ParsedSourceObservations;
  hadError: boolean;
}

const METRIC_MAX_AGE_MS: Readonly<Record<MetricName, number>> = {
  temperature: MAX_TEMPERATURE_AGE_MS,
  wind: MAX_WIND_AGE_MS,
  snowDepth: MAX_SNOW_DEPTH_AGE_MS,
};

/**
 * Stateless Web Fetch handler for the Conditions proxy.
 *
 * Accepts a Catalog Spot id (`?spot=<id>`), resolves each metric across its
 * ordered ObservationSources with request deduplication and sequential
 * primary -> backup fallback, and normalizes available readings into Conditions.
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
      source: "conditions-live",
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
      source: "conditions-live",
      cacheControl: NO_STORE,
      conditions: summarizeConditions(conditions),
      error: "upstream_unavailable",
    });
    return errorResponse(
      503,
      "upstream_unavailable",
      "Upstream conditions source is unavailable",
    );
  }

  deps.log?.info("api.response", {
    method: request.method,
    path,
    spot: resolution.spot.id,
    status: 200,
    durationMs: Date.now() - startedAtMs,
    source: "conditions-live",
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
  if (spotId === null || spotId.trim() === "") {
    return {
      error: "missing_spot",
      message: "Provide a Catalog Spot id via ?spot=<id>",
    };
  }

  const spot = CATALOG.find((candidate) => candidate.id === spotId);
  return spot === undefined
    ? {
        error: "unknown_spot",
        message: `Unknown Spot: ${spotId}`,
      }
    : { spot };
}

interface FetchedConditions {
  conditions: Conditions;
  upstreamError: boolean;
}

function sourceCacheKey(source: ObservationSource): string {
  return `${source.provider}:${source.stationId}`;
}

async function fetchConditions(
  spot: Spot,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<FetchedConditions> {
  const nowMs = Date.now();
  const dateStamp = pragueDateStamp(nowMs);
  const deadline = nowMs + UPSTREAM_TIMEOUT_MS;

  const sourceRequests = new Map<string, Promise<FetchedSource>>();
  const loadSource = (source: ObservationSource): Promise<FetchedSource> => {
    const key = sourceCacheKey(source);
    const existing = sourceRequests.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const request = fetchObservationSource(
      source,
      dateStamp,
      fetchFn,
      deadline,
      log,
    );
    sourceRequests.set(key, request);
    return request;
  };

  const [temperature, wind, snowDepth] = await Promise.all([
    resolveMetric("temperature", spot.sources.temperature, loadSource, nowMs),
    resolveMetric("wind", spot.sources.wind, loadSource, nowMs),
    resolveMetric("snowDepth", spot.sources.snowDepth, loadSource, nowMs),
  ]);

  const conditions: Conditions = { fetchedAtMs: nowMs };
  if (temperature.observation !== undefined) {
    conditions.temperatureC = temperature.observation.value;
  }
  if (wind.observation !== undefined) {
    conditions.windSpeedMs = wind.observation.value;
    conditions.wind = formatWindSpeed(wind.observation.value);
  }
  if (snowDepth.observation !== undefined) {
    conditions.snowDepthCm = snowDepth.observation.value;
  }

  return {
    conditions,
    upstreamError:
      temperature.hadError || wind.hadError || snowDepth.hadError,
  };
}

interface MetricResolution {
  observation?: MetricObservation;
  hadError: boolean;
}

async function resolveMetric(
  metric: MetricName,
  sources: readonly ObservationSource[],
  loadSource: (source: ObservationSource) => Promise<FetchedSource>,
  nowMs: number,
): Promise<MetricResolution> {
  const maxAgeMs = METRIC_MAX_AGE_MS[metric];
  let hadError = false;

  for (const source of sources) {
    const fetched = await loadSource(source);
    if (fetched.hadError) {
      hadError = true;
    }
    const observation = fetched.observations[metric];
    if (
      observation !== undefined &&
      nowMs - observation.observedAtMs <= maxAgeMs
    ) {
      return { observation, hadError };
    }
  }

  return { hadError };
}

async function fetchObservationSource(
  source: ObservationSource,
  dateStamp: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<FetchedSource> {
  if (source.provider === "chmi-10m") {
    return fetchChmiSource(source.stationId, dateStamp, fetchFn, deadline, log);
  }
  return fetchDwdPoiSource(source.stationId, fetchFn, deadline, log);
}

type UpstreamResult<T> =
  | { status: "ok"; data: T }
  | { status: "not_found" }
  | { status: "error" };

async function fetchChmiSource(
  stationId: string,
  dateStamp: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<FetchedSource> {
  const current = await fetchUpstreamJson(
    chmiDataUrl(stationId, dateStamp),
    "chmi.fetch",
    fetchFn,
    deadline,
    log,
  );
  if (current.status === "ok") {
    return {
      observations: mapChmiObservations(
        parseChmiObservations(current.data, stationId),
      ),
      hadError: false,
    };
  }
  if (current.status === "error") {
    return { observations: {}, hadError: true };
  }

  const previous = await fetchUpstreamJson(
    chmiDataUrl(stationId, previousDateStamp(dateStamp)),
    "chmi.fetch",
    fetchFn,
    deadline,
    log,
  );
  if (previous.status === "ok") {
    return {
      observations: mapChmiObservations(
        parseChmiObservations(previous.data, stationId),
      ),
      hadError: false,
    };
  }
  return { observations: {}, hadError: previous.status === "error" };
}

function mapChmiObservations(
  parsed: ReadonlyMap<string, ChmiObservation>,
): ParsedSourceObservations {
  const observations: ParsedSourceObservations = {};
  const temperature = latestObservation(parsed, ["T"]);
  const wind = latestObservation(parsed, ["F", "Fprum"]);
  const snowDepth = latestObservation(parsed, ["SCEa"]);
  if (temperature !== undefined) {
    observations.temperature = temperature;
  }
  if (wind !== undefined) {
    observations.wind = wind;
  }
  if (snowDepth !== undefined) {
    observations.snowDepth = snowDepth;
  }
  return observations;
}

async function fetchDwdPoiSource(
  stationId: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<FetchedSource> {
  const result = await fetchUpstreamText(
    dwdPoiUrl(stationId),
    "dwd.fetch",
    fetchFn,
    deadline,
    log,
  );
  if (result.status === "ok") {
    return {
      observations: parseDwdPoiObservations(result.data),
      hadError: false,
    };
  }
  return { observations: {}, hadError: result.status === "error" };
}

async function fetchUpstreamJson(
  url: string,
  logEvent: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<UpstreamResult<unknown>> {
  return fetchUpstream(
    url,
    logEvent,
    fetchFn,
    deadline,
    (response) => response.json() as Promise<unknown>,
    log,
  );
}

async function fetchUpstreamText(
  url: string,
  logEvent: string,
  fetchFn: FetchFn,
  deadline: number,
  log?: Logger,
): Promise<UpstreamResult<string>> {
  return fetchUpstream(
    url,
    logEvent,
    fetchFn,
    deadline,
    (response) => response.text(),
    log,
  );
}

async function fetchUpstream<T>(
  url: string,
  logEvent: string,
  fetchFn: FetchFn,
  deadline: number,
  readBody: (response: Response) => Promise<T>,
  log?: Logger,
): Promise<UpstreamResult<T>> {
  const startedAtMs = Date.now();
  const remainingMs = deadline - startedAtMs;
  if (remainingMs <= 0) {
    log?.warn(logEvent, { url, error: "timeout", durationMs: 0 });
    return { status: "error" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, remainingMs);

  try {
    const response = await fetchFn(url, { signal: controller.signal });
    const durationMs = Date.now() - startedAtMs;
    if (!response.ok) {
      log?.warn(logEvent, { url, status: response.status, durationMs });
      void response.body?.cancel().catch((error: unknown) => error);
      return {
        status: response.status === 404 ? "not_found" : "error",
      };
    }
    const data = await readBody(response);
    return { status: "ok", data };
  } catch {
    log?.warn(logEvent, {
      url,
      error: controller.signal.aborted ? "timeout" : "network_or_parse",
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
