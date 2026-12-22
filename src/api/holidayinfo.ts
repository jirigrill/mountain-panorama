const PRAGUE_TIME_ZONE = "Europe/Prague";
const HOLIDAYINFO_CAMERA_BASE_URL = "https://holidayinfo.cz/cs/camera";
const HOLIDAYINFO_VIDEO_URL = "https://holidayinfo.cz/hol3_data.php";
const SETUP_CAMERA_MARKER = "setupCamDiv(";
const STAMP_PATTERN = /^\d{14}$/;

const praguePartsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: PRAGUE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export interface HolidayinfoCameraMetadata {
  dtStamp: string;
  capturedAtMs: number;
}

interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Public Holidayinfo camera page that embeds the latest lastdt metadata. */
export function holidayinfoCameraUrl(cameraAlias: string): string {
  return `${HOLIDAYINFO_CAMERA_BASE_URL}/${encodeURIComponent(cameraAlias)}`;
}

/** Direct Holidayinfo MP4 clip URL; dt must match the latest capture timestamp. */
export function holidayinfoVideoUrl(cameraId: string, dtStamp: string): string {
  const params = new URLSearchParams({
    type: "camvideo",
    ext: "mp4",
    camid: cameraId,
    dt: dtStamp,
  });
  return `${HOLIDAYINFO_VIDEO_URL}?${params.toString()}`;
}

/**
 * Extracts the latest capture timestamp for one active Holidayinfo video
 * camera from the camera page embedded setupCamDiv({...}) payload.
 */
export function parseHolidayinfoCameraMetadata(
  html: string,
  cameraId: string,
): HolidayinfoCameraMetadata | null {
  const payload =
    extractSetupCameraPayload(html) ?? parseJsonRecord(html);
  if (payload === null) {
    return null;
  }
  const byCamId = readByCameraId(payload);
  if (byCamId !== null) {
    const camera = asRecord(byCamId[cameraId]);
    if (camera === null) {
      return null;
    }
    if (
      !isActiveFlag(camera["camactive"]) ||
      !isActiveFlag(camera["_has_video"])
    ) {
      return null;
    }
    return metadataFromCamera(camera);
  }
  const direct = asRecord(payload["camdata"]) ?? payload;
  const directCamId = direct["camid"];
  if (directCamId !== undefined && directCamId !== cameraId) {
    return null;
  }
  if (
    direct["camactive"] !== undefined &&
    !isActiveFlag(direct["camactive"])
  ) {
    return null;
  }
  if (
    direct["_has_video"] !== undefined &&
    !isActiveFlag(direct["_has_video"])
  ) {
    return null;
  }
  return metadataFromCamera(direct);
}

function metadataFromCamera(
  camera: Record<string, unknown>,
): HolidayinfoCameraMetadata | null {
  const lastdt = camera["lastdt"];
  if (typeof lastdt !== "string" || !STAMP_PATTERN.test(lastdt)) {
    return null;
  }
  const capturedAtMs = parsePragueLocalTimestamp(lastdt);
  if (capturedAtMs === null) {
    return null;
  }
  return { dtStamp: lastdt, capturedAtMs };
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Converts Holidayinfo Prague wall-clock YYYYMMDDHHMMSS stamp to UTC epoch ms. */
export function parsePragueLocalTimestamp(stamp: string): number | null {
  if (!STAMP_PATTERN.test(stamp)) {
    return null;
  }
  const parts: WallClockParts = {
    year: Number(stamp.slice(0, 4)),
    month: Number(stamp.slice(4, 6)),
    day: Number(stamp.slice(6, 8)),
    hour: Number(stamp.slice(8, 10)),
    minute: Number(stamp.slice(10, 12)),
    second: Number(stamp.slice(12, 14)),
  };
  const wallUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  if (!matchesUtcParts(wallUtcMs, parts)) {
    return null;
  }

  let guessMs = wallUtcMs - pragueOffsetMs(wallUtcMs);
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const nextMs = wallUtcMs - pragueOffsetMs(guessMs);
    if (nextMs === guessMs) {
      break;
    }
    guessMs = nextMs;
  }
  if (!matchesPragueParts(guessMs, parts)) {
    return null;
  }
  return guessMs;
}

function extractSetupCameraPayload(html: string): Record<string, unknown> | null {
  const markerIndex = html.indexOf(SETUP_CAMERA_MARKER);
  if (markerIndex < 0) {
    return null;
  }
  let start = markerIndex + SETUP_CAMERA_MARKER.length;
  while (start < html.length && /\s/.test(html[start] ?? "")) {
    start += 1;
  }
  if (html[start] !== "{") {
    return null;
  }
  const end = findBalancedObjectEnd(html, start);
  if (end === null) {
    return null;
  }
  try {
    return asRecord(JSON.parse(html.slice(start, end)));
  } catch {
    return null;
  }
}

function findBalancedObjectEnd(html: string, start: number): number | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }
    if (char === "\"") {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return null;
}

function readByCameraId(
  payload: Record<string, unknown>,
): Record<string, unknown> | null {
  const loccams = asRecord(payload["loccams"]);
  const bycamid = loccams === null ? null : asRecord(loccams["bycamid"]);
  return bycamid;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isActiveFlag(value: unknown): boolean {
  return value === 1 || value === "1";
}

function pragueOffsetMs(utcMs: number): number {
  const parts = readPragueParts(utcMs);
  const asUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtcMs - utcMs;
}

function matchesPragueParts(utcMs: number, expected: WallClockParts): boolean {
  const parts = readPragueParts(utcMs);
  return (
    parts.year === expected.year &&
    parts.month === expected.month &&
    parts.day === expected.day &&
    parts.hour === expected.hour &&
    parts.minute === expected.minute &&
    parts.second === expected.second
  );
}

function matchesUtcParts(utcMs: number, expected: WallClockParts): boolean {
  const date = new Date(utcMs);
  return (
    date.getUTCFullYear() === expected.year &&
    date.getUTCMonth() + 1 === expected.month &&
    date.getUTCDate() === expected.day &&
    date.getUTCHours() === expected.hour &&
    date.getUTCMinutes() === expected.minute &&
    date.getUTCSeconds() === expected.second
  );
}

function readPragueParts(utcMs: number): WallClockParts {
  const values: Record<string, string> = {};
  for (const part of praguePartsFormatter.formatToParts(new Date(utcMs))) {
    values[part.type] = part.value;
  }
  return {
    year: Number(values["year"] ?? "0"),
    month: Number(values["month"] ?? "0"),
    day: Number(values["day"] ?? "0"),
    hour: Number(values["hour"] ?? "0"),
    minute: Number(values["minute"] ?? "0"),
    second: Number(values["second"] ?? "0"),
  };
}
