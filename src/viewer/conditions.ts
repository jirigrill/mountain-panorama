import type { Conditions, FetchFn, Spot } from "../contracts.js";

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
): Promise<Conditions | null> {
  try {
    const response = await fetchFn(conditionsRequestUrl(spot), { signal });
    if (!response.ok) {
      void response.body?.cancel().catch((error: unknown) => error);
      return null;
    }
    const payload: unknown = await response.json();
    return mapConditions(payload);
  } catch {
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
