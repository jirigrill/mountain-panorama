import { describe, expect, it } from "vitest";
import type { Overlay } from "../src/contracts.js";
import {
  createOverlayView,
  formatElevation,
  formatLocalTime,
  planOverlayUpdate,
} from "../src/ui/overlay-view.js";

const NOW_MS = Date.UTC(2026, 11, 7, 15, 0, 0);

function fullOverlay(): Overlay {
  return {
    name: "Lysá hora (Rokytnice n. J.)",
    region: "Krkonoše",
    feedType: "live",
    elevationMeters: 1312,
    operator: "NETAIR, s.r.o.",
    conditions: {
      temperatureC: -4.2,
      snowDepthCm: 112,
      windSpeedMs: 9,
      weatherCondition: "Sněžení",
      fetchedAtMs: NOW_MS,
    },
  };
}

describe("Overlay view model", () => {
  it("renders the full Variant A Czech lower-third identity and LIVE badge", () => {
    const view = createOverlayView(fullOverlay(), NOW_MS);

    expect(view).toEqual({
      name: "Lysá hora (Rokytnice n. J.)",
      regionKicker: "KRKONOŠE",
      elevation: "1 312 m n. m.",
      operator: "NETAIR, s.r.o.",
      localTime: "16:00",
      badge: "LIVE",
      metrics: [
        { key: "temperature", label: "Teplota", value: "-4,2 °C" },
        { key: "snow", label: "Sníh", value: "112 cm" },
        { key: "wind", label: "Vítr", value: "9,0 m/s" },
        { key: "weather", label: "Počasí", value: "Sněžení" },
      ],
    });
  });

  it("formats Czech elevation and local Prague time, including summer daylight saving time", () => {
    expect(formatElevation(1312)).toBe("1 312 m n. m.");
    expect(formatElevation(550)).toBe("550 m n. m.");
    expect(formatElevation(1491)).toBe("1 491 m n. m.");

    expect(formatLocalTime(Date.UTC(2026, 11, 7, 15, 0, 0))).toBe("16:00");
    expect(formatLocalTime(Date.UTC(2026, 6, 1, 22, 30, 0))).toBe("00:30");
  });

  it("strictly omits unavailable metrics and zero-snow depth without placeholders", () => {
    const view = createOverlayView(
      {
        ...fullOverlay(),
        conditions: {
          temperatureC: 0,
          snowDepthCm: 0,
          weatherCondition: "   ",
          fetchedAtMs: NOW_MS,
        },
      },
      NOW_MS,
    );

    expect(view.metrics).toEqual([{ key: "temperature", label: "Teplota", value: "0,0 °C" }]);
    expect(JSON.stringify(view)).not.toContain("--");
  });

  it("renders only identity, time, and the LIVE badge when Conditions are unavailable", () => {
    const view = createOverlayView(
      {
        name: "Praděd – Vysílač",
        region: "Jeseníky",
        feedType: "live",
        elevationMeters: 1491,
        conditions: {
          snowDepthCm: 0,
          fetchedAtMs: NOW_MS,
        },
      },
      NOW_MS,
    );

    expect(view.metrics).toEqual([]);
    expect(view.operator).toBeNull();
    expect(view.name).toBe("Praděd – Vysílač");
    expect(view.regionKicker).toBe("JESENÍKY");
    expect(view.elevation).toBe("1 491 m n. m.");
    expect(view.localTime).toBe("16:00");
    expect(view.badge).toBe("LIVE");
    expect(JSON.stringify(view)).not.toContain("--");
  });
});

describe("Overlay update planning", () => {
  it("patches metrics and clock in place for a same-Spot conditions update", () => {
    const previous = createOverlayView(fullOverlay(), NOW_MS);
    const next = createOverlayView(
      {
        ...fullOverlay(),
        conditions: { temperatureC: -6.8, weatherCondition: "Mlha", fetchedAtMs: NOW_MS + 60_000 },
      },
      NOW_MS + 60_000,
    );

    const update = planOverlayUpdate(previous, next);

    expect(update).toEqual({
      kind: "refresh",
      localTime: "16:01",
      metrics: [
        { key: "temperature", label: "Teplota", value: "-6,8 °C" },
        { key: "weather", label: "Počasí", value: "Mlha" },
      ],
    });
  });

  it("rebuilds only when the rendered Spot identity changes", () => {
    const previous = createOverlayView(fullOverlay(), NOW_MS);
    const next = createOverlayView(
      {
        name: "Praděd – Vysílač",
        region: "Jeseníky",
        feedType: "live",
        elevationMeters: 1491,
        conditions: { temperatureC: -3, fetchedAtMs: NOW_MS },
      },
      NOW_MS,
    );

    expect(planOverlayUpdate(previous, next)).toEqual({ kind: "rebuild", view: next });
  });

  it("clears on null transitions and rebuilds when an Overlay reappears", () => {
    const view = createOverlayView(fullOverlay(), NOW_MS);

    expect(planOverlayUpdate(view, null)).toEqual({ kind: "clear" });
    expect(planOverlayUpdate(null, null)).toEqual({ kind: "none" });
    expect(planOverlayUpdate(null, view)).toEqual({ kind: "rebuild", view });
  });

  it("keeps zero-snow and unavailable metrics omitted during a refresh", () => {
    const previous = createOverlayView(fullOverlay(), NOW_MS);
    const next = createOverlayView(
      {
        ...fullOverlay(),
        conditions: { temperatureC: 0, snowDepthCm: 0, fetchedAtMs: NOW_MS + 60_000 },
      },
      NOW_MS + 60_000,
    );

    const update = planOverlayUpdate(previous, next);

    expect(update.kind).toBe("refresh");
    if (update.kind !== "refresh") {
      throw new Error("Expected a refresh update");
    }
    expect(update.metrics).toEqual([{ key: "temperature", label: "Teplota", value: "0,0 °C" }]);
    expect(JSON.stringify(update)).not.toContain("--");
  });
});
