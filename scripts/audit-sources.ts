import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { CATALOG } from "../src/catalog.ts";
import { chmiDataUrl, pragueDateStamp, previousDateStamp } from "../src/api/chmi.ts";

export type MetricName = "temperature" | "wind" | "snowDepth";
export type ProviderKind = "chmi-10m" | "chmi-daily" | "dwd-poi" | "imgw-meteo" | "imgw-synop";

export interface Coordinates {
  lat: number;
  lon: number;
}

export interface AuditSpotInput {
  id: string;
  name: string;
  region?: string;
  coordinates: Coordinates;
  elevationMeters: number;
  currentBindings?: Partial<Record<MetricName, readonly string[]>>;
}

interface Guardrail {
  maxDistanceKm: number;
  maxElevationDeltaM: number;
  borderlineElevationDeltaM?: number;
  maxAgeMs: number;
}

const GUARDRAILS: Readonly<Record<MetricName, Guardrail>> = {
  temperature: {
    maxDistanceKm: 15,
    maxElevationDeltaM: 150,
    maxAgeMs: 2 * 60 * 60_000,
  },
  wind: {
    maxDistanceKm: 20,
    maxElevationDeltaM: 250,
    maxAgeMs: 2 * 60 * 60_000,
  },
  snowDepth: {
    maxDistanceKm: 15,
    maxElevationDeltaM: 200,
    borderlineElevationDeltaM: 150,
    maxAgeMs: 24 * 60 * 60_000,
  },
};

const CHMI_META_BASE = "https://opendata.chmi.cz/meteorology/climate/now/metadata";
const CHMI_DAILY_BASE = "https://opendata.chmi.cz/meteorology/climate/recent/data/daily";
const DWD_STATION_LIST_URL =
  "https://opendata.dwd.de/weather/weather_reports/stationlist_synoptic_germany.csv";
const DWD_POI_BASE = "https://opendata.dwd.de/weather/weather_reports/poi";
const IMGW_METEO_URL = "https://danepubliczne.imgw.pl/api/data/meteo";
const IMGW_SYNOP_URL = "https://danepubliczne.imgw.pl/api/data/synop";

const IMGW_SYNOP_STATIONS: Readonly<
  Record<string, { name: string; lat: number; lon: number; elevationMeters: number }>
> = {
  "12500": { name: "Jelenia Góra", lat: 50.9003, lon: 15.7886, elevationMeters: 342 },
  "12510": { name: "Śnieżka", lat: 50.7361, lon: 15.7397, elevationMeters: 1603 },
  "12520": { name: "Kłodzko", lat: 50.4369, lon: 16.6139, elevationMeters: 356 },
  "12530": { name: "Opole", lat: 50.6269, lon: 17.9689, elevationMeters: 163 },
  "12540": { name: "Racibórz", lat: 50.0608, lon: 18.1908, elevationMeters: 205 },
  "12560": { name: "Katowice", lat: 50.2406, lon: 19.0328, elevationMeters: 278 },
  "12600": { name: "Bielsko-Biała", lat: 49.8069, lon: 19.0008, elevationMeters: 398 },
};

interface StationCatalogEntry {
  provider: ProviderKind;
  stationId: string;
  name: string;
  lat: number;
  lon: number;
  elevationMeters: number;
  advertisedMetrics: ReadonlySet<MetricName>;
}

interface MetricReading {
  value: number;
  observedAtMs: number;
  trailingEmpty?: boolean;
}

interface LiveStationSample {
  ok: boolean;
  error?: string;
  readings: Partial<Record<MetricName, MetricReading>>;
}

export interface RankedCandidate {
  provider: ProviderKind;
  stationId: string;
  name: string;
  distanceKm: number;
  elevationMeters: number;
  elevationDeltaM: number;
  reading?: MetricReading;
  ageMinutes?: number;
  flags: string[];
  qualifies: boolean;
  score: number;
}

export interface SpotAuditReport {
  spot: AuditSpotInput;
  metrics: Record<MetricName, RankedCandidate[]>;
  currentBindingFlags: Record<MetricName, string[]>;
}

const REQUEST_TIMEOUT_MS = 12_000;
const CANDIDATE_PREFILTER_KM = 35;

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

