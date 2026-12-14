import "./styles.css";
import { CATALOG } from "./catalog.js";
import type { Overlay } from "./contracts.js";
import { HtmlAudioSoundtrackPlayer } from "./audio/html-audio-player.js";
import { SoundtrackController } from "./audio/soundtrack.js";
import { SOUNDTRACK_TRACKS } from "./audio/tracks.js";
import { HlsVideoSlotFactory } from "./video/hls-video-slot.js";
import {
  renderDwellProgress,
  renderOverlay,
  renderTotalOutage,
  updateOverlay,
} from "./ui/overlay.js";
import { renderSoundtrackHint } from "./ui/soundtrack-hint.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");
const soundtrackHintRoot = document.querySelector<HTMLElement>("#soundtrack-hint-root");

if (!stage || !overlayRoot || !soundtrackHintRoot) {
  throw new Error("Mountain Panorama root elements are missing");
}

let renderedOverlay: Overlay | null | undefined;
let outageRendered = false;

const viewer = new ViewerController({
  catalog: CATALOG,
  slots: new HlsVideoSlotFactory(stage),
  fetch,
  onState: (state) => {
    if (state.totalOutage) {
      if (!outageRendered) {
        outageRendered = true;
        renderedOverlay = undefined;
        renderTotalOutage(overlayRoot);
      }
      return;
    }

    const overlay = state.overlay;
    if (overlay === null) {
      if (renderedOverlay !== null) {
        renderedOverlay = null;
        outageRendered = false;
        renderOverlay(overlayRoot, null);
      }
    } else if (overlay.name !== renderedOverlay?.name) {
      // A fresh Spot is the only case that replays the staggered entrance.
      renderedOverlay = overlay;
      outageRendered = false;
      renderOverlay(overlayRoot, overlay);
    } else if (overlay !== renderedOverlay) {
      // Same Spot: refresh text and metrics without rebuilding the lower-third or hairline.
      renderedOverlay = overlay;
      updateOverlay(overlayRoot, overlay);
    }
    renderDwellProgress(overlayRoot, state.dwellProgress);
  },
});

let unlockArmed = false;

function unlockOnGesture(): void {
  void soundtrack.unlock();
}

function armUnlockListeners(): void {
  if (unlockArmed) {
    return;
  }
  unlockArmed = true;
  document.addEventListener("pointerdown", unlockOnGesture);
  document.addEventListener("keydown", unlockOnGesture);
}

function disarmUnlockListeners(): void {
  if (!unlockArmed) {
    return;
  }
  unlockArmed = false;
  document.removeEventListener("pointerdown", unlockOnGesture);
  document.removeEventListener("keydown", unlockOnGesture);
}

const soundtrack = new SoundtrackController({
  onState: (state) => {
    renderSoundtrackHint(soundtrackHintRoot, state);
    if (state.hintVisible) {
      armUnlockListeners();
    } else {
      disarmUnlockListeners();
    }
  },
  player: new HtmlAudioSoundtrackPlayer(),
  rng: Math.random,
  tracks: SOUNDTRACK_TRACKS,
});

window.addEventListener("online", () => {
  viewer.handleOnline();
  soundtrack.handleOnline();
});
window.addEventListener("offline", () => {
  viewer.handleOffline();
});
document.addEventListener("visibilitychange", () => {
  viewer.handleVisibilityChange(document.hidden);
});

viewer.start(document.hidden);
soundtrack.start();
