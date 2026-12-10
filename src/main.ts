import "./styles.css";
import { CATALOG } from "./catalog.js";
import { HlsVideoSlotFactory } from "./video/hls-video-slot.js";
import { renderOverlay } from "./ui/overlay.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");

if (!stage || !overlayRoot) {
  throw new Error("Mountain Panorama root elements are missing");
}

const viewer = new ViewerController({
  catalog: CATALOG,
  slots: new HlsVideoSlotFactory(stage),
  onState: (state) => {
    renderOverlay(overlayRoot, state.overlay);
  },
});

viewer.start();
