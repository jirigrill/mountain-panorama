import type { ViewerState } from "../contracts.js";

const OUTAGE_MESSAGE = "Připojování ke kamerám z hor…";

/**
 * Renders the calm, centered Czech total-outage screen while every Spot is
 * unavailable. The slow spinner is deliberately subtle; the screen never
 * reloads the page and disappears as soon as a Spot confirms playback.
 */
export function createOutageRenderer(root: HTMLElement): (state: ViewerState) => void {
  let lastVisible: boolean | null = null;

  return (state) => {
    if (state.totalOutage === lastVisible) {
      return;
    }
    lastVisible = state.totalOutage;
    if (state.totalOutage) {
      root.replaceChildren(createOutageScreen());
      return;
    }
    root.replaceChildren();
  };
}

function createOutageScreen(): HTMLElement {
  const screen = document.createElement("section");
  screen.className = "outage-screen";
  screen.setAttribute("role", "status");
  screen.setAttribute("aria-live", "polite");

  const spinner = document.createElement("div");
  spinner.className = "outage-spinner";
  spinner.setAttribute("aria-hidden", "true");

  const message = document.createElement("p");
  message.className = "outage-message";
  message.textContent = OUTAGE_MESSAGE;

  screen.append(spinner, message);
  return screen;
}
