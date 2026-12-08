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

const EXPECTED_REGION_ORDER = [
  "Krkonoše",
  "Krkonoše",
  "Krkonoše",
  "Krkonoše",
  "Krkonoše",
  "Krušné hory",
  "Krušné hory",
  "Krušné hory",
  "Krušné hory",
  "Jeseníky",
  "Jeseníky",
  "Jeseníky",
  "Jeseníky",
  "Beskydy",
] as const;

const EXPECTED_STATIONS: Readonly<
  Record<string, { readonly weatherStationId: string; readonly snowStationId: string }>
> = {
  "lysa-hora-rokytnice": { weatherStationId: "0-203-0-11640", snowStationId: "0-203-0-10501021001" },
  "dvoracky-panorama": { weatherStationId: "0-203-0-11640", snowStationId: "0-203-0-10501021001" },
  "cerny-dul-lanovka": { weatherStationId: "0-203-0-11637", snowStationId: "0-203-0-10102004001" },
  "paseky-nad-jizerou-lanovka": { weatherStationId: "0-203-0-11606", snowStationId: "0-203-0-10501066001" },
  "vysoke-nad-jizerou-sachty": { weatherStationId: "0-203-0-11606", snowStationId: "0-203-0-10501078001" },
  "klinovec-ptz-jachymovska": { weatherStationId: "0-203-0-11420", snowStationId: "0-203-0-11430" },
  "klinovec-premostena": { weatherStationId: "0-203-0-11420", snowStationId: "0-203-0-11430" },
  "bozi-dar-novako": { weatherStationId: "0-203-0-11420", snowStationId: "0-203-0-11302058001" },
  "sport-areal-kliny": { weatherStationId: "0-203-0-11432", snowStationId: "0-203-0-11401020001" },
  "praded-vysilac": { weatherStationId: "0-203-0-11735", snowStationId: "0-203-0-20201004002" },
  "cervenohorske-sedlo-modra": { weatherStationId: "0-203-0-11735", snowStationId: "0-203-0-20404066002" },
  "ramzova-horni-sjezdovka": { weatherStationId: "0-20000-0-11730", snowStationId: "0-203-0-41001017002" },
  "skipark-filipovice-horni-stanice": { weatherStationId: "0-203-0-11731", snowStationId: "0-203-0-20404066002" },
  "skiareal-karolinka-ptz": { weatherStationId: "0-203-0-11794", snowStationId: "0-203-0-41101014001" },
};

describe("static Catalog", () => {
  it("contains all 14 verified Czech mountain Spots in deterministic region-grouped order", () => {
    expect(CATALOG.spots.map((spot) => spot.id)).toEqual([...EXPECTED_SPOT_IDS]);
    expect(CATALOG.spots.map((spot) => spot.region)).toEqual([...EXPECTED_REGION_ORDER]);
  });

  it("covers the four v1 mountain ranges with the expected Spot counts", () => {
    const regionCounts = new Map<string, number>();
    for (const spot of CATALOG.spots) {
      regionCounts.set(spot.region, (regionCounts.get(spot.region) ?? 0) + 1);
    }

    expect(Object.fromEntries(regionCounts)).toEqual({
      Krkonoše: 5,
      "Krušné hory": 4,
      Jeseníky: 4,
      Beskydy: 1,
    });
  });

  it("gives every Spot a unique identity, live HLS feed, elevation, and verified ČHMÚ WSIs", () => {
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
      if (spot.operator !== undefined) {
        expect(spot.operator.length).toBeGreaterThan(0);
      }
    }
  });

  it("pins the verified ČHMÚ weather and snow station WSIs for every Spot", () => {
    for (const spot of CATALOG.spots) {
      expect({
        weatherStationId: spot.weatherStationId,
        snowStationId: spot.snowStationId,
      }).toEqual(EXPECTED_STATIONS[spot.id]);
    }
  });
});
