import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";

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

describe("Catalog", () => {
  it("contains all 14 verified Czech HLS Spots in deterministic region-grouped order", () => {
    expect(CATALOG).toHaveLength(14);
    expect(
      CATALOG.map((spot) => [spot.name, spot.region, spot.elevationMeters]),
    ).toEqual(EXPECTED_SPOTS);
    expect(new Set(CATALOG.map((spot) => spot.id)).size).toBe(CATALOG.length);
  });

  it("uses verified live HLS feeds and ČHMÚ station WSIs", () => {
    for (const spot of CATALOG) {
      expect(spot.feed.feedType).toBe("live");
      expect(spot.feed.url).toMatch(/^https:\/\/.+\.m3u8$/);
      expect(spot.elevationMeters).toBeGreaterThan(0);
      expect(spot.weatherStationId).toMatch(/^0-\d+-\d+-\d+$/);
      expect(spot.snowStationId).toMatch(/^0-\d+-\d+-\d+$/);
      expect(spot.operator === undefined || spot.operator.length > 0).toBe(true);
    }
  });
});
