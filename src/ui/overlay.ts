import type { Overlay, ViewerState } from "../contracts.js";
import { DWELL_MS } from "../viewer/viewer.js";

/**
 * Minimal Variant A Czech lower-third: uppercase region kicker, Spot name,
 * a LIVE badge, and a 2 px dwell-progress hairline. Deliberately no metric
 * slots in this ticket.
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

  const scrim = document.createElement("div");
  scrim.className = "overlay-scrim";

  const bar = document.createElement("section");
  bar.className = "overlay-bar";
  bar.setAttribute("aria-label", "Informace o lokalitě");
  bar.setAttribute("aria-live", "polite");
  bar.style.setProperty("--dwell-ms", `${String(DWELL_MS)}ms`);

  const left = document.createElement("div");
  left.className = "overlay-left";

  const kicker = document.createElement("div");
  kicker.className = "overlay-kicker";
  kicker.textContent = overlay.region.toUpperCase();

  const name = document.createElement("div");
  name.className = "overlay-name";
  name.textContent = overlay.name;

  left.append(kicker, name);

  const right = document.createElement("div");
  right.className = "overlay-right";

  const badge = document.createElement("span");
  badge.className = "overlay-live-badge";
  // v1 is live-only; future feed types will swap this badge for a RECORDED variant.
  badge.textContent = "LIVE";

  right.append(badge);

  const progress = document.createElement("div");
  progress.className = "overlay-progress";
  progress.setAttribute("aria-hidden", "true");
  const progressFill = document.createElement("div");
  progressFill.className = "overlay-progress-fill";
  progress.append(progressFill);

  bar.append(left, right, progress);
  root.replaceChildren(scrim, bar);
}
