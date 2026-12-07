import type { Overlay, ViewerState } from "../contracts.js";
import { DWELL_MS } from "../viewer/viewer.js";
import { createOverlayView, type OverlayMetricView, type OverlayView } from "./overlay-view.js";

/**
 * Thin DOM layer for the Variant A Czech lower-third. All formatting and metric
 * omission rules live in the pure `createOverlayView` model.
 */
export function createOverlayRenderer(root: HTMLElement): (state: ViewerState) => void {
  let lastOverlay: Overlay | null | undefined;

  return (state) => {
    if (state.overlay === lastOverlay) {
      return;
    }
    lastOverlay = state.overlay;
    renderOverlay(root, state.overlay);
  };
}

function renderOverlay(root: HTMLElement, overlay: Overlay | null): void {
  if (overlay === null) {
    root.replaceChildren();
    return;
  }

  const view = createOverlayView(overlay, Date.now());

  const scrim = document.createElement("div");
  scrim.className = "overlay-scrim";

  const bar = document.createElement("section");
  bar.className = "overlay-bar";
  bar.setAttribute("aria-label", "Informace o lokalitě");
  bar.setAttribute("aria-live", "polite");
  bar.style.setProperty("--dwell-ms", `${String(DWELL_MS)}ms`);

  bar.append(renderLeft(view), renderRight(view), renderProgress());
  root.replaceChildren(scrim, bar);
}

function renderLeft(view: OverlayView): HTMLElement {
  const left = document.createElement("div");
  left.className = "overlay-left";

  const kicker = document.createElement("div");
  kicker.className = "overlay-kicker";

  const region = document.createElement("span");
  region.className = "overlay-region";
  region.textContent = view.regionKicker;
  kicker.append(region);

  if (view.elevation !== null) {
    const elevation = document.createElement("span");
    elevation.className = "overlay-elevation";
    elevation.textContent = `· ${view.elevation}`;
    kicker.append(elevation);
  }

  const name = document.createElement("div");
  name.className = "overlay-name";
  name.textContent = view.name;

  left.append(kicker, name);

  if (view.operator !== null) {
    const operator = document.createElement("div");
    operator.className = "overlay-operator";
    operator.textContent = view.operator;
    left.append(operator);
  }

  return left;
}

function renderRight(view: OverlayView): HTMLElement {
  const right = document.createElement("div");
  right.className = "overlay-right";

  if (view.metrics.length > 0) {
    const metrics = document.createElement("div");
    metrics.className = "overlay-metrics";
    for (const metric of view.metrics) {
      metrics.append(renderMetric(metric));
    }

    const divider = document.createElement("div");
    divider.className = "overlay-divider";
    divider.setAttribute("aria-hidden", "true");

    right.append(metrics, divider);
  }

  const meta = document.createElement("div");
  meta.className = "overlay-meta";

  const clock = document.createElement("span");
  clock.className = "overlay-clock overlay-tabular";
  clock.textContent = view.localTime;

  const badge = document.createElement("span");
  badge.className = "overlay-live-badge";
  // v1 is live-only; future feed types will swap this badge for a RECORDED variant.
  badge.textContent = view.badge;

  meta.append(clock, badge);
  right.append(meta);

  return right;
}

function renderMetric(metric: OverlayMetricView): HTMLElement {
  const column = document.createElement("div");
  column.className = "overlay-metric";
  column.dataset["metric"] = metric.key;

  const label = document.createElement("span");
  label.className = "overlay-metric-label";
  label.textContent = metric.label;

  const value = document.createElement("span");
  value.className = "overlay-metric-value overlay-tabular";
  value.textContent = metric.value;

  column.append(label, value);
  return column;
}

function renderProgress(): HTMLElement {
  const progress = document.createElement("div");
  progress.className = "overlay-progress";
  progress.setAttribute("aria-hidden", "true");

  const progressFill = document.createElement("div");
  progressFill.className = "overlay-progress-fill";
  progress.append(progressFill);

  return progress;
}
