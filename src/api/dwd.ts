const DWD_POI_BASE_URL =
  "https://opendata.dwd.de/weather/weather_reports/poi";

export interface DwdObservation {
  value: number;
  observedAtMs: number;
}

export interface DwdPoiObservations {
  temperature?: DwdObservation;
  wind?: DwdObservation;
  snowDepth?: DwdObservation;
}

export function dwdPoiUrl(stationId: string): string {
  return `${DWD_POI_BASE_URL}/${stationId}-BEOB.csv`;
}

/**
 * Parses a DWD Open Data POI CSV file (`{wmo}-BEOB.csv`) and extracts the
 * latest non-empty observation for temperature (°C), 10-min mean wind speed
 * (converted from km/h to m/s), and total snow depth (cm).
 */
export function parseDwdPoiObservations(csv: string): DwdPoiObservations {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length < 4) {
    return {};
  }

  const header = (lines[0] ?? "").split(";");
  const tempIdx = header.indexOf("dry_bulb_temperature_at_2_meter_above_ground");
  const windIdx = header.indexOf(
    "mean_wind_speed_during last_10_min_at_10_meters_above_ground",
  );
  const snowIdx = header.indexOf("total_snow_depth");

  const result: DwdPoiObservations = {};
  for (let i = 3; i < lines.length; i++) {
    const cols = (lines[i] ?? "").split(";");
    const observedAtMs = parseDwdTimestamp(cols[0], cols[1]);
    if (observedAtMs === null) {
      continue;
    }

    const temp = readColumn(cols, tempIdx);
    if (temp !== null) {
      result.temperature = pickNewer(result.temperature, {
        value: temp,
        observedAtMs,
      });
    }

    const windKmh = readColumn(cols, windIdx);
    if (windKmh !== null) {
      const windMs = Math.round((windKmh / 3.6) * 10) / 10;
      result.wind = pickNewer(result.wind, { value: windMs, observedAtMs });
    }

    const snow = readColumn(cols, snowIdx);
    if (snow !== null) {
      result.snowDepth = pickNewer(result.snowDepth, {
        value: snow,
        observedAtMs,
      });
    }
  }

  return result;
}

function pickNewer(
  current: DwdObservation | undefined,
  candidate: DwdObservation,
): DwdObservation {
  return current === undefined || candidate.observedAtMs > current.observedAtMs
    ? candidate
    : current;
}

function parseDwdTimestamp(
  rawDate: string | undefined,
  rawTime: string | undefined,
): number | null {
  if (rawDate === undefined || rawTime === undefined) {
    return null;
  }
  const dateMatch = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(rawDate.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(rawTime.trim());
  if (dateMatch === null || timeMatch === null) {
    return null;
  }
  const [, dd, mm, yy] = dateMatch;
  const [, hh, min] = timeMatch;
  if (
    dd === undefined ||
    mm === undefined ||
    yy === undefined ||
    hh === undefined ||
    min === undefined
  ) {
    return null;
  }
  const observedAtMs = Date.parse(`20${yy}-${mm}-${dd}T${hh}:${min}:00Z`);
  return Number.isNaN(observedAtMs) ? null : observedAtMs;
}

function readColumn(cols: readonly string[], index: number): number | null {
  if (index < 0) {
    return null;
  }
  const raw = cols[index];
  if (raw === undefined) {
    return null;
  }
  const normalized = raw.trim().replace(",", ".");
  if (normalized === "" || normalized === "---") {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}
