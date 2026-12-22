import type { Catalog, ObservationSource } from "./contracts.js";

const chmi = (stationId: string): ObservationSource => ({
  provider: "chmi-10m",
  stationId,
});

const dwd = (stationId: string): ObservationSource => ({
  provider: "dwd-poi",
  stationId,
});

/**
 * Curated Catalog of verified Czech mountain Spots.
 *
 * Order is deterministic and region-grouped West → East for the broadcast tour:
 * Ašsko → Krušné hory → Šumava → Česká Sibiř → Ještědský hřbet → Jizerské hory
 * → Krkonoše → Orlické hory → Králický Sněžník → Jeseníky → Beskydy → Javorníky.
 *
 * Overlap curation: live HLS Klínovec (2560×1440 / 1920×1080), Rokytnice
 * (Lysá hora 4K), Praděd (1080p/25fps ~2.1 Mbps) and Ramzová (1080p/15fps
 * ~960 kbps) feeds are higher quality than the periodic 1080p ~687 kbps
 * recorded Holidayinfo cameras 2107, 2103, 2124 and 2079, so those recorded
 * duplicates are intentionally omitted.
 *
 * Each Spot defines:
 * - `coordinates` (`{ lat, lon }`) and `elevationMeters`: verified location used to audit proximity/elevation guardrails (ADR-0003).
 * - `feed`: live HLS `.m3u8` stream URL or recorded Holidayinfo camera metadata
 *   resolved on demand to a fresh direct MP4 clip URL by `/api/feed/:spotId`.
 * - `sources`: per-metric (`temperature`, `wind`, `snowDepth`) ordered list of `ObservationSource` bindings
 *   tried sequentially (primary → backup) at runtime; an empty list `[]` deliberately omits that metric.
 *
 * Manual upstream inspection examples (how the Worker fetches raw data):
 * - `chmi-10m` (ČHMÚ 10-minute JSON, Czech local date `YYYYMMDD`, elements `T`, `F`/`Fprum`, `SCEa`):
 *   https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11640-20261221.json
 * - `dwd-poi` (DWD Open Data hourly CSV, columns `dry_bulb_temperature_at_2_meter_above_ground`,
 *   `mean_wind_speed_during last_10_min_at_10_meters_above_ground` [km/h → m/s], `total_snow_depth` [cm]):
 *   https://opendata.dwd.de/weather/weather_reports/poi/10578-BEOB.csv
 *
 * Audit existing Spots or find sources for a new Spot:
 *   pnpm audit:sources
 *   pnpm audit:sources --lat 50.7360 --lon 15.7397 --elev 1603 --name "Sněžka"
 */
