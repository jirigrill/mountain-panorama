import type { Conditions, FetchFn, Logger, Spot } from "../contracts.js";

const CONDITIONS_PATH = "/api/conditions";

/** On-demand Conditions request URL for one Catalog Spot. */
export function conditionsRequestUrl(spot: Spot): string {
  return `${CONDITIONS_PATH}?spot=${encodeURIComponent(spot.id)}`;
}

/**
 * Fetches normalized Conditions from the stateless ČHMÚ proxy.
 *
 * Any network, timeout, HTTP, or malformed-JSON failure maps to `null` so the
 * viewer can keep the Spot identity and live video running without weather.
 */
export async function fetchSpotConditions(
  spot: Spot,
  fetchFn: FetchFn,
  signal: AbortSignal,
  log?: Logger,
): Promise<Conditions | null> {
  const url = conditionsRequestUrl(spot);
  const startedAtMs = Date.now();
  log?.info("conditions.request", { spot: spot.id, url });

  try {
    const response = await fetchFn(url, { signal });
    const durationMs = Date.now() - startedAtMs;
    if (!response.ok) {
      log?.warn("conditions.response", {
        spot: spot.id,
        url,
        status: response.status,
        durationMs,
      });
      void response.body?.cancel().catch((error: unknown) => error);
      return null;
    }
    const payload: unknown = await response.json();
    const conditions = mapConditions(payload);
    log?.info("conditions.response", {
      spot: spot.id,
      url,
      status: response.status,
      durationMs,
      cacheControl: response.headers.get("cache-control"),
      conditions,
    });
    return conditions;
  } catch {
    log?.warn("conditions.error", {
      spot: spot.id,
      url,
      aborted: signal.aborted,
      durationMs: Date.now() - startedAtMs,
    });
    return null;
  }
}

function mapConditions(payload: unknown): Conditions | null {
  if (!isRecord(payload)) {
    return null;
  }

  const conditions: Conditions = {
    fetchedAtMs: finiteNumber(payload.fetchedAtMs) ?? Date.now(),
  };

  const temperatureC = finiteNumber(payload.temperatureC);
  const snowDepthCm = finiteNumber(payload.snowDepthCm);
  const windSpeedMs = finiteNumber(payload.windSpeedMs);
  const wind = nonEmptyString(payload.wind);
  const weatherCondition = nonEmptyString(payload.weatherCondition);

  if (temperatureC !== null) {
    conditions.temperatureC = temperatureC;
  }
  if (snowDepthCm !== null) {
    conditions.snowDepthCm = snowDepthCm;
  }
  if (windSpeedMs !== null) {
    conditions.windSpeedMs = windSpeedMs;
  }
  if (wind !== null) {
    conditions.wind = wind;
  }
  if (weatherCondition !== null) {
    conditions.weatherCondition = weatherCondition;
  }

  return conditions;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}
