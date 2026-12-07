import { displayConditions } from "../conditions/overlay.js";
import type { Overlay } from "../contracts.js";

export type OverlayMetricKey = "temperature" | "snow" | "wind" | "weather";

/** One Czech metric column in the Variant A lower third. */
export interface OverlayMetricView {
  readonly key: OverlayMetricKey;
  readonly label: string;
  readonly value: string;
}

/** Pure, render-ready representation of the Variant A Czech Overlay. */
export interface OverlayView {
  readonly name: string;
  readonly regionKicker: string;
  readonly elevation: string | null;
  readonly operator: string | null;
  readonly localTime: string;
  readonly badge: "LIVE";
  readonly metrics: readonly OverlayMetricView[];
}

const ELEVATION_THOUSANDS = /\B(?=(\d{3})+(?!\d))/g;

const PRAGUE_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Prague",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function czechDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace(".", ",");
}

/** Formats elevation in Czech broadcast style, e.g. `1 312 m n. m.`. */
export function formatElevation(meters: number): string {
  return `${String(Math.trunc(meters)).replace(ELEVATION_THOUSANDS, " ")} m n. m.`;
}

/** Formats the current Europe/Prague wall-clock time as `HH:mm`. */
export function formatLocalTime(nowMs: number): string {
  const parts = PRAGUE_TIME.formatToParts(new Date(nowMs));
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

function formatTemperature(celsius: number): string {
  const sign = celsius > 0 ? "+" : "";
  return `${sign}${czechDecimal(celsius, 1)} °C`;
}

function formatSnowDepth(centimeters: number): string {
  return `${czechDecimal(centimeters, Number.isInteger(centimeters) ? 0 : 1)} cm`;
}

function formatWind(speedMs: number): string {
  return `${czechDecimal(speedMs, 1)} m/s`;
}

function buildMetrics(conditions: Overlay["conditions"]): readonly OverlayMetricView[] {
  const display = displayConditions(conditions);
  if (display === undefined) {
    return [];
  }

  const metrics: OverlayMetricView[] = [];
  if (display.temperatureC !== undefined) {
    metrics.push({
      key: "temperature",
      label: "Teplota",
      value: formatTemperature(display.temperatureC),
    });
  }
  if (display.snowDepthCm !== undefined) {
    metrics.push({ key: "snow", label: "Sníh", value: formatSnowDepth(display.snowDepthCm) });
  }
  if (display.windSpeedMs !== undefined) {
    metrics.push({ key: "wind", label: "Vítr", value: formatWind(display.windSpeedMs) });
  }
  if (display.weatherCondition !== undefined) {
    metrics.push({ key: "weather", label: "Počasí", value: display.weatherCondition });
  }
  return metrics;
}

/** Maps a plain Overlay snapshot to the Czech Variant A render model. */
export function createOverlayView(overlay: Overlay, nowMs: number): OverlayView {
  return {
    name: overlay.name,
    regionKicker: overlay.region.toUpperCase(),
    elevation:
      overlay.elevationMeters === undefined ? null : formatElevation(overlay.elevationMeters),
    operator: overlay.operator ?? null,
    localTime: formatLocalTime(nowMs),
    badge: "LIVE",
    metrics: buildMetrics(overlay.conditions),
  };
}
