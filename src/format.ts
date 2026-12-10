const PRAGUE_TIME_ZONE = "Europe/Prague";

const pragueTimeFormatter = new Intl.DateTimeFormat("cs-CZ", {
  timeZone: PRAGUE_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Groups thousands with a space and appends Czech elevation units. */
export function formatElevationMeters(elevationMeters: number): string {
  const grouped = String(Math.round(elevationMeters)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    " ",
  );
  return `${grouped} m n. m.`;
}

/** Czech temperature with a decimal comma and an explicit plus sign above zero. */
export function formatTemperatureC(temperatureC: number): string {
  const sign = temperatureC > 0 ? "+" : "";
  return `${sign}${temperatureC.toFixed(1).replace(".", ",")} °C`;
}

/** Snow depth in centimetres, using a decimal comma when needed. */
export function formatSnowDepthCm(snowDepthCm: number): string {
  return `${String(snowDepthCm).replace(".", ",")} cm`;
}

/** Current Prague wall-clock time on a 24-hour clock. */
export function formatLocalTime(nowMs: number = Date.now()): string {
  return pragueTimeFormatter.format(new Date(nowMs));
}
