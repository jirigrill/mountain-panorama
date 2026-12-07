import type { Overlay, ViewerState } from "../contracts.js";

/**
 * Minimal Variant A Czech lower-third: uppercase region kicker, Spot name, and
 * a LIVE badge. Deliberately no metric slots in this ticket.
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
  bar.append(left, right);
  root.replaceChildren(scrim, bar);
}
