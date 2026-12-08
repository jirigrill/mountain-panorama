import type { Conditions } from "../contracts.js";

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

/** Snow depth is displayable only when it is a positive, finite number. */
function positive(value: number | undefined): number | undefined {
  const valid = finite(value);
  return valid !== undefined && valid > 0 ? valid : undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

/**
 * Returns the subset of Conditions that the Overlay can render honestly.
 *
 * Unavailable, non-finite, empty, and zero-snow metrics are removed entirely so
 * the DOM never needs placeholder dashes. `temperatureC` and `windSpeedMs` stay
 * valid at `0`; only `snowDepthCm` treats `0` as "no snow to show".
 */
export function displayConditions(conditions: Conditions | undefined): Conditions | undefined {
  if (conditions === undefined) {
    return undefined;
  }

  const temperatureC = finite(conditions.temperatureC);
  const snowDepthCm = positive(conditions.snowDepthCm);
  const windSpeedMs = finite(conditions.windSpeedMs);
  const weatherCondition = nonEmpty(conditions.weatherCondition);

  if (
    temperatureC === undefined &&
    snowDepthCm === undefined &&
    windSpeedMs === undefined &&
    weatherCondition === undefined
  ) {
    return undefined;
  }

  return {
    fetchedAtMs: conditions.fetchedAtMs,
    ...(temperatureC === undefined ? {} : { temperatureC }),
    ...(snowDepthCm === undefined ? {} : { snowDepthCm }),
    ...(windSpeedMs === undefined ? {} : { windSpeedMs }),
    ...(weatherCondition === undefined ? {} : { weatherCondition }),
  };
}
