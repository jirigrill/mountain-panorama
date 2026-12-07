import { CATALOG } from "./catalog.js";
import { createOverlayRenderer } from "./ui/overlay.js";
import { createHlsVideoSlotFactory } from "./video/hls-video-slot.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");

if (stage === null || overlayRoot === null) {
  throw new Error("Mountain Panorama root elements are missing");
}

const viewer = new ViewerController({
  catalog: CATALOG,
  createVideoSlot: createHlsVideoSlotFactory(stage),
});

viewer.subscribe(createOverlayRenderer(overlayRoot));
viewer.start();
