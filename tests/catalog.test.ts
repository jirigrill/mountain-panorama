import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type { ObservationSource, Region } from "../src/contracts.js";

const ALL_REGIONS: readonly Region[] = [
  "Ašsko",
  "Krušné hory",
  "Šumava",
  "Česká Sibiř",
  "Ještědský hřbet",
  "Jizerské hory",
  "Krkonoše",
  "Orlické hory",
  "Králický Sněžník",
  "Jeseníky",
  "Beskydy",
  "Javorníky",
];

const EXPECTED_SPOTS = [
  ["Aš – vrch Háj", "Ašsko", 750],
  ["Boží Dar – Novako", "Krušné hory", 1028],
  ["Plešivec", "Krušné hory", 1020],
  ["Klínovec – PTZ Jáchymovská", "Krušné hory", 1244],
  ["Klínovec – Přemostěná", "Krušné hory", 1200],
  ["Sport areál Klíny", "Krušné hory", 750],
  ["Zadov – Kobyla", "Šumava", 1099],
  ["Lipno – Yetti", "Šumava", 760],
  ["Lipno – Jezerní", "Šumava", 740],
  ["Monínec – Bobovka", "Česká Sibiř", 600],
  ["Monínec – Lanovka", "Česká Sibiř", 515],
  ["Ještěd – Skalka", "Ještědský hřbet", 892],
  ["Tanvaldský Špičák I – spodní stanice", "Jizerské hory", 550],
  ["Tanvaldský Špičák II – spodní stanice", "Jizerské hory", 605],
  ["Paseky nad Jizerou – Lanovka", "Krkonoše", 740],
  ["Vysoké n. J. – Šachty", "Krkonoše", 660],
  ["Harrachov", "Krkonoše", 715],
  ["Lysá hora (Rokytnice n. J.)", "Krkonoše", 1312],
  ["Dvoračky Panorama", "Krkonoše", 1140],
  ["Benecko", "Krkonoše", 865],
  ["Špindlerův Mlýn – Medvědín", "Krkonoše", 1235],
  ["Špindlerův Mlýn – Svatý Petr", "Krkonoše", 720],
  ["Černý Důl – Lanovka", "Krkonoše", 680],
  ["Pec pod Sněžkou – Zahrádky", "Krkonoše", 900],
  ["Pec pod Sněžkou I.", "Krkonoše", 1200],
  ["Pec pod Sněžkou II.", "Krkonoše", 800],
  ["Sněžka – horní stanice", "Krkonoše", 1603],
  ["Černá hora", "Krkonoše", 1260],
  ["Hofmanky", "Krkonoše", 1050],
  ["Malá Úpa – U Kostela", "Krkonoše", 1160],
  ["Mladé Buky", "Krkonoše", 600],
  ["Deštné v Orlických horách", "Orlické hory", 740],
  ["Říčky v Orlických horách", "Orlické hory", 752],
  ["Horský resort Buková hora", "Orlické hory", 958],
  ["Dolní Morava – Slamník", "Králický Sněžník", 1116],
  ["Kraličák I", "Králický Sněžník", 620],
  ["Kraličák II", "Králický Sněžník", 870],
  ["Ramzová – Horní sjezdovka", "Jeseníky", 850],
  ["Kouty nad Desnou", "Jeseníky", 1100],
  ["Červenohorské sedlo – Modrá", "Jeseníky", 1013],
  ["Skipark Filipovice – Horní st.", "Jeseníky", 840],
  ["Praděd – Vysílač", "Jeseníky", 1491],
  ["Kopřivná – spodní stanice", "Jeseníky", 700],
  ["Kopřivná – horní stanice", "Jeseníky", 890],
  ["Skiareál Karolinka – PTZ", "Beskydy", 550],
  ["Pustevny", "Beskydy", 1024],
  ["Ski Bílá", "Beskydy", 585],
  ["Kohútka", "Javorníky", 913],
] as const;