async function fetchText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const text = await fetchText(url);
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractChmiRows(payload: unknown): unknown[][] {
  const root = asRecord(payload);
  const data = root === null ? null : asRecord(root["data"]);
  const collection = data === null ? null : asRecord(data["data"]);
  const values = collection === null ? null : collection["values"];
  if (!Array.isArray(values)) {
    return [];
  }
  return values.filter((row): row is unknown[] => Array.isArray(row));
}

function toFinite(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim().replace(",", ".");
    if (trimmed === "" || trimmed === "---") {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function collectChmiAdvertisedMetrics(
  meta2: unknown,
): Map<string, Set<MetricName>> {
  const metricsByStation = new Map<string, Set<MetricName>>();
  for (const row of extractChmiRows(meta2)) {
    const obsType = row[0];
    const wsi = row[1];
    const element = row[2];
    if (obsType !== "10M" || typeof wsi !== "string" || typeof element !== "string") {
      continue;
    }
    const set = metricsByStation.get(wsi) ?? new Set<MetricName>();
    metricsByStation.set(wsi, set);
    if (element === "T") set.add("temperature");
    if (element === "F" || element === "Fprum") set.add("wind");
    if (element === "SCEa") set.add("snowDepth");
  }
  return metricsByStation;
}

async function loadChmiCatalog(dateStamp: string): Promise<StationCatalogEntry[]> {
  const prevStamp = previousDateStamp(dateStamp);
  const meta1 =
    (await fetchJson(`${CHMI_META_BASE}/meta1-${dateStamp}.json`)) ??
    (await fetchJson(`${CHMI_META_BASE}/meta1-${prevStamp}.json`));
  const meta2 =
    (await fetchJson(`${CHMI_META_BASE}/meta2-${dateStamp}.json`)) ??
    (await fetchJson(`${CHMI_META_BASE}/meta2-${prevStamp}.json`));

  const metricsByStation = collectChmiAdvertisedMetrics(meta2);
  const entries: StationCatalogEntry[] = [];
  for (const row of extractChmiRows(meta1)) {
    const wsi = row[0];
    const name = row[2];
    const lon = toFinite(row[3]);
    const lat = toFinite(row[4]);
    const elev = toFinite(row[5]);
    if (
      typeof wsi !== "string" ||
      typeof name !== "string" ||
      lat === null ||
      lon === null ||
      elev === null
    ) {
      continue;
    }
    const advertised10m = metricsByStation.get(wsi);
    if (advertised10m !== undefined && advertised10m.size > 0) {
      entries.push({
        provider: "chmi-10m",
        stationId: wsi,
        name,
        lat,
        lon,
        elevationMeters: elev,
        advertisedMetrics: advertised10m,
      });
    }
    entries.push({
      provider: "chmi-daily",
      stationId: wsi,
      name,
      lat,
      lon,
      elevationMeters: elev,
      advertisedMetrics: new Set<MetricName>(["snowDepth"]),
    });
  }
  return entries;
}

async function loadDwdCatalog(): Promise<StationCatalogEntry[]> {
  const csv = await fetchText(DWD_STATION_LIST_URL);
  if (csv === null) {
    return [];
  }
  const seen = new Set<string>();
  const entries: StationCatalogEntry[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (line.startsWith("#") || line.trim() === "") {
      continue;
    }
    const cols = line.split(";");
    const kennung = cols[2]?.trim();
    const name = cols[3]?.trim();
    const lat = toFinite(cols[7]);
    const lon = toFinite(cols[8]);
    const elev = toFinite(cols[9]);
    if (
      kennung === undefined ||
      kennung === "" ||
      seen.has(kennung) ||
      name === undefined ||
      lat === null ||
      lon === null ||
      elev === null
    ) {
      continue;
    }
    seen.add(kennung);
    const advertised = new Set<MetricName>(["temperature", "wind", "snowDepth"]);
    entries.push({
      provider: "dwd-poi",
      stationId: kennung,
      name,
      lat,
      lon,
      elevationMeters: Math.round(elev),
      advertisedMetrics: advertised,
    });
  }
  return entries;
}

function parseWarsawTimestamp(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.trim() === "") {
    return null;
  }
  // IMGW timestamps are "YYYY-MM-DD HH:MM:SS" in UTC (meteo) or local CET/CEST (synop).
  // Parse ISO UTC as baseline; meteo API reports UTC timestamps.
  const iso = raw.trim().replace(" ", "T") + "Z";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

interface ImgwCache {
  entries: StationCatalogEntry[];
  samples: Map<string, LiveStationSample>;
}

function parseImgwMeteoList(
  payload: unknown,
  entries: StationCatalogEntry[],
  samples: Map<string, LiveStationSample>,
): void {
  if (!Array.isArray(payload)) return;
  for (const item of payload) {
    const rec = asRecord(item);
    if (rec === null) continue;
    const id = rec["kod_stacji"];
    const name = rec["nazwa_stacji"];
    const lat = toFinite(rec["lat"]);
    const lon = toFinite(rec["lon"]);
    const elev = toFinite(rec["wysokosc_npm"]);
    if (
      typeof id !== "string" ||
      typeof name !== "string" ||
      lat === null ||
      lon === null ||
      elev === null
    ) {
      continue;
    }
    const readings: Partial<Record<MetricName, MetricReading>> = {};
    const temp = toFinite(rec["temperatura_powietrza"]);
    const tempMs = parseWarsawTimestamp(rec["temperatura_powietrza_data"]);
    if (temp !== null && tempMs !== null) {
      readings.temperature = { value: temp, observedAtMs: tempMs };
    }
    const wind = toFinite(rec["wiatr_srednia_predkosc"]);
    const windMs = parseWarsawTimestamp(rec["wiatr_srednia_predkosc_data"]);
    if (wind !== null && windMs !== null) {
      readings.wind = { value: wind, observedAtMs: windMs };
    }
    entries.push({
      provider: "imgw-meteo",
      stationId: id,
      name,
      lat,
      lon,
      elevationMeters: Math.round(elev),
      advertisedMetrics: new Set<MetricName>(["temperature", "wind"]),
    });
    samples.set(`imgw-meteo:${id}`, { ok: true, readings });
  }
}

function parseImgwSynopList(
  payload: unknown,
  entries: StationCatalogEntry[],
  samples: Map<string, LiveStationSample>,
): void {
  if (!Array.isArray(payload)) return;
  for (const item of payload) {
    const rec = asRecord(item);
    if (rec === null) continue;
    const id = rec["id_stacji"];
    if (typeof id !== "string") continue;
    const meta = IMGW_SYNOP_STATIONS[id];
    if (meta === undefined) continue;
    const dateStr = rec["data_pomiaru"];
    const hourStr = rec["godzina_pomiaru"];
    const observedAtMs =
      typeof dateStr === "string" && typeof hourStr === "string"
        ? Date.parse(`${dateStr}T${hourStr.padStart(2, "0")}:00:00+01:00`)
        : Number.NaN;
    const readings: Partial<Record<MetricName, MetricReading>> = {};
    if (!Number.isNaN(observedAtMs)) {
      const temp = toFinite(rec["temperatura"]);
      if (temp !== null) readings.temperature = { value: temp, observedAtMs };
      const wind = toFinite(rec["predkosc_wiatru"]);
      if (wind !== null) readings.wind = { value: wind, observedAtMs };
    }
    entries.push({
      provider: "imgw-synop",
      stationId: id,
      name: meta.name,
      lat: meta.lat,
      lon: meta.lon,
      elevationMeters: meta.elevationMeters,
      advertisedMetrics: new Set<MetricName>(["temperature", "wind"]),
    });
    samples.set(`imgw-synop:${id}`, { ok: true, readings });
  }
}

async function loadImgwCatalog(): Promise<ImgwCache> {
  const entries: StationCatalogEntry[] = [];
  const samples = new Map<string, LiveStationSample>();
  const [meteo, synop] = await Promise.all([
    fetchJson(IMGW_METEO_URL),
    fetchJson(IMGW_SYNOP_URL),
  ]);
  parseImgwMeteoList(meteo, entries, samples);
  parseImgwSynopList(synop, entries, samples);
  return { entries, samples };
}

function parseChmiLatestNonEmpty(
  payload: unknown,
  stationId: string,
  elements: readonly string[],
): MetricReading | undefined {
  for (const targetElement of elements) {
    let bestNonEmpty: MetricReading | undefined;
    let latestAnyMs = -Infinity;
    let latestWasEmpty = false;

    for (const row of extractChmiRows(payload)) {
      if (row[0] !== stationId || row[1] !== targetElement) continue;
      const ts = row[2];
      if (typeof ts !== "string") continue;
      const ms = Date.parse(ts);
      if (Number.isNaN(ms)) continue;
      const val = toFinite(row[3]);
      if (ms >= latestAnyMs) {
        latestAnyMs = ms;
        latestWasEmpty = val === null;
      }
      if (val !== null && (bestNonEmpty === undefined || ms > bestNonEmpty.observedAtMs)) {
        bestNonEmpty = { value: val, observedAtMs: ms };
      }
    }
    if (bestNonEmpty !== undefined) {
      return latestWasEmpty ? { ...bestNonEmpty, trailingEmpty: true } : bestNonEmpty;
    }
  }
  return undefined;
}

function parseChmiDailySce(payload: unknown, stationId: string): MetricReading | undefined {
  let best: MetricReading | undefined;
  for (const row of extractChmiRows(payload)) {
    if (row[0] !== stationId || row[1] !== "SCE") continue;
    const ts = row[3];
    if (typeof ts !== "string") continue;
    const ms = Date.parse(ts);
    if (Number.isNaN(ms)) continue;
    const val = toFinite(row[4]);
    if (val !== null && (best === undefined || ms > best.observedAtMs)) {
      best = { value: val, observedAtMs: ms };
    }
  }
  return best;
}

function parseDwdRowTimestamp(cols: readonly string[]): number | null {
  const datePart = cols[0]?.trim();
  const timePart = cols[1]?.trim();
  if (datePart === undefined || timePart === undefined) return null;
  const match = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(datePart);
  const dd = match?.[1];
  const mm = match?.[2];
  const yy = match?.[3];
  if (dd === undefined || mm === undefined || yy === undefined) return null;
  const ms = Date.parse(`20${yy}-${mm}-${dd}T${timePart}:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

function readDwdCell(cols: readonly string[], idx: number): number | null {
  return idx >= 0 ? toFinite(cols[idx]) : null;
}

function parseDwdPoiCsv(csv: string): Partial<Record<MetricName, MetricReading>> {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 4) return {};
  const header = (lines[0] ?? "").split(";");
  const tempIdx = header.indexOf("dry_bulb_temperature_at_2_meter_above_ground");
  const windIdx = header.indexOf(
    "mean_wind_speed_during last_10_min_at_10_meters_above_ground",
  );
  const snowIdx = header.indexOf("total_snow_depth");

  const readings: Partial<Record<MetricName, MetricReading>> = {};
  for (let i = 3; i < lines.length; i++) {
    const cols = (lines[i] ?? "").split(";");
    const observedAtMs = parseDwdRowTimestamp(cols);
    if (observedAtMs === null) continue;

    if (readings.temperature === undefined) {
      const val = readDwdCell(cols, tempIdx);
      if (val !== null) readings.temperature = { value: val, observedAtMs };
    }
    if (readings.wind === undefined) {
      const kmh = readDwdCell(cols, windIdx);
      if (kmh !== null) {
        readings.wind = { value: Math.round((kmh / 3.6) * 10) / 10, observedAtMs };
      }
    }
    if (readings.snowDepth === undefined) {
      const val = readDwdCell(cols, snowIdx);
      if (val !== null) readings.snowDepth = { value: val, observedAtMs };
    }
  }
  return readings;
}

class LiveSampleFetcher {
  private readonly cache = new Map<string, Promise<LiveStationSample>>();
  private readonly dateStamp: string;
  private readonly monthStamp: string;

  constructor(
    nowMs: number,
    preloaded: ReadonlyMap<string, LiveStationSample>,
  ) {
    this.dateStamp = pragueDateStamp(nowMs);
    this.monthStamp = this.dateStamp.slice(0, 6);
    for (const [key, sample] of preloaded) {
      this.cache.set(key, Promise.resolve(sample));
    }
  }

  get(provider: ProviderKind, stationId: string): Promise<LiveStationSample> {
    const key = `${provider}:${stationId}`;
    const existing = this.cache.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const promise = this.fetchUncached(provider, stationId);
    this.cache.set(key, promise);
    return promise;
  }

  private async fetchUncached(
    provider: ProviderKind,
    stationId: string,
  ): Promise<LiveStationSample> {
    if (provider === "chmi-10m") {
      const prev = previousDateStamp(this.dateStamp);
      const payload =
        (await fetchJson(chmiDataUrl(stationId, this.dateStamp))) ??
        (await fetchJson(chmiDataUrl(stationId, prev)));
      if (payload === null) {
        return { ok: false, error: "FETCH_ERROR", readings: {} };
      }
      const readings: Partial<Record<MetricName, MetricReading>> = {};
      const temp = parseChmiLatestNonEmpty(payload, stationId, ["T"]);
      const wind = parseChmiLatestNonEmpty(payload, stationId, ["F", "Fprum"]);
      const snow = parseChmiLatestNonEmpty(payload, stationId, ["SCEa"]);
      if (temp !== undefined) readings.temperature = temp;
      if (wind !== undefined) readings.wind = wind;
      if (snow !== undefined) readings.snowDepth = snow;
      return { ok: true, readings };
    }
    if (provider === "chmi-daily") {
      const payload = await fetchJson(
        `${CHMI_DAILY_BASE}/dly-${stationId}-${this.monthStamp}.json`,
      );
      if (payload === null) {
        return { ok: false, error: "FETCH_ERROR", readings: {} };
      }
      const readings: Partial<Record<MetricName, MetricReading>> = {};
      const snow = parseChmiDailySce(payload, stationId);
      if (snow !== undefined) readings.snowDepth = snow;
      return { ok: true, readings };
    }
    if (provider === "dwd-poi") {
      const csv = await fetchText(`${DWD_POI_BASE}/${stationId}-BEOB.csv`);
      if (csv === null) {
        return { ok: false, error: "FETCH_ERROR", readings: {} };
      }
      return { ok: true, readings: parseDwdPoiCsv(csv) };
    }
    return { ok: false, error: "NOT_IN_CATALOG", readings: {} };
  }
}

function evaluateCandidate(
  spot: AuditSpotInput,
  station: StationCatalogEntry,
  metric: MetricName,
  sample: LiveStationSample,
  nowMs: number,
): RankedCandidate {
  const distanceKm = Math.round(haversineKm(spot.coordinates, station) * 10) / 10;
  const elevationDeltaM = station.elevationMeters - spot.elevationMeters;
  const absElev = Math.abs(elevationDeltaM);
  const guardrail = GUARDRAILS[metric];
  const flags: string[] = [];

  if (distanceKm > guardrail.maxDistanceKm) {
    flags.push(`DIST>${String(guardrail.maxDistanceKm)}km`);
  }
  if (absElev > guardrail.maxElevationDeltaM) {
    flags.push(`ELEV>${String(guardrail.maxElevationDeltaM)}m`);
  } else if (
    guardrail.borderlineElevationDeltaM !== undefined &&
    absElev > guardrail.borderlineElevationDeltaM
  ) {
    flags.push(`ELEV_BORDERLINE(${String(absElev)}m)`);
  }

  const reading = sample.readings[metric];
  let ageMinutes: number | undefined;
  if (!sample.ok) {
    flags.push(sample.error ?? "FETCH_ERROR");
  } else if (reading === undefined) {
    flags.push("EMPTY");
  } else {
    ageMinutes = Math.round((nowMs - reading.observedAtMs) / 60_000);
    if (nowMs - reading.observedAtMs > guardrail.maxAgeMs) {
      flags.push(`STALE(${String(Math.round(ageMinutes / 60))}h)`);
    }
    if (reading.trailingEmpty === true) {
      flags.push("TRAILING_EMPTY_PADDED");
    }
  }

  const hardFailure = flags.some(
    (f) => !f.startsWith("ELEV_BORDERLINE") && f !== "TRAILING_EMPTY_PADDED",
  );
  const qualifies = !hardFailure && reading !== undefined;
  const normScore =
    distanceKm / guardrail.maxDistanceKm +
    (absElev / guardrail.maxElevationDeltaM) * 1.5 +
    (qualifies ? 0 : 100);

  return {
    provider: station.provider,
    stationId: station.stationId,
    name: station.name,
    distanceKm,
    elevationMeters: station.elevationMeters,
    elevationDeltaM,
    reading,
    ageMinutes,
    flags,
    qualifies,
    score: Math.round(normScore * 100) / 100,
  };
}

async function auditSpot(
  spot: AuditSpotInput,
  catalog: readonly StationCatalogEntry[],
  fetcher: LiveSampleFetcher,
  nowMs: number,
  topN: number,
): Promise<SpotAuditReport> {
  const metrics: MetricName[] = ["temperature", "wind", "snowDepth"];
  const nearby = catalog
    .map((station) => ({
      station,
      distKm: haversineKm(spot.coordinates, station),
      absElev: Math.abs(station.elevationMeters - spot.elevationMeters),
    }))
    .filter((item) => item.distKm <= CANDIDATE_PREFILTER_KM);

  const resultMetrics: Record<MetricName, RankedCandidate[]> = {
    temperature: [],
    wind: [],
    snowDepth: [],
  };

  for (const metric of metrics) {
    const guardrail = GUARDRAILS[metric];
    const metricPool = nearby
      .filter((item) => item.station.advertisedMetrics.has(metric))
      .sort((a, b) => {
        const scoreA =
          a.distKm / guardrail.maxDistanceKm + (a.absElev / guardrail.maxElevationDeltaM) * 1.5;
        const scoreB =
          b.distKm / guardrail.maxDistanceKm + (b.absElev / guardrail.maxElevationDeltaM) * 1.5;
        return scoreA - scoreB;
      })
      .slice(0, Math.max(topN * 2, 10));

    const evaluated = await Promise.all(
      metricPool.map(async (item) => {
        const sample = await fetcher.get(item.station.provider, item.station.stationId);
        return evaluateCandidate(spot, item.station, metric, sample, nowMs);
      }),
    );

    evaluated.sort((a, b) => a.score - b.score);
    resultMetrics[metric] = evaluated.slice(0, topN);
  }

  const currentBindingFlags: Record<MetricName, string[]> = {
    temperature: [],
    wind: [],
    snowDepth: [],
  };
  for (const metric of metrics) {
    const boundIds = spot.currentBindings?.[metric] ?? [];
    for (const bound of boundIds) {
      const colonIdx = bound.indexOf(":");
      const provider = colonIdx >= 0 ? bound.slice(0, colonIdx) : "chmi-10m";
      const id = colonIdx >= 0 ? bound.slice(colonIdx + 1) : bound;
      const station = catalog.find(
        (s) => s.stationId === id && s.provider === provider,
      );
      if (station === undefined) {
        currentBindingFlags[metric].push(`${bound}: NOT_IN_CATALOG`);
        continue;
      }
      const sample = await fetcher.get(station.provider, station.stationId);
      const evalRes = evaluateCandidate(spot, station, metric, sample, nowMs);
      const status = evalRes.qualifies ? "OK" : evalRes.flags.join(",");
      currentBindingFlags[metric].push(
        `${bound} (${station.name}, ${String(evalRes.distanceKm)}km, Δ${String(evalRes.elevationDeltaM)}m): ${status}`,
      );
    }
  }

  return { spot, metrics: resultMetrics, currentBindingFlags };
}

function formatReading(metric: MetricName, candidate: RankedCandidate): string {
  if (candidate.reading === undefined) {
    return "—";
  }
  const unit = metric === "temperature" ? "°C" : metric === "wind" ? "m/s" : "cm";
  const age =
    candidate.ageMinutes !== undefined
      ? candidate.ageMinutes >= 120
        ? `${String(Math.round(candidate.ageMinutes / 60))}h`
        : `${String(candidate.ageMinutes)}m`
      : "?";
  return `${String(candidate.reading.value)}${unit} (${age} ago)`;
}

function printHumanReport(reports: readonly SpotAuditReport[]): void {
  for (const report of reports) {
    const { spot } = report;
    console.log(
      `\n=== ${spot.id} — ${spot.name} (${String(spot.coordinates.lat)}, ${String(spot.coordinates.lon)}, ${String(spot.elevationMeters)} m) ===`,
    );
    for (const metric of ["temperature", "wind", "snowDepth"] as const) {
      const current = report.currentBindingFlags[metric];
      const currentNote = current.length > 0 ? ` | current: ${current.join("; ")}` : "";
      console.log(`  [${metric}]${currentNote}`);
      for (const c of report.metrics[metric]) {
        const mark = c.qualifies ? "✓" : "✗";
        const delta = c.elevationDeltaM >= 0 ? `+${String(c.elevationDeltaM)}` : String(c.elevationDeltaM);
        const flagStr = c.flags.length > 0 ? ` [${c.flags.join(", ")}]` : "";
        console.log(
          `    ${mark} ${c.provider}:${c.stationId} (${c.name}) | ${String(c.distanceKm)}km | ${String(c.elevationMeters)}m (${delta}m) | ${formatReading(metric, c)}${flagStr}`,
        );
      }
    }
  }
}

function loadSpotsFromArgs(values: {
  lat?: string;
  lon?: string;
  elev?: string;
  name?: string;
  spot?: string;
  "coords-file"?: string;
}): AuditSpotInput[] {
  if (values.lat !== undefined && values.lon !== undefined && values.elev !== undefined) {
    return [
      {
        id: "ad-hoc",
        name: values.name ?? "Ad-hoc Spot",
        coordinates: { lat: Number(values.lat), lon: Number(values.lon) },
        elevationMeters: Number(values.elev),
      },
    ];
  }

  let coordsMap: Record<string, Coordinates> = {};
  if (values["coords-file"] !== undefined) {
    const parsed: unknown = JSON.parse(readFileSync(values["coords-file"], "utf8"));
    const rec = asRecord(parsed);
    if (rec !== null) {
      coordsMap = rec as Record<string, Coordinates>;
    }
  }

  const spots: AuditSpotInput[] = [];
  for (const spot of CATALOG) {
    if (values.spot !== undefined && spot.id !== values.spot) {
      continue;
    }
    const coords = coordsMap[spot.id] ?? spot.coordinates;
    const currentBindings: Partial<Record<MetricName, readonly string[]>> = {
      temperature: spot.sources.temperature.map(
        (s) => `${s.provider}:${s.stationId}`,
      ),
      wind: spot.sources.wind.map((s) => `${s.provider}:${s.stationId}`),
      snowDepth: spot.sources.snowDepth.map(
        (s) => `${s.provider}:${s.stationId}`,
      ),
    };
    spots.push({
      id: spot.id,
      name: spot.name,
      region: spot.region,
      coordinates: coords,
      elevationMeters: spot.elevationMeters,
      currentBindings,
    });
  }
  return spots;
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const { values } = parseArgs({
    args,
    options: {
      lat: { type: "string" },
      lon: { type: "string" },
      elev: { type: "string" },
      name: { type: "string" },
      spot: { type: "string" },
      "coords-file": { type: "string" },
      top: { type: "string", default: "5" },
      json: { type: "boolean", default: false },
    },
  });

  const spots = loadSpotsFromArgs(values);
  const topN = Number(values.top);
  const nowMs = Date.now();
  const dateStamp = pragueDateStamp(nowMs);

  console.error("Loading official station catalogs (ČHMÚ, DWD, IMGW)...");
  const [chmi, dwd, imgw] = await Promise.all([
    loadChmiCatalog(dateStamp),
    loadDwdCatalog(),
    loadImgwCatalog(),
  ]);
  const fullCatalog = [...chmi, ...dwd, ...imgw.entries];
  console.error(
    `Loaded ${String(chmi.length)} ČHMÚ entries, ${String(dwd.length)} DWD stations, ${String(imgw.entries.length)} IMGW stations.`,
  );

  const fetcher = new LiveSampleFetcher(nowMs, imgw.samples);
  const reports: SpotAuditReport[] = [];
  for (const spot of spots) {
    reports.push(await auditSpot(spot, fullCatalog, fetcher, nowMs, topN));
  }

  if (values.json) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    printHumanReport(reports);
  }
}

await main();
