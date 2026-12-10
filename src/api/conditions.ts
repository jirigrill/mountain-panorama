import { CATALOG } from "../catalog.js";
import type { Conditions, FetchFn, Spot } from "../contracts.js";
import {
  chmiDataUrl,
  czechWeatherCondition,
  formatWindSpeed,
  latestObservation,
  parseChmiObservations,
  pragueDateStamp,
  previousDateStamp,
  type ChmiFileKind,
} from "./chmi.js";

export interface ApiDeps {
  fetch: FetchFn;
}

const CONDITIONS_PATH = "/api/conditions";
const CACHE_CONTROL = "public, max-age=600, s-maxage=600, stale-while-revalidate=60";
const NO_STORE = "no-store";
const UPSTREAM_TIMEOUT_MS = 8_000;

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
  const url = new URL(request.url);

  if (!isConditionsRoute(url.pathname)) {
    return errorResponse(404, "not_found", "Unknown API route");
  }
  if (request.method !== "GET") {
    return errorResponse(405, "method_not_allowed", "Only GET is supported", {
      Allow: "GET",
    });
  }

  const resolution = resolveSpot(url.searchParams);
  if (resolution.error !== undefined) {
    return errorResponse(400, resolution.error, resolution.message);
  }

  const conditions = await fetchConditions(resolution.spot, deps.fetch);
  const hasMetrics =
    conditions.temperatureC !== undefined ||
    conditions.snowDepthCm !== undefined ||
    conditions.wind !== undefined ||
    conditions.weatherCondition !== undefined;

  return jsonResponse(conditions, 200, hasMetrics ? CACHE_CONTROL : NO_STORE);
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

async function fetchConditions(spot: Spot, fetchFn: FetchFn): Promise<Conditions> {
  const nowMs = Date.now();
  const dateStamp = pragueDateStamp(nowMs);
  const weatherStationId = spot.weatherStationId;
  const snowStationId = spot.snowStationId;

  const tenMinuteRequests = new Map<string, Promise<unknown>>();
  for (const stationId of new Set([weatherStationId, snowStationId])) {
    tenMinuteRequests.set(
      stationId,
      fetchChmiFile("10m", stationId, dateStamp, fetchFn),
    );
  }

  const [weatherPayload, snowPayload, synopticPayload] = await Promise.all([
    tenMinuteRequests.get(weatherStationId) ?? Promise.resolve(null),
    tenMinuteRequests.get(snowStationId) ?? Promise.resolve(null),
    fetchChmiFile("1h", weatherStationId, dateStamp, fetchFn),
  ]);

  const weather = parseChmiObservations(weatherPayload, weatherStationId);
  const snow = parseChmiObservations(snowPayload, snowStationId);
  const synoptic = parseChmiObservations(synopticPayload, weatherStationId);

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

async function fetchChmiFile(
  kind: ChmiFileKind,
  stationId: string,
  dateStamp: string,
  fetchFn: FetchFn,
): Promise<unknown> {
  const current = await fetchChmiJson(
    chmiDataUrl(kind, stationId, dateStamp),
    fetchFn,
  );
  if (current !== null) {
    return current;
  }
  return fetchChmiJson(
    chmiDataUrl(kind, stationId, previousDateStamp(dateStamp)),
    fetchFn,
  );
}

async function fetchChmiJson(
  url: string,
  fetchFn: FetchFn,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchFn(url, { signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    return null;
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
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