const NEW_RECORDED_SPOTS = [
  ["as-vrch-haj", "Ašsko", "2171", "mestoas", 750],
  ["plesivec", "Krušné hory", "2129", "plesivec", 1020],
  ["zadov-kobyla", "Šumava", "2106", "zadov", 1099],
  ["lipno-yetti", "Šumava", "2115", "kramolin", 760],
  ["lipno-jezerni", "Šumava", "2176", "kramolin", 740],
  ["moninec-bobovka", "Česká Sibiř", "2074", "moninec", 600],
  ["moninec-lanovka", "Česká Sibiř", "2185", "moninec", 515],
  ["jested-skalka", "Ještědský hřbet", "2101", "jested", 892],
  ["tanvaldsky-spicak-i", "Jizerské hory", "2184", "tspicak", 550],
  ["tanvaldsky-spicak-ii", "Jizerské hory", "2102", "tspicak", 605],
  ["harrachov", "Krkonoše", "2138", "harr", 715],
  ["benecko", "Krkonoše", "2175", "benecko", 865],
  ["spindleruv-mlyn-medvedin", "Krkonoše", "2113", "medvedin", 1235],
  ["spindleruv-mlyn-svaty-petr", "Krkonoše", "2104", "svpetr", 720],
  ["pec-pod-snezkou-zahradky", "Krkonoše", "2105", "pec", 900],
  ["pec-pod-snezkou-i", "Krkonoše", "2150", "pec", 1200],
  ["pec-pod-snezkou-ii", "Krkonoše", "2168", "pec", 800],
  ["cerna-hora", "Krkonoše", "2116", "chora", 1260],
  ["hofmanky", "Krkonoše", "2137", "chora", 1050],
  ["mala-upa-u-kostela", "Krkonoše", "2012", "mupa", 1160],
  ["mlade-buky", "Krkonoše", "2084", "mbuky", 600],
  ["destne-v-orlickych-horach", "Orlické hory", "2117", "destne_voh", 740],
  ["ricky-v-orlickych-horach", "Orlické hory", "2141", "ricky_voh", 752],
  ["bukova-hora", "Orlické hory", "2118", "cervena_voda", 958],
  ["dolni-morava-slamnik", "Králický Sněžník", "2119", "dolmor", 1116],
  ["kralicak-i", "Králický Sněžník", "2144", "kralicak", 620],
  ["kralicak-ii", "Králický Sněžník", "2158", "kralicak", 870],
  ["kouty-nad-desnou", "Jeseníky", "2142", "kouty_nd", 1100],
  ["koprivna-spodni-stanice", "Jeseníky", "2120", "koprivna", 700],
  ["koprivna-horni-stanice", "Jeseníky", "2178", "koprivna", 890],
  ["pustevny", "Beskydy", "2121", "pustevny", 1024],
  ["ski-bila", "Beskydy", "2123", "bila", 585],
  ["kohutka", "Javorníky", "2122", "kohutka", 913],
] as const;

const CITY_CAMERA_IDS = new Set(["2127", "2177", "2172", "2182"]);

function expectValidSource(source: ObservationSource): void {
  if (source.provider === "chmi-10m") {
    expect(source.stationId).toMatch(/^0-\d+-\d+-\d+$/);
  } else {
    expect(source.provider).toBe("dwd-poi");
    expect(source.stationId).toMatch(/^\d{5}$/);
  }
}

