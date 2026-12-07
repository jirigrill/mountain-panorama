import type { ViewerState } from "../contracts.js";
import { DWELL_MS } from "../viewer/viewer.js";
import {
  createOverlayView,
  formatLocalTime,
  planOverlayUpdate,
  type OverlayMetricView,
  type OverlayUpdate,
  type OverlayView,
} from "./overlay-view.js";

/** Keeps the Prague clock current across a 20 s dwell without a state emit. */
const CLOCK_REFRESH_MS = 10_000;

interface OverlayNodes {
  readonly readings: HTMLElement;
  readonly clock: HTMLElement;
  readonly progress: HTMLElement;
}

interface RightBlock {
  readonly element: HTMLElement;
  readonly readings: HTMLElement;
  readonly clock: HTMLElement;
}

/**
 * Thin DOM layer for the Variant A Czech lower-third. All formatting and metric
 * omission rules live in the pure `createOverlayView` model; the update plan
 * keeps same-Spot Conditions refreshes from rebuilding the bar mid-dwell.
 */
export function createOverlayRenderer(root: HTMLElement): (state: ViewerState) => void {
  let rendered: OverlayView | null = null;
  let renderedDwellStartedAtMs: number | null = null;
  let nodes: OverlayNodes | null = null;
  let clockTimer: ReturnType<typeof setInterval> | null = null;

  const stopClock = (): void => {
    if (clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };

  const refreshClock = (): void => {
    if (nodes !== null) {
      nodes.clock.textContent = formatLocalTime(Date.now());
    }
  };

  const mount = (view: OverlayView): void => {
    stopClock();
    nodes = renderOverlay(root, view);
    rendered = view;
    clockTimer = setInterval(refreshClock, CLOCK_REFRESH_MS);
  };

  return (state) => {
    const next = state.overlay === null ? null : createOverlayView(state.overlay, Date.now());
    const update: OverlayUpdate = planOverlayUpdate(rendered, next);
    const dwellChanged =
      renderedDwellStartedAtMs !== null && state.dwellStartedAtMs !== renderedDwellStartedAtMs;

    switch (update.kind) {
      case "none":
        if (dwellChanged && nodes !== null) {
          restartProgress(nodes.progress);
        }
        renderedDwellStartedAtMs = state.dwellStartedAtMs;
        return;
      case "clear":
        stopClock();
        rendered = null;
        renderedDwellStartedAtMs = null;
        nodes = null;
        root.replaceChildren();
        return;
      case "rebuild":
        mount(update.view);
        renderedDwellStartedAtMs = state.dwellStartedAtMs;
        return;
      case "refresh":
        if (nodes === null || next === null) {
          if (next !== null) {
            mount(next);
            renderedDwellStartedAtMs = state.dwellStartedAtMs;
          }
          return;
        }
        applyRefresh(nodes, update.metrics, update.localTime);
        if (dwellChanged) {
          restartProgress(nodes.progress);
        }
        rendered = next;
        renderedDwellStartedAtMs = state.dwellStartedAtMs;
    }
  };
}

function renderOverlay(root: HTMLElement, view: OverlayView): OverlayNodes {
  const scrim = document.createElement("div");
  scrim.className = "overlay-scrim";

  const bar = document.createElement("section");
  bar.className = "overlay-bar";
  bar.setAttribute("aria-label", "Informace o lokalitě");
  bar.setAttribute("aria-live", "polite");
  bar.style.setProperty("--dwell-ms", `${String(DWELL_MS)}ms`);

  const progress = renderProgress();
  const right = renderRight(view);
  bar.append(renderLeft(view), right.element, progress);
  root.replaceChildren(scrim, bar);

  return { readings: right.readings, clock: right.clock, progress };
}

/**
 * Replaces the fill node so the one-shot `dwell-progress` animation replays
 * from the start. Called when a fresh dwell begins on the same Spot (no
 * identity change, so the bar itself is intentionally preserved).
 */
function restartProgress(progress: HTMLElement): void {
  progress.replaceChildren(createProgressFill());
}

/**
 * Swaps only the readings subtree and clock text, leaving the bar, kicker,
 * name, meta, and dwell-progress nodes (and their animation timelines) intact.
 */
function applyRefresh(
  nodes: OverlayNodes,
  metrics: readonly OverlayMetricView[],
  localTime: string,
): void {
  nodes.clock.textContent = localTime;
  nodes.readings.replaceChildren(...renderReadings(metrics));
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

function renderRight(view: OverlayView): RightBlock {
  const right = document.createElement("div");
  right.className = "overlay-right";

  const readings = document.createElement("div");
  readings.className = "overlay-readings";
  readings.append(...renderReadings(view.metrics));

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
  right.append(readings, meta);

  return { element: right, readings, clock };
}

function renderReadings(metrics: readonly OverlayMetricView[]): HTMLElement[] {
  if (metrics.length === 0) {
    return [];
  }

  const readings = document.createElement("div");
  readings.className = "overlay-metrics";
  for (const metric of metrics) {
    readings.append(renderMetric(metric));
  }

  const divider = document.createElement("div");
  divider.className = "overlay-divider";
  divider.setAttribute("aria-hidden", "true");

  return [readings, divider];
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

function createProgressFill(): HTMLElement {
  const progressFill = document.createElement("div");
  progressFill.className = "overlay-progress-fill";
  return progressFill;
}

function renderProgress(): HTMLElement {
  const progress = document.createElement("div");
  progress.className = "overlay-progress";
  progress.setAttribute("aria-hidden", "true");
  progress.append(createProgressFill());

  return progress;
}
