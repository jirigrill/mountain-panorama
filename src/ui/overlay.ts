import type { Overlay } from "../contracts.js";
import {
  formatElevationMeters,
  formatSnowDepthCm,
  formatTemperatureC,
} from "../format.js";

interface OverlayMetric {
  label: string;
  value: string;
  variant?: "default" | "small" | "cold" | "warm" | "snow";
}

/**
 * Full Variant A Czech lower-third: frosted dark-glass plate with an
 * alpine-blue accent stripe, uppercase region/elevation kicker, Spot name and
 * optional operator, available Conditions metrics, local time, LIVE or muted
 * RECORDED feed badge, and a 2 px dwell-progress hairline along the bottom edge.
 */
export function renderOverlay(root: HTMLElement, overlay: Overlay | null): void {
  root.replaceChildren();
  if (!overlay) {
    return;
  }

  const scrim = document.createElement("div");
  scrim.className = "overlay-scrim";

  const bar = document.createElement("section");
  bar.className = "lower-third";
  bar.setAttribute("aria-label", `${overlay.name}, ${overlay.region}`);

  bar.append(
    createIdentity(overlay),
    createRightSection(overlay),
    createDwellProgress(),
  );
  root.append(scrim, bar);
}

/** Refreshes an already-rendered lower-third in place for the same Spot. */
export function updateOverlay(root: HTMLElement, overlay: Overlay): void {
  const time = root.querySelector<HTMLElement>(".lower-third-time");
  if (time !== null && overlay.localTime !== undefined) {
    time.textContent = overlay.localTime;
  }

  const right = root.querySelector<HTMLElement>(".lower-third-right");
  if (right === null) {
    return;
  }

  syncFeedBadge(right, overlay.feedType);

  const metrics = collectMetrics(overlay);
  const existing = right.querySelector<HTMLElement>(".lower-third-metrics");
  if (metrics.length === 0) {
    existing?.remove();
    right.querySelector<HTMLElement>(".lower-third-divider")?.remove();
    return;
  }

  const columns = existing ?? document.createElement("div");
  if (existing === null) {
    columns.className = "lower-third-metrics";
    right.prepend(columns);
  }
  columns.replaceChildren(...metrics.map(createMetric));

  if (
    overlay.localTime !== undefined &&
    right.querySelector<HTMLElement>(".lower-third-divider") === null
  ) {
    const meta = right.querySelector<HTMLElement>(".lower-third-meta");
    right.insertBefore(createDivider(), meta);
  }
}

/** Calm centered Czech status screen for a total video-feed or network outage. */
export function renderTotalOutage(root: HTMLElement): void {
  root.replaceChildren();

  const screen = document.createElement("section");
  screen.className = "outage-screen";
  screen.setAttribute("role", "status");
  screen.setAttribute("aria-live", "polite");

  const spinner = document.createElement("div");
  spinner.className = "outage-spinner";
  spinner.setAttribute("aria-hidden", "true");

  const message = document.createElement("p");
  message.className = "outage-message";
  message.textContent = "Připojování ke kamerám z hor…";

  screen.append(spinner, message);
  root.append(screen);
}

/** Updates the bottom hairline without rebuilding the lower-third DOM. */
export function renderDwellProgress(root: HTMLElement, progress: number): void {
  const fill = root.querySelector<HTMLElement>(".lower-third-progress-fill");
  if (!fill) {
    return;
  }
  const clamped = Math.min(1, Math.max(0, progress));
  fill.style.width = `${String(Math.round(clamped * 100))}%`;
}

function createIdentity(overlay: Overlay): HTMLElement {
  const identity = document.createElement("div");
  identity.className = "lower-third-identity";

  const kicker = document.createElement("div");
  kicker.className = "lower-third-kicker";

  const region = document.createElement("span");
  region.className = "lower-third-region";
  region.textContent = overlay.region;
  kicker.append(region);

  if (overlay.elevationMeters !== undefined) {
    const elevation = document.createElement("span");
    elevation.className = "lower-third-elevation";
    elevation.textContent = `· ${formatElevationMeters(overlay.elevationMeters)}`;
    kicker.append(elevation);
  }

  const name = document.createElement("h1");
  name.className = "lower-third-name";
  name.textContent = overlay.name;

  identity.append(kicker, name);

  if (overlay.operator !== undefined) {
    const operator = document.createElement("div");
    operator.className = "lower-third-operator";
    operator.textContent = overlay.operator;
    identity.append(operator);
  }

  return identity;
}

