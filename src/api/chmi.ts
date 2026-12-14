const CHMI_BASE_URL = "https://opendata.chmi.cz/meteorology/climate/now/data";
const PRAGUE_TIME_ZONE = "Europe/Prague";

const pragueDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: PRAGUE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export type ChmiFileKind = "10m" | "1h";

export interface ChmiObservation {
  value: number;
  observedAtMs: number;
}

/** Czech local calendar date used by ČHMÚ file names, formatted as YYYYMMDD. */
export function pragueDateStamp(nowMs: number): string {
  return formatDateStamp(pragueDateFormatter.formatToParts(new Date(nowMs)));
}

/** Previous local calendar day, used to recover around the Czech midnight rollover. */
export function previousDateStamp(dateStamp: string): string {
  const year = Number(dateStamp.slice(0, 4));
  const month = Number(dateStamp.slice(4, 6));
  const day = Number(dateStamp.slice(6, 8));
  const previous = new Date(Date.UTC(year, month - 1, day - 1));
  return `${String(previous.getUTCFullYear()).padStart(4, "0")}${String(
    previous.getUTCMonth() + 1,
  ).padStart(2, "0")}${String(previous.getUTCDate()).padStart(2, "0")}`;
}

export function chmiDataUrl(
  kind: ChmiFileKind,
  stationId: string,
  dateStamp: string,
): string {
  return `${CHMI_BASE_URL}/${kind}-${stationId}-${dateStamp}.json`;
}

/**
 * Latest observation for each element in one ČHMÚ station file.
 *
 * ČHMÚ pads missing sensors with empty strings. A blank latest reading is a
 * genuinely missing metric, so an older finite reading never masks it.
 */
export function parseChmiObservations(
  payload: unknown,
  stationId: string,
): ReadonlyMap<string, ChmiObservation> {
  const latestRows = new Map<string, { rawValue: unknown; observedAtMs: number }>();

  for (const row of extractRows(payload)) {
    if (!Array.isArray(row) || row.length < 4) {
      continue;
    }

    const cells = row as unknown[];
    const station = cells[0];
    const element = cells[1];
    const timestamp = cells[2];
    const rawValue = cells[3];
    if (station !== stationId || typeof element !== "string" || typeof timestamp !== "string") {
      continue;
    }

    const observedAtMs = Date.parse(timestamp);
    if (Number.isNaN(observedAtMs)) {
      continue;
    }

    const previous = latestRows.get(element);
    if (previous === undefined || observedAtMs > previous.observedAtMs) {
      latestRows.set(element, { rawValue, observedAtMs });
    }
  }

  const observations = new Map<string, ChmiObservation>();
  for (const [element, row] of latestRows) {
    const value = toFiniteNumber(row.rawValue);
    if (value !== null) {
      observations.set(element, { value, observedAtMs: row.observedAtMs });
    }
  }
  return observations;
}

export function latestObservation(
  observations: ReadonlyMap<string, ChmiObservation>,
  elements: readonly string[],
): ChmiObservation | undefined {
  for (const element of elements) {
    const observation = observations.get(element);
    if (observation !== undefined) {
      return observation;
    }
  }
  return undefined;
}

/**
 * Maps a ČHMÚ synoptic ww code to a concise Czech label.
 *
 * Real ČHMÚ payloads occasionally prefix a WMO code with an extra leading
 * digit and encode fog as a 5xx value; both forms normalize to the standard
 * ww groups used here.
 */
export function czechWeatherCondition(code: number | undefined): string | undefined {
  if (code === undefined) {
    return undefined;
  }

  const ww = normalizeWw(code);
  if (ww === null) {
    return undefined;
  }

  const direct = WEATHER_LABELS[ww];
  if (direct !== undefined) {
    return direct;
  }
  for (const [minimum, maximum, label] of WEATHER_RANGES) {
    if (ww >= minimum && ww <= maximum) {
      return label;
    }
  }
  return undefined;
}

export function formatWindSpeed(speedMs: number): string {
  return `${String(speedMs).replace(".", ",")} m/s`;
}

const WEATHER_RANGES: ReadonlyArray<readonly [number, number, string]> = [
  [10, 12, "Mlha"],
  [40, 49, "Mlha"],
  [50, 59, "Mrholení"],
  [60, 69, "Déšť"],
  [70, 79, "Sněžení"],
  [80, 84, "Přeháňky"],
  [85, 86, "Sněhové přeháňky"],
  [87, 90, "Kroupy"],
  [91, 94, "Déšť"],
  [95, 99, "Bouřka"],
];

const WEATHER_LABELS: Readonly<Record<number, string>> = {
  0: "Jasno",
  1: "Jasno",
  2: "Polojasno",
  3: "Polojasno",
  4: "Oblačno",
  5: "Oblačno",
  6: "Oblačno",
  7: "Zataženo",
  8: "Zataženo",
  45: "Mlha",
  48: "Mlha",
  56: "Mrznoucí mrholení",
  57: "Mrznoucí mrholení",
  66: "Mrznoucí déšť",
  67: "Mrznoucí déšť",
  77: "Sněhová zrna",
  96: "Bouřka",
  97: "Bouřka",
  98: "Bouřka",
  99: "Bouřka",
};

function normalizeWw(code: number): number | null {
  if (!Number.isFinite(code)) {
    return null;
  }
  const rounded = Math.trunc(code);
  if (rounded < 0) {
    return null;
  }
  if (rounded >= 500 && rounded < 600) {
    return 45;
  }
  return rounded > 99 ? rounded % 100 : rounded;
}

function extractRows(payload: unknown): unknown[] {
  const root = asRecord(payload);
  const data = root === null ? null : asRecord(root["data"]);
  const collection = data === null ? null : asRecord(data["data"]);
  const values = collection === null ? null : collection["values"];
  return Array.isArray(values) ? values : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatDateStamp(parts: Intl.DateTimeFormatPart[]): string {
  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    if (part.type === "month") month = part.value;
    if (part.type === "day") day = part.value;
  }
  return `${year}${month}${day}`;
}
