import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type { ObservationSource } from "../src/contracts.js";

const EXPECTED_SPOTS = [
  ["Lysá hora (Rokytnice n. J.)", "Krkonoše", 1312],
  ["Dvoračky Panorama", "Krkonoše", 1140],
  ["Sněžka – horní stanice", "Krkonoše", 1603],
  ["Černý Důl – Lanovka", "Krkonoše", 680],
  ["Paseky nad Jizerou – Lanovka", "Krkonoše", 740],
  ["Vysoké n. J. – Šachty", "Krkonoše", 660],
  ["Klínovec – PTZ Jáchymovská", "Krušné hory", 1244],
  ["Klínovec – Přemostěná", "Krušné hory", 1200],
  ["Boží Dar – Novako", "Krušné hory", 1028],
  ["Sport areál Klíny", "Krušné hory", 750],
  ["Praděd – Vysílač", "Jeseníky", 1491],
  ["Červenohorské sedlo – Modrá", "Jeseníky", 1013],
  ["Ramzová – Horní sjezdovka", "Jeseníky", 850],
  ["Skipark Filipovice – Horní st.", "Jeseníky", 840],
  ["Skiareál Karolinka – PTZ", "Beskydy", 550],
] as const;

function expectValidSource(source: ObservationSource): void {
  if (source.provider === "chmi-10m") {
    expect(source.stationId).toMatch(/^0-\d+-\d+-\d+$/);
  } else {
    expect(source.provider).toBe("dwd-poi");
    expect(source.stationId).toMatch(/^\d{5}$/);
  }
}

describe("Catalog", () => {
  it("contains all 15 verified Czech Spots in deterministic region-grouped order", () => {
    expect(CATALOG).toHaveLength(15);
    expect(
      CATALOG.map((spot) => [spot.name, spot.region, spot.elevationMeters]),
    ).toEqual(EXPECTED_SPOTS);
    expect(new Set(CATALOG.map((spot) => spot.id)).size).toBe(CATALOG.length);
  });

  it("uses verified live HLS and Holidayinfo recorded feeds, Czech coordinates, and typed per-metric ObservationSources", () => {
    for (const spot of CATALOG) {
      if (spot.feed.feedType === "live") {
        expect(spot.feed.url).toMatch(/^https:\/\/.+\.m3u8$/);
      } else {
        expect(spot.feed.provider).toBe("holidayinfo");
        expect(spot.feed.cameraId).toMatch(/^[0-9A-Za-z]+$/);
        expect(spot.feed.cameraAlias).toMatch(/^[a-z0-9_]+$/);
        expect(spot.feed.url).toBeUndefined();
      }
      expect(spot.elevationMeters).toBeGreaterThan(0);
      expect(spot.coordinates.lat).toBeGreaterThanOrEqual(48.5);
      expect(spot.coordinates.lat).toBeLessThanOrEqual(51.1);
      expect(spot.coordinates.lon).toBeGreaterThanOrEqual(12.0);
      expect(spot.coordinates.lon).toBeLessThanOrEqual(18.9);
      expect(spot.operator === undefined || spot.operator.length > 0).toBe(true);
      expect(JSON.stringify(spot.feed)).not.toMatch(/\.(?:jpe?g|png)(?:\?|$)/i);

      const allSources = [
        ...spot.sources.temperature,
        ...spot.sources.wind,
        ...spot.sources.snowDepth,
      ];
      expect(allSources.length).toBeGreaterThan(0);
      for (const source of allSources) {
        expectValidSource(source);
      }
    }
  });

  it("includes the ADR-0003-audited recorded Sněžka Spot with Holidayinfo camera metadata", () => {
    const snezka = CATALOG.find((spot) => spot.id === "snezka-horni-stanice");
    expect(snezka).toBeDefined();
    expect(snezka?.feed).toEqual({
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2187",
      cameraAlias: "ldsnezka",
    });
    expect(snezka?.coordinates).toEqual({ lat: 50.7353, lon: 15.7403 });
    expect(snezka?.sources).toEqual({
      temperature: [{ provider: "chmi-10m", stationId: "0-20000-0-11653" }],
      wind: [
        { provider: "chmi-10m", stationId: "0-20000-0-11653" },
        { provider: "chmi-10m", stationId: "0-203-0-11633" },
      ],
      snowDepth: [{ provider: "chmi-10m", stationId: "0-203-0-11633" }],
    });
  });
});