function createRightSection(overlay: Overlay): HTMLElement {
  const right = document.createElement("div");
  right.className = "lower-third-right";

  const metrics = collectMetrics(overlay);
  if (metrics.length > 0) {
    const columns = document.createElement("div");
    columns.className = "lower-third-metrics";
    for (const metric of metrics) {
      columns.append(createMetric(metric));
    }
    right.append(columns);

    if (overlay.localTime !== undefined) {
      right.append(createDivider());
    }
  }

  const meta = document.createElement("div");
  meta.className = "lower-third-meta";

  if (overlay.localTime !== undefined) {
    const time = document.createElement("div");
    time.className = "lower-third-time tabular-nums";
    time.textContent = overlay.localTime;
    meta.append(time);
  }

  meta.append(createFeedBadge(overlay.feedType));
  right.append(meta);
  return right;
}

function syncFeedBadge(right: HTMLElement, feedType: Overlay["feedType"]): void {
  const meta = right.querySelector<HTMLElement>(".lower-third-meta");
  if (meta === null) {
    return;
  }
  const existing = meta.querySelector<HTMLElement>(".live-badge");
  if (existing?.getAttribute("data-feed-type") === feedType) {
    return;
  }
  existing?.remove();
  meta.append(createFeedBadge(feedType));
}

/** Maps only genuinely available Conditions, never placeholder metrics. */
function collectMetrics(overlay: Overlay): OverlayMetric[] {
  const metrics: OverlayMetric[] = [];

  if (overlay.temperatureC !== undefined) {
    metrics.push({
      label: "Teplota",
      value: formatTemperatureC(overlay.temperatureC),
      variant: overlay.temperatureC <= 0 ? "cold" : "warm",
    });
  }
  if (overlay.snowDepthCm !== undefined && overlay.snowDepthCm > 0) {
    metrics.push({
      label: "Sníh",
      value: formatSnowDepthCm(overlay.snowDepthCm),
      variant: "snow",
    });
  }
  if (overlay.wind !== undefined) {
    metrics.push({
      label: "Vítr",
      value: overlay.wind,
      variant: "small",
    });
  }

  return metrics;
}

function createMetric(metric: OverlayMetric): HTMLElement {
  const column = document.createElement("div");
  column.className = "lower-third-metric";

  const label = document.createElement("span");
  label.className = "lower-third-metric-label";
  label.textContent = metric.label;

  const value = document.createElement("span");
  value.className = `lower-third-metric-value tabular-nums ${metric.variant ?? "default"}`;
  value.textContent = metric.value;

  column.append(label, value);
  return column;
}

function createDivider(): HTMLElement {
  const divider = document.createElement("div");
  divider.className = "lower-third-divider";
  divider.setAttribute("aria-hidden", "true");
  return divider;
}

function createDwellProgress(): HTMLElement {
  const track = document.createElement("div");
  track.className = "lower-third-progress";
  track.setAttribute("aria-hidden", "true");

  const fill = document.createElement("div");
  fill.className = "lower-third-progress-fill";

  track.append(fill);
  return track;
}

function createFeedBadge(feedType: Overlay["feedType"]): HTMLElement {
  const isRecorded = feedType === "recorded";
  const badge = document.createElement("span");
  badge.className = isRecorded ? "live-badge recorded" : "live-badge";
  badge.setAttribute("data-feed-type", feedType);

  if (!isRecorded) {
    const dot = document.createElement("span");
    dot.className = "live-badge-dot";
    dot.setAttribute("aria-hidden", "true");
    badge.append(dot);
  }

  const label = document.createElement("span");
  label.className = "live-badge-label";
  label.textContent = isRecorded ? "RECORDED" : "LIVE";

  badge.append(label);
  return badge;
}
