import type { Overlay } from "../contracts.js";

/**
 * Minimal Variant A Czech lower-third: frosted dark-glass plate with an
 * alpine-blue accent stripe, uppercase region kicker, Spot name, and LIVE badge.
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
  bar.append(identity, createLiveBadge(overlay.feedType));
  root.append(scrim, bar);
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