describe("Catalog", () => {
  it("contains all 48 verified Czech Spots in deterministic region-grouped order", () => {
    expect(CATALOG).toHaveLength(48);
    expect(
      CATALOG.map((spot) => [spot.name, spot.region, spot.elevationMeters]),
    ).toEqual(EXPECTED_SPOTS);
    expect(new Set(CATALOG.map((spot) => spot.id)).size).toBe(CATALOG.length);
  });

  it("defines all 12 Czech mountain and hill regions in West-to-East order and groups the Catalog accordingly", () => {
    expect(ALL_REGIONS).toEqual([
      "Ašsko",
      "Krušné hory",
      "Šumava",
      "Česká Sibiř",
      "Ještědský hřbet",
      "Jizerské hory",
      "Krkonoše",
      "Orlické hory",
      "Králický Sněžník",
      "Jeseníky",
      "Beskydy",
      "Javorníky",
    ]);

    const seen = new Set<Region>();
    let previous: Region | null = null;
    const order: Region[] = [];
    for (const spot of CATALOG) {
      if (spot.region !== previous) {
        expect(seen.has(spot.region)).toBe(false);
        seen.add(spot.region);
        order.push(spot.region);
        previous = spot.region;
      }
    }
    expect(order).toEqual([
      "Ašsko",
      "Krušné hory",
      "Šumava",
      "Česká Sibiř",
      "Ještědský hřbet",
      "Jizerské hory",
      "Krkonoše",
      "Orlické hory",
      "Králický Sněžník",
      "Jeseníky",
      "Beskydy",
      "Javorníky",
    ]);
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

  it("curates every recorded TV Panorama Spot with verified camera metadata and operator", () => {
    for (const [id, region, cameraId, cameraAlias, elevationMeters] of NEW_RECORDED_SPOTS) {
      const spot = CATALOG.find((candidate) => candidate.id === id);
      expect(spot, id).toBeDefined();
      expect(spot?.region).toBe(region);
      expect(spot?.elevationMeters).toBe(elevationMeters);
      expect(spot?.operator?.trim()).toBeTruthy();
      expect(spot?.feed).toEqual({
        feedType: "recorded",
        provider: "holidayinfo",
        cameraId,
        cameraAlias,
      });
      const allSources = [
        ...(spot?.sources.temperature ?? []),
        ...(spot?.sources.wind ?? []),
        ...(spot?.sources.snowDepth ?? []),
      ];
      if (id !== "pustevny") {
        expect(allSources.length, id).toBeGreaterThan(0);
      }
    }
  });

  it("keeps higher-quality live feeds on overlapping Klínovec, Rokytnice, Praděd, and Ramzová resorts without duplication", () => {
    const recordedCameraIds = CATALOG.filter(
      (spot) => spot.feed.feedType === "recorded",
    ).map((spot) => (spot.feed.feedType === "recorded" ? spot.feed.cameraId : ""));
    expect(recordedCameraIds).not.toContain("2103");
    expect(recordedCameraIds).not.toContain("2107");
    expect(recordedCameraIds).not.toContain("2079");
    expect(recordedCameraIds).not.toContain("2124");

    const liveIds = CATALOG.filter((spot) => spot.feed.feedType === "live").map(
      (spot) => spot.id,
    );
    expect(liveIds).toEqual(
      expect.arrayContaining([
        "lysa-hora-rokytnice",
        "klinovec-ptz-jachymovska",
        "klinovec-premostena",
        "praded-vysilac",
        "ramzova-horni-sjezdovka",
      ]),
    );
  });

  it("excludes non-mountain city cameras and static JPEG snapshots", () => {
    for (const spot of CATALOG) {
      expect(spot.name).not.toMatch(/Praha|Hradec Králové|Humpolec|Prostějov/);
      if (spot.feed.feedType === "recorded") {
        expect(CITY_CAMERA_IDS.has(spot.feed.cameraId)).toBe(false);
      }
      if (spot.feed.feedType === "live") {
        expect(spot.feed.url).not.toMatch(/\.(?:jpe?g|png)(?:\?|$)/i);
      }
    }
  });

  it("deliberately omits metrics with no qualifying ADR-0003 ObservationSource", () => {
    const sourceOf = (id: string) => {
      const spot = CATALOG.find((candidate) => candidate.id === id);
      if (!spot) {
        throw new Error(`Missing Spot ${id}`);
      }
      return spot.sources;
    };

    expect(sourceOf("as-vrch-haj").snowDepth).toEqual([]);
    expect(sourceOf("lipno-yetti").snowDepth).toEqual([]);
    expect(sourceOf("moninec-bobovka").snowDepth).toEqual([]);
    expect(sourceOf("moninec-lanovka").snowDepth).toEqual([]);
    expect(sourceOf("jested-skalka").snowDepth).toEqual([]);
    expect(sourceOf("hofmanky").temperature).toEqual([]);
    expect(sourceOf("mala-upa-u-kostela").wind).toEqual([]);
    expect(sourceOf("pustevny").temperature).toEqual([]);
    expect(sourceOf("pustevny").wind).toEqual([]);
    expect(sourceOf("pustevny").snowDepth).toEqual([]);
    expect(sourceOf("kouty-nad-desnou").wind).toEqual([]);
    expect(sourceOf("koprivna-horni-stanice").wind).toEqual([]);
  });
});