export const CATALOG: Catalog = [
  {
    id: "as-vrch-haj",
    name: "Aš – vrch Háj",
    region: "Ašsko",
    coordinates: { lat: 50.2225, lon: 12.1902 },
    elevationMeters: 750,
    operator: "Město Aš",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2171",
      cameraAlias: "mestoas",
    },
    sources: {
      temperature: [chmi("0-203-0-11401")],
      wind: [chmi("0-203-0-11401")],
      snowDepth: [],
    },
  },
  {
    id: "bozi-dar-novako",
    name: "Boží Dar – Novako",
    region: "Krušné hory",
    coordinates: { lat: 50.4134, lon: 12.9253 },
    elevationMeters: 1028,
    operator: "Skiareál Novako",
    feed: {
      url: "https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [],
      wind: [dwd("10578"), chmi("0-203-0-11420")],
      snowDepth: [],
    },
  },
  {
    id: "plesivec",
    name: "Plešivec",
    region: "Krušné hory",
    coordinates: { lat: 50.3683333, lon: 12.8177778 },
    elevationMeters: 1020,
    operator: "Skiareál Plešivec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2129",
      cameraAlias: "plesivec",
    },
    sources: {
      temperature: [chmi("0-203-0-11301106001")],
      wind: [dwd("10574"), dwd("10578"), chmi("0-203-0-11420")],
      snowDepth: [chmi("0-203-0-11302058001"), chmi("0-203-0-11301106001")],
    },
  },
  {
    id: "klinovec-ptz-jachymovska",
    name: "Klínovec – PTZ Jáchymovská",
    region: "Krušné hory",
    coordinates: { lat: 50.3962, lon: 12.968 },
    elevationMeters: 1244,
    operator: "Skiareál Klínovec",
    feed: {
      url: "https://stream.mycrony.cz/webcam/klinovec_ptz4_jach.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11420"), dwd("10578")],
      wind: [chmi("0-203-0-11420"), dwd("10578")],
      snowDepth: [dwd("10578")],
    },
  },
  {
    id: "klinovec-premostena",
    name: "Klínovec – Přemostěná",
    region: "Krušné hory",
    coordinates: { lat: 50.3958, lon: 12.9694 },
    elevationMeters: 1200,
    operator: "Skiareál Klínovec",
    feed: {
      url: "https://stream.mycrony.cz/webcam/premostena.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11420"), dwd("10578")],
      wind: [chmi("0-203-0-11420"), dwd("10578")],
      snowDepth: [dwd("10578")],
    },
  },
  {
    id: "kliny",
    name: "Sport areál Klíny",
    region: "Krušné hory",
    coordinates: { lat: 50.6304, lon: 13.5697 },
    elevationMeters: 750,
    operator: "Sport areál Klíny",
    feed: {
      url: "https://kliny.e.smartcams.cz/smartcam-kliny/2.smil/playlist.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11432")],
      wind: [chmi("0-203-0-11432"), dwd("10582")],
      snowDepth: [chmi("0-203-0-11401020001")],
    },
  },
  {
    id: "zadov-kobyla",
    name: "Zadov – Kobyla",
    region: "Šumava",
    coordinates: { lat: 49.0663, lon: 13.6307 },
    elevationMeters: 1099,
    operator: "Lyžařský areál Zadov",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2106",
      cameraAlias: "zadov",
    },
    sources: {
      temperature: [chmi("0-20000-0-11457"), chmi("0-203-0-11494")],
      wind: [chmi("0-20000-0-11457")],
      snowDepth: [chmi("0-203-0-11494"), chmi("0-203-0-10802004001")],
    },
  },
  {
    id: "lipno-yetti",
    name: "Lipno – Yetti",
    region: "Šumava",
    coordinates: { lat: 48.63932, lon: 14.22932 },
    elevationMeters: 760,
    operator: "Skiareál Lipno",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2115",
      cameraAlias: "kramolin",
    },
    sources: {
      temperature: [chmi("0-203-0-11547")],
      wind: [chmi("0-203-0-11547"), chmi("0-203-0-11549")],
      snowDepth: [],
    },
  },
  {
    id: "lipno-jezerni",
    name: "Lipno – Jezerní",
    region: "Šumava",
    coordinates: { lat: 48.63932, lon: 14.22932 },
    elevationMeters: 740,
    operator: "Skiareál Lipno",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2176",
      cameraAlias: "kramolin",
    },
    sources: {
      temperature: [chmi("0-203-0-11547")],
      wind: [chmi("0-203-0-11547"), chmi("0-203-0-11549")],
      snowDepth: [chmi("0-203-0-11549")],
    },
  },
  {
    id: "moninec-bobovka",
    name: "Monínec – Bobovka",
    region: "Česká Sibiř",
    coordinates: { lat: 49.54387, lon: 14.51638 },
    elevationMeters: 600,
    operator: "Nahoru Resort Monínec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2074",
      cameraAlias: "moninec",
    },
    sources: {
      temperature: [chmi("0-203-0-11528")],
      wind: [chmi("0-203-0-11528"), chmi("0-203-0-11581")],
      snowDepth: [],
    },
  },
  {
    id: "moninec-lanovka",
    name: "Monínec – Lanovka",
    region: "Česká Sibiř",
    coordinates: { lat: 49.54387, lon: 14.51638 },
    elevationMeters: 515,
    operator: "Nahoru Resort Monínec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2185",
      cameraAlias: "moninec",
    },
    sources: {
      temperature: [chmi("0-203-0-11528")],
      wind: [chmi("0-203-0-11528"), chmi("0-203-0-11581"), chmi("0-203-0-11526")],
      snowDepth: [],
    },
  },
  {
    id: "jested-skalka",
    name: "Ještěd – Skalka",
    region: "Ještědský hřbet",
    coordinates: { lat: 50.7333, lon: 14.9722 },
    elevationMeters: 892,
    operator: "Skiareál Ještěd",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2101",
      cameraAlias: "jested",
    },
    sources: {
      temperature: [chmi("0-203-0-11602")],
      wind: [chmi("0-203-0-11602")],
      snowDepth: [],
    },
  },
  {
    id: "tanvaldsky-spicak-i",
    name: "Tanvaldský Špičák I – spodní stanice",
    region: "Jizerské hory",
    coordinates: { lat: 50.7531, lon: 15.2819 },
    elevationMeters: 550,
    operator: "Ski areál Tanvaldský Špičák",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2184",
      cameraAlias: "tspicak",
    },
    sources: {
      temperature: [chmi("0-203-0-11606")],
      wind: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      snowDepth: [chmi("0-203-0-10501060001"), chmi("0-203-0-11606")],
    },
  },
  {
    id: "tanvaldsky-spicak-ii",
    name: "Tanvaldský Špičák II – spodní stanice",
    region: "Jizerské hory",
    coordinates: { lat: 50.7531, lon: 15.2819 },
    elevationMeters: 605,
    operator: "Ski areál Tanvaldský Špičák",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2102",
      cameraAlias: "tspicak",
    },
    sources: {
      temperature: [chmi("0-203-0-11606")],
      wind: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      snowDepth: [chmi("0-203-0-10501060001"), chmi("0-203-0-11606")],
    },
  },
  {
    id: "paseky-nad-jizerou-lanovka",
    name: "Paseky nad Jizerou – Lanovka",
    region: "Krkonoše",
    coordinates: { lat: 50.7392, lon: 15.3937 },
    elevationMeters: 740,
    operator: "NETAIR, s.r.o.",
    feed: {
      url: "https://cams-1.netair.net/paseky-nad-jizerou-vlek-lanovka/index.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      wind: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      snowDepth: [chmi("0-203-0-10501066001"), chmi("0-203-0-11606")],
    },
  },
  {
    id: "vysoke-nad-jizerou-sachty",
    name: "Vysoké n. J. – Šachty",
    region: "Krkonoše",
    coordinates: { lat: 50.6864, lon: 15.401 },
    elevationMeters: 660,
    operator: "NETAIR, s.r.o.",
    feed: {
      url: "https://cams-1.netair.net/skiareal-sachty-petruskovy-vrchy/index.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      wind: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      snowDepth: [chmi("0-203-0-10501078001"), chmi("0-203-0-11606")],
    },
  },
  {
    id: "harrachov",
    name: "Harrachov",
    region: "Krkonoše",
    coordinates: { lat: 50.77297, lon: 15.42594 },
    elevationMeters: 715,
    operator: "Sportovní areál Harrachov",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2138",
      cameraAlias: "harr",
    },
    sources: {
      temperature: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      wind: [chmi("0-203-0-11606"), chmi("0-203-0-11605")],
      snowDepth: [chmi("0-203-0-11606"), chmi("0-203-0-10501078001")],
    },
  },
  {
    id: "lysa-hora-rokytnice",
    name: "Lysá hora (Rokytnice n. J.)",
    region: "Krkonoše",
    coordinates: { lat: 50.7539, lon: 15.5097 },
    elevationMeters: 1312,
    operator: "NETAIR, s.r.o.",
    feed: {
      url: "https://cams-1.netair.net/nhr-rokytnice-nad-jizerou-lysa-hora/index.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
      wind: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
      snowDepth: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
    },
  },
  {
    id: "dvoracky-panorama",
    name: "Dvoračky Panorama",
    region: "Krkonoše",
    coordinates: { lat: 50.747, lon: 15.5119 },
    elevationMeters: 1140,
    operator: "NETAIR, s.r.o.",
    feed: {
      url: "https://cams-1.netair.net/dvoracky-panorama/index.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-10501021001"), chmi("0-203-0-10102002001")],
      wind: [chmi("0-203-0-11640")],
      snowDepth: [chmi("0-203-0-10501021001"), chmi("0-203-0-10102002001")],
    },
  },
  {
    id: "benecko",
    name: "Benecko",
    region: "Krkonoše",
    coordinates: { lat: 50.6598, lon: 15.5422 },
    elevationMeters: 865,
    operator: "Skiareál Benecko",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2175",
      cameraAlias: "benecko",
    },
    sources: {
      temperature: [chmi("0-203-0-10101019002"), chmi("0-20000-0-11643")],
      wind: [chmi("0-20000-0-11643"), chmi("0-203-0-11606")],
      snowDepth: [chmi("0-203-0-10101019002"), chmi("0-203-0-10102001101")],
    },
  },
  {
    id: "spindleruv-mlyn-medvedin",
    name: "Špindlerův Mlýn – Medvědín",
    region: "Krkonoše",
    coordinates: { lat: 50.7297, lon: 15.5725 },
    elevationMeters: 1235,
    operator: "Skiareál Špindlerův Mlýn",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2113",
      cameraAlias: "medvedin",
    },
    sources: {
      temperature: [chmi("0-203-0-10102002001"), chmi("0-203-0-11640")],
      wind: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
      snowDepth: [chmi("0-203-0-10102002001"), chmi("0-203-0-11640")],
    },
  },
  {
    id: "spindleruv-mlyn-svaty-petr",
    name: "Špindlerův Mlýn – Svatý Petr",
    region: "Krkonoše",
    coordinates: { lat: 50.7194281, lon: 15.6127208 },
    elevationMeters: 720,
    operator: "Skiareál Špindlerův Mlýn",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2104",
      cameraAlias: "svpetr",
    },
    sources: {
      temperature: [chmi("0-20000-0-11643")],
      wind: [chmi("0-20000-0-11643"), chmi("0-203-0-11606")],
      snowDepth: [chmi("0-203-0-10501078001"), chmi("0-203-0-10101019002")],
    },
  },
  {
    id: "cerny-dul-lanovka",
    name: "Černý Důl – Lanovka",
    region: "Krkonoše",
    coordinates: { lat: 50.6351, lon: 15.7096 },
    elevationMeters: 680,
    operator: "NETAIR, s.r.o.",
    feed: {
      url: "https://cams-1.netair.net/cerny-dul-lanovka/index.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-10102027001"), chmi("0-20000-0-11643")],
      wind: [chmi("0-203-0-10102027001"), chmi("0-20000-0-11643")],
      snowDepth: [chmi("0-203-0-10102027001")],
    },
  },
  {
    id: "pec-pod-snezkou-zahradky",
    name: "Pec pod Sněžkou – Zahrádky",
    region: "Krkonoše",
    coordinates: { lat: 50.6853, lon: 15.7339 },
    elevationMeters: 900,
    operator: "SkiResort Černá hora – Pec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2105",
      cameraAlias: "pec",
    },
    sources: {
      temperature: [chmi("0-203-0-10101019002"), chmi("0-20000-0-11643")],
      wind: [chmi("0-20000-0-11643")],
      snowDepth: [chmi("0-203-0-10101019002"), chmi("0-203-0-10102001101")],
    },
  },
  {
    id: "pec-pod-snezkou-i",
    name: "Pec pod Sněžkou I.",
    region: "Krkonoše",
    coordinates: { lat: 50.6853, lon: 15.7339 },
    elevationMeters: 1200,
    operator: "SkiResort Černá hora – Pec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2150",
      cameraAlias: "pec",
    },
    sources: {
      temperature: [chmi("0-203-0-10102002001")],
      wind: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
      snowDepth: [chmi("0-203-0-10102002001"), chmi("0-203-0-10102004001")],
    },
  },
  {
    id: "pec-pod-snezkou-ii",
    name: "Pec pod Sněžkou II.",
    region: "Krkonoše",
    coordinates: { lat: 50.6853, lon: 15.7339 },
    elevationMeters: 800,
    operator: "SkiResort Černá hora – Pec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2168",
      cameraAlias: "pec",
    },
    sources: {
      temperature: [chmi("0-20000-0-11643"), chmi("0-203-0-10101019002")],
      wind: [chmi("0-20000-0-11643"), chmi("0-203-0-10102027001")],
      snowDepth: [chmi("0-203-0-10101019002"), chmi("0-203-0-10102001101")],
    },
  },
  {
    id: "snezka-horni-stanice",
    name: "Sněžka – horní stanice",
    region: "Krkonoše",
    coordinates: { lat: 50.7353, lon: 15.7403 },
    elevationMeters: 1603,
    operator: "Lanová dráha Sněžka, a.s.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2187",
      cameraAlias: "ldsnezka",
    },
    // ADR-0003 audit (2026-12-22): Poštovna (0-20000-0-11653) at +0.1 km / -1 m
    // covers temperature and wind; Luční bouda (0-203-0-11633) at 3 km / -190 m
    // is the only qualifying fresh snow-depth source (borderline <= 200 m).
    sources: {
      temperature: [chmi("0-20000-0-11653")],
      wind: [chmi("0-20000-0-11653"), chmi("0-203-0-11633")],
      snowDepth: [chmi("0-203-0-11633")],
    },
  },
  {
    id: "cerna-hora",
    name: "Černá hora",
    region: "Krkonoše",
    coordinates: { lat: 50.6489, lon: 15.7522 },
    elevationMeters: 1260,
    operator: "SkiResort Černá hora – Pec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2116",
      cameraAlias: "chora",
    },
    sources: {
      temperature: [chmi("0-203-0-10102002001")],
      wind: [chmi("0-203-0-11640"), chmi("0-203-0-11633")],
      snowDepth: [chmi("0-203-0-10102004001"), chmi("0-203-0-10102002001")],
    },
  },
  {
    id: "hofmanky",
    name: "Hofmanky",
    region: "Krkonoše",
    coordinates: { lat: 50.6489, lon: 15.7522 },
    elevationMeters: 1050,
    operator: "SkiResort Černá hora – Pec",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2137",
      cameraAlias: "chora",
    },
    sources: {
      temperature: [],
      wind: [chmi("0-20000-0-11643")],
      snowDepth: [chmi("0-203-0-10102001101"), chmi("0-203-0-10101019002")],
    },
  },
  {
    id: "mala-upa-u-kostela",
    name: "Malá Úpa – U Kostela",
    region: "Krkonoše",
    coordinates: { lat: 50.7297, lon: 15.8269 },
    elevationMeters: 1160,
    operator: "SKiMU a.s.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2012",
      cameraAlias: "mupa",
    },
    sources: {
      temperature: [chmi("0-203-0-10102002001")],
      wind: [],
      snowDepth: [chmi("0-203-0-10102002001"), chmi("0-203-0-10102004001")],
    },
  },
  {
    id: "mlade-buky",
    name: "Mladé Buky",
    region: "Krkonoše",
    coordinates: { lat: 50.5967, lon: 15.8481 },
    elevationMeters: 600,
    operator: "Areál Mladé Buky",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2084",
      cameraAlias: "mbuky",
    },
    sources: {
      temperature: [chmi("0-203-0-10102027001"), chmi("0-203-0-11637")],
      wind: [chmi("0-203-0-10102027001"), chmi("0-203-0-11637")],
      snowDepth: [chmi("0-203-0-10102027001"), chmi("0-203-0-11637")],
    },
  },
  {
    id: "destne-v-orlickych-horach",
    name: "Deštné v Orlických horách",
    region: "Orlické hory",
    coordinates: { lat: 50.2931, lon: 16.3714 },
    elevationMeters: 740,
    operator: "Skicentrum Deštné v Orlických horách",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2117",
      cameraAlias: "destne_voh",
    },
    sources: {
      temperature: [chmi("0-20000-0-11669"), chmi("0-203-0-11674")],
      wind: [chmi("0-20000-0-11669"), chmi("0-203-0-11674")],
      snowDepth: [chmi("0-203-0-11674"), chmi("0-203-0-10201001001")],
    },
  },
  {
    id: "ricky-v-orlickych-horach",
    name: "Říčky v Orlických horách",
    region: "Orlické hory",
    coordinates: { lat: 50.2092, lon: 16.4524 },
    elevationMeters: 752,
    operator: "Ski centrum Říčky v Orlických horách",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2141",
      cameraAlias: "ricky_voh",
    },
    sources: {
      temperature: [chmi("0-203-0-10201001001"), chmi("0-203-0-11674")],
      wind: [chmi("0-20000-0-11669"), chmi("0-203-0-11674")],
      snowDepth: [chmi("0-203-0-10201001001"), chmi("0-203-0-10201037002")],
    },
  },
  {
    id: "bukova-hora",
    name: "Horský resort Buková hora",
    region: "Orlické hory",
    coordinates: { lat: 50.02, lon: 16.685 },
    elevationMeters: 958,
    operator: "Horský resort Buková hora",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2118",
      cameraAlias: "cervena_voda",
    },
    sources: {
      temperature: [chmi("0-203-0-10202014002")],
      wind: [chmi("0-203-0-41001001001")],
      snowDepth: [chmi("0-203-0-10202014002")],
    },
  },
  {
    id: "dolni-morava-slamnik",
    name: "Dolní Morava – Slamník",
    region: "Králický Sněžník",
    coordinates: { lat: 50.1238, lon: 16.7928 },
    elevationMeters: 1116,
    operator: "Horský resort Dolní Morava",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2119",
      cameraAlias: "dolmor",
    },
    sources: {
      temperature: [chmi("0-203-0-41001001001"), chmi("0-203-0-10202014002")],
      wind: [chmi("0-203-0-41001001001")],
      snowDepth: [chmi("0-203-0-41001001001"), chmi("0-203-0-10202014002")],
    },
  },
  {
    id: "kralicak-i",
    name: "Kraličák I",
    region: "Králický Sněžník",
    coordinates: { lat: 50.16114, lon: 16.90224 },
    elevationMeters: 620,
    operator: "KRALIČÁK, s.r.o.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2144",
      cameraAlias: "kralicak",
    },
    sources: {
      temperature: [chmi("0-203-0-10202005001")],
      wind: [chmi("0-203-0-10202005001")],
      snowDepth: [chmi("0-203-0-41001034001")],
    },
  },
  {
    id: "kralicak-ii",
    name: "Kraličák II",
    region: "Králický Sněžník",
    coordinates: { lat: 50.16114, lon: 16.90224 },
    elevationMeters: 870,
    operator: "KRALIČÁK, s.r.o.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2158",
      cameraAlias: "kralicak",
    },
    sources: {
      temperature: [chmi("0-203-0-41001017002"), chmi("0-203-0-11704")],
      wind: [chmi("0-203-0-41001001001")],
      snowDepth: [chmi("0-203-0-41001017002")],
    },
  },
  {
    id: "ramzova-horni-sjezdovka",
    name: "Ramzová – Horní sjezdovka",
    region: "Jeseníky",
    coordinates: { lat: 50.1971, lon: 17.0648 },
    elevationMeters: 850,
    operator: "WebCamLive.cz",
    feed: {
      url: "https://media.webcamlive.cz/webcamlive/streams/cam131.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-41001017002")],
      wind: [],
      snowDepth: [chmi("0-203-0-41001017002"), chmi("0-203-0-41001061001")],
    },
  },
  {
    id: "kouty-nad-desnou",
    name: "Kouty nad Desnou",
    region: "Jeseníky",
    coordinates: { lat: 50.0886522, lon: 17.1160778 },
    elevationMeters: 1100,
    operator: "Ski areál Kouty nad Desnou",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2142",
      cameraAlias: "kouty_nd",
    },
    sources: {
      temperature: [chmi("0-203-0-20202012001"), chmi("0-203-0-20202006001")],
      wind: [],
      snowDepth: [chmi("0-203-0-20404066002"), chmi("0-203-0-20202012001")],
    },
  },
  {
    id: "cervenehorske-sedlo-modra",
    name: "Červenohorské sedlo – Modrá",
    region: "Jeseníky",
    coordinates: { lat: 50.125, lon: 17.1547 },
    elevationMeters: 1013,
    operator: "WebCamLive.cz",
    feed: {
      url: "https://media.webcamlive.cz/webcamlive/streams/cam815.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-20202006001"), chmi("0-203-0-41001017002")],
      wind: [],
      snowDepth: [chmi("0-203-0-20404066002"), chmi("0-203-0-20202006001")],
    },
  },
  {
    id: "filipovice-horni-stanice",
    name: "Skipark Filipovice – Horní st.",
    region: "Jeseníky",
    coordinates: { lat: 50.1547, lon: 17.1676 },
    elevationMeters: 840,
    operator: "WebCamLive.cz",
    feed: {
      url: "https://media.webcamlive.cz/webcamlive/streams/cam911.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11733"), chmi("0-203-0-20202006001")],
      wind: [],
      snowDepth: [chmi("0-203-0-41001061001"), chmi("0-203-0-20404066002")],
    },
  },
  {
    id: "praded-vysilac",
    name: "Praděd – Vysílač",
    region: "Jeseníky",
    coordinates: { lat: 50.0832, lon: 17.2309 },
    elevationMeters: 1491,
    operator: "WebCamLive.cz",
    feed: {
      url: "https://media.webcamlive.cz/webcamlive/streams/cam547.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-11735"), chmi("0-203-0-20201004002")],
      wind: [chmi("0-203-0-11735")],
      snowDepth: [chmi("0-203-0-20201004002")],
    },
  },
  {
    id: "koprivna-spodni-stanice",
    name: "Kopřivná – spodní stanice",
    region: "Jeseníky",
    coordinates: { lat: 50.0344681, lon: 17.3070942 },
    elevationMeters: 700,
    operator: "SKIAREÁL KOPŘIVNÁ",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2120",
      cameraAlias: "koprivna",
    },
    sources: {
      temperature: [chmi("0-203-0-11733"), chmi("0-203-0-11736")],
      wind: [chmi("0-203-0-11736"), chmi("0-203-0-11737")],
      snowDepth: [chmi("0-203-0-41001061001"), chmi("0-203-0-11736")],
    },
  },
  {
    id: "koprivna-horni-stanice",
    name: "Kopřivná – horní stanice",
    region: "Jeseníky",
    coordinates: { lat: 50.0344681, lon: 17.3070942 },
    elevationMeters: 890,
    operator: "SKIAREÁL KOPŘIVNÁ",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2178",
      cameraAlias: "koprivna",
    },
    sources: {
      temperature: [chmi("0-203-0-20202006001"), chmi("0-203-0-11733")],
      wind: [],
      snowDepth: [chmi("0-203-0-20202006001"), chmi("0-203-0-41001061001")],
    },
  },
  {
    id: "karolinka-ptz",
    name: "Skiareál Karolinka – PTZ",
    region: "Beskydy",
    coordinates: { lat: 49.3513, lon: 18.2401 },
    elevationMeters: 550,
    operator: "WebCamLive.cz",
    feed: {
      url: "https://media.webcamlive.cz/webcamlive/streams/cam48.m3u8",
      feedType: "live",
    },
    sources: {
      temperature: [chmi("0-203-0-41101014001"), chmi("0-203-0-11794")],
      wind: [chmi("0-203-0-11794"), chmi("0-203-0-41101042002")],
      snowDepth: [chmi("0-203-0-41101014001"), chmi("0-203-0-11794")],
    },
  },
  {
    id: "pustevny",
    name: "Pustevny",
    region: "Beskydy",
    coordinates: { lat: 49.4898, lon: 18.264 },
    elevationMeters: 1024,
    operator: "Lyžařské středisko Pustevny",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2121",
      cameraAlias: "pustevny",
    },
    sources: {
      temperature: [],
      wind: [],
      snowDepth: [],
    },
  },
  {
    id: "ski-bila",
    name: "Ski Bílá",
    region: "Beskydy",
    coordinates: { lat: 49.433, lon: 18.4595 },
    elevationMeters: 585,
    operator: "SKI Bílá Služby s.r.o.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2123",
      cameraAlias: "bila",
    },
    sources: {
      temperature: [chmi("0-203-0-20301006002"), chmi("0-203-0-11794")],
      wind: [chmi("0-203-0-11794"), chmi("0-203-0-11793")],
      snowDepth: [chmi("0-203-0-20301006002"), chmi("0-203-0-11794")],
    },
  },
  {
    id: "kohutka",
    name: "Kohútka",
    region: "Javorníky",
    coordinates: { lat: 49.2904, lon: 18.2246 },
    elevationMeters: 913,
    operator: "SKI CENTRUM KOHÚTKA, a.s.",
    feed: {
      feedType: "recorded",
      provider: "holidayinfo",
      cameraId: "2122",
      cameraAlias: "kohutka",
    },
    sources: {
      temperature: [chmi("0-203-0-41101024001")],
      wind: [chmi("0-203-0-11793")],
      snowDepth: [chmi("0-203-0-41101024001")],
    },
  },
];
