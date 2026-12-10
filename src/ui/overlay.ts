import type { Overlay } from "../contracts.js";

/**
 * Minimal Variant A Czech lower-third: frosted dark-glass plate with an
 * alpine-blue accent stripe, uppercase region kicker, Spot name, LIVE badge,
 * and a 2 px dwell-progress hairline along the bottom edge.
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

  const identity = document.createElement("div");
  identity.className = "lower-third-identity";

  const region = document.createElement("div");
  region.className = "lower-third-region";
  region.textContent = overlay.region;

  const name = document.createElement("h1");
  name.className = "lower-third-name";
  name.textContent = overlay.name;

  identity.append(region, name);
  bar.append(identity, createLiveBadge(overlay.feedType), createDwellProgress());
  root.append(scrim, bar);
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

function createDwellProgress(): HTMLElement {
  const track = document.createElement("div");
  track.className = "lower-third-progress";
  track.setAttribute("aria-hidden", "true");

  const fill = document.createElement("div");
  fill.className = "lower-third-progress-fill";

  track.append(fill);
  return track;
}

function createLiveBadge(feedType: Overlay["feedType"]): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "live-badge";

  const dot = document.createElement("span");
  dot.className = "live-badge-dot";
  dot.setAttribute("aria-hidden", "true");

  const label = document.createElement("span");
  label.textContent = feedType.toUpperCase();

  badge.append(dot, label);
  return badge;
}
