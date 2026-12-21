import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type { ObservationSource } from "../src/contracts.js";

const EXPECTED_SPOTS = [
  ["Lysá hora (Rokytnice n. J.)", "Krkonoše", 1312],
  ["Dvoračky Panorama", "Krkonoše", 1140],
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
  it("contains all 14 verified Czech HLS Spots in deterministic region-grouped order", () => {
    expect(CATALOG).toHaveLength(14);
    expect(
      CATALOG.map((spot) => [spot.name, spot.region, spot.elevationMeters]),
    ).toEqual(EXPECTED_SPOTS);
    expect(new Set(CATALOG.map((spot) => spot.id)).size).toBe(CATALOG.length);
  });

  it("uses verified live HLS feeds, Czech coordinates, and typed per-metric ObservationSources", () => {
    for (const spot of CATALOG) {
      expect(spot.feed.feedType).toBe("live");
      expect(spot.feed.url).toMatch(/^https:\/\/.+\.m3u8$/);
      expect(spot.elevationMeters).toBeGreaterThan(0);
      expect(spot.coordinates.lat).toBeGreaterThanOrEqual(48.5);
      expect(spot.coordinates.lat).toBeLessThanOrEqual(51.1);
      expect(spot.coordinates.lon).toBeGreaterThanOrEqual(12.0);
      expect(spot.coordinates.lon).toBeLessThanOrEqual(18.9);
      expect(spot.operator === undefined || spot.operator.length > 0).toBe(true);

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
});
