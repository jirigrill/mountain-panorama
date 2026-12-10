import "./styles.css";
import { CATALOG } from "./catalog.js";
import type { Overlay } from "./contracts.js";
import { HlsVideoSlotFactory } from "./video/hls-video-slot.js";
import { renderDwellProgress, renderOverlay } from "./ui/overlay.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");

if (!stage || !overlayRoot) {
  throw new Error("Mountain Panorama root elements are missing");
}

let renderedOverlay: Overlay | null | undefined;

const viewer = new ViewerController({
  catalog: CATALOG,
  slots: new HlsVideoSlotFactory(stage),
  fetch,
  onState: (state) => {
    if (state.overlay !== renderedOverlay) {
      renderedOverlay = state.overlay;
      renderOverlay(overlayRoot, state.overlay);
    }
    renderDwellProgress(overlayRoot, state.dwellProgress);
  },
});

viewer.start();
