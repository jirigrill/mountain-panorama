import { CATALOG } from "./catalog.js";
import type { NetworkStatus } from "./contracts.js";
import { createOutageRenderer } from "./ui/outage.js";
import { createOverlayRenderer } from "./ui/overlay.js";
import { createHlsVideoSlotFactory } from "./video/hls-video-slot.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");
const statusRoot = document.querySelector<HTMLElement>("#status-root");

if (stage === null || overlayRoot === null || statusRoot === null) {
  throw new Error("Mountain Panorama root elements are missing");
}

const browserNetwork: NetworkStatus = {
  onOnline(listener) {
    window.addEventListener("online", listener);
    return () => {
      window.removeEventListener("online", listener);
    };
  },
};

const viewer = new ViewerController({
  catalog: CATALOG,
  createVideoSlot: createHlsVideoSlotFactory(stage),
  fetch: (input, init) => globalThis.fetch(input, init),
  network: browserNetwork,
});

viewer.subscribe(createOverlayRenderer(overlayRoot));
viewer.subscribe(createOutageRenderer(statusRoot));
viewer.start();
