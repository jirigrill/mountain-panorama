import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { CATALOG } from "../src/catalog.js";
import type { Spot } from "../src/contracts.js";
import {
  formatElevationMeters,
  formatLocalTime,
  formatSnowDepthCm,
  formatTemperatureC,
} from "../src/format.js";
import { createOverlay } from "../src/viewer/viewer.js";

function firstSpot(): Spot {
  const spot = CATALOG[0];
  if (!spot) {
    throw new Error("Expected Catalog to contain Spots");
  }
  return spot;
}

describe("Czech Overlay formatting", () => {
  it("formats elevation in Czech units with grouped thousands", () => {
    expect(formatElevationMeters(1312)).toBe("1 312 m n. m.");
    expect(formatElevationMeters(550)).toBe("550 m n. m.");
  });

  it("formats temperature with a Czech decimal comma and sign", () => {
    expect(formatTemperatureC(2.5)).toBe("+2,5 °C");
    expect(formatTemperatureC(-3.5)).toBe("-3,5 °C");
    expect(formatTemperatureC(0)).toBe("0,0 °C");
  });

  it("formats snow depth with a Czech decimal comma", () => {
    expect(formatSnowDepthCm(18)).toBe("18 cm");
    expect(formatSnowDepthCm(0.5)).toBe("0,5 cm");
  });

  it("formats Prague local time on a 24-hour clock", () => {
    expect(formatLocalTime(Date.parse("2026-12-10T21:00:00Z"))).toBe("22:00");
    expect(formatLocalTime(Date.parse("2026-06-10T21:00:00Z"))).toBe("23:00");
  });
});

describe("Czech format properties", () => {
  it("keeps metric and local-time shapes for arbitrary finite inputs", () => {
    const pragueMoments = fc.oneof(
      fc.date({
        min: new Date("2020-01-01T00:00:00Z"),
        max: new Date("2030-12-31T23:59:59Z"),
        noInvalidDate: true,
      }),
      fc.constantFrom(
        new Date("2026-03-29T00:59:00Z"),
        new Date("2026-03-29T01:00:00Z"),
        new Date("2026-10-25T00:59:00Z"),
        new Date("2026-10-25T01:00:00Z"),
        new Date("2026-12-10T23:00:00Z"),
      ),
    );

    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({
            min: -1000,
            max: 1000,
            noNaN: true,
            noDefaultInfinity: true,
          }),
          fc.constantFrom(-0.04, 0.04, -0.05, 0.05),
        ),
        fc.double({
          min: 0,
          max: 20_000,
          noNaN: true,
          noDefaultInfinity: true,
        }),
        fc.oneof(
          fc.integer({ min: 0, max: 1000 }),
          fc
            .double({
              min: 0.1,
              max: 1000,
              noNaN: true,
              noDefaultInfinity: true,
            })
            .map((value) => Math.round(value * 10) / 10),
        ),
        pragueMoments,
        (temperatureC, elevationMeters, snowDepthCm, moment) => {
          expect(formatTemperatureC(temperatureC)).toMatch(
            /^[+-]?\d+,\d °C$/,
          );
          expect(formatElevationMeters(elevationMeters)).toMatch(
            /^\d{1,3}( \d{3})* m n\. m\.$/,
          );
          expect(formatSnowDepthCm(snowDepthCm)).toMatch(/^\d+(,\d)? cm$/);
          expect(formatLocalTime(moment.getTime())).toMatch(/^\d{2}:\d{2}$/);
        },
      ),
      { seed: 42, numRuns: 100 },
    );
  });
});

describe("createOverlay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("maps the full Variant A identity and available Conditions metrics", () => {
    vi.setSystemTime(new Date("2026-12-10T21:00:00Z"));
    const spot = firstSpot();

    const overlay = createOverlay(spot, {
      temperatureC: -3.5,
      snowDepthCm: 18,
      wind: "3,5 m/s",
      weatherCondition: "Sněžení",
      fetchedAtMs: Date.now(),
    });

    expect(overlay).toEqual({
      name: spot.name,
      region: spot.region,
      feedType: "live",
      elevationMeters: spot.elevationMeters,
      operator: spot.operator,
      temperatureC: -3.5,
      snowDepthCm: 18,
      wind: "3,5 m/s",
      weatherCondition: "Sněžení",
      localTime: "22:00",
    });
  });

  it("omits missing metrics and zero centimetres of summer snow completely", () => {
    const overlay = createOverlay(firstSpot(), {
      temperatureC: undefined,
      snowDepthCm: 0,
      wind: "",
      weatherCondition: "",
      fetchedAtMs: 1,
    });

    expect("temperatureC" in overlay).toBe(false);
    expect("snowDepthCm" in overlay).toBe(false);
    expect("wind" in overlay).toBe(false);
    expect("weatherCondition" in overlay).toBe(false);
  });

  it("keeps identity, elevation and local time when Conditions are unavailable", () => {
    vi.setSystemTime(new Date("2026-12-10T21:00:00Z"));
    const spot = firstSpot();

    const overlay = createOverlay(spot, null);

    expect(overlay.name).toBe(spot.name);
    expect(overlay.region).toBe(spot.region);
    expect(overlay.feedType).toBe("live");
    expect(overlay.elevationMeters).toBe(spot.elevationMeters);
    expect(overlay.operator).toBe(spot.operator);
    expect(overlay.localTime).toBe("22:00");
    expect("temperatureC" in overlay).toBe(false);
    expect("snowDepthCm" in overlay).toBe(false);
    expect("wind" in overlay).toBe(false);
    expect("weatherCondition" in overlay).toBe(false);
  });

  it("omits operator attribution when a Spot has none", () => {
    const spot: Spot = { ...firstSpot(), operator: undefined };

    const overlay = createOverlay(spot, null);

    expect("operator" in overlay).toBe(false);
  });
});
