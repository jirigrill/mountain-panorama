import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";

const EXPECTED_SPOT_IDS = [
  "lysa-hora-rokytnice",
  "dvoracky-panorama",
  "cerny-dul-lanovka",
  "paseky-nad-jizerou-lanovka",
  "vysoke-nad-jizerou-sachty",
  "klinovec-ptz-jachymovska",
  "klinovec-premostena",
  "bozi-dar-novako",
  "sport-areal-kliny",
  "praded-vysilac",
  "cervenohorske-sedlo-modra",
  "ramzova-horni-sjezdovka",
  "skipark-filipovice-horni-stanice",
  "skiareal-karolinka-ptz",
] as const;

const REGION_COUNTS = {
  Krkonoše: 5,
  "Krušné hory": 4,
  Jeseníky: 4,
  Beskydy: 1,
} as const;

describe("static Catalog", () => {
  it("contains all 14 verified Czech mountain HLS Spots in deterministic region-grouped order", () => {
    expect(CATALOG.spots.map((spot) => spot.id)).toEqual([...EXPECTED_SPOT_IDS]);

    for (const [region, expectedCount] of Object.entries(REGION_COUNTS)) {
      expect(CATALOG.spots.filter((spot) => spot.region === region)).toHaveLength(expectedCount);
    }

    const regionOrder = CATALOG.spots.map((spot) => spot.region);
    expect(regionOrder).toEqual([
      ...Array<string>(5).fill("Krkonoše"),
      ...Array<string>(4).fill("Krušné hory"),
      ...Array<string>(4).fill("Jeseníky"),
      ...Array<string>(1).fill("Beskydy"),
    ]);
  });

  it("gives every Spot a unique identity, elevation, live HLS feed, and verified ČHMÚ WSIs", () => {
    expect(new Set(CATALOG.spots.map((spot) => spot.id)).size).toBe(CATALOG.spots.length);
    expect(new Set(CATALOG.spots.map((spot) => spot.feed.url)).size).toBe(CATALOG.spots.length);

    for (const spot of CATALOG.spots) {
      expect(spot.name.length).toBeGreaterThan(0);
      expect(Number.isInteger(spot.elevationMeters)).toBe(true);
      expect(spot.elevationMeters).toBeGreaterThan(0);
      expect(spot.feed.type).toBe("live");
      expect(spot.feed.url).toMatch(/^https:\/\/.+\.m3u8$/);
      expect(spot.weatherStationId).toMatch(/^0-\d+-\d+-\d+$/);
      expect(spot.snowStationId).toMatch(/^0-\d+-\d+-\d+$/);
    }
  });
});
