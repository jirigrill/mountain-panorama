import "./styles.css";
import { CATALOG } from "./catalog.js";
import type { Overlay, SoundtrackState } from "./contracts.js";
import { createFrontendLogger } from "./logger.js";
import { createDevLogSink, installDevErrorListeners } from "./dev-log-bridge.js";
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
import {
  BrowserFullscreenHost,
  FullscreenController,
  isEditableEventTarget,
  isFullscreenShortcut,
  renderFullscreenControl,
} from "./ui/fullscreen.js";
import { renderSoundtrackHint } from "./ui/soundtrack-hint.js";
import { ViewerController } from "./viewer/viewer.js";

const stage = document.querySelector<HTMLElement>("#stage");
const overlayRoot = document.querySelector<HTMLElement>("#overlay-root");
const soundtrackHintRoot = document.querySelector<HTMLElement>("#soundtrack-hint-root");
const fullscreenControlRoot = document.querySelector<HTMLElement>("#fullscreen-control-root");

if (!stage || !overlayRoot || !soundtrackHintRoot || !fullscreenControlRoot) {
  throw new Error("Mountain Panorama root elements are missing");
}

let renderedOverlay: Overlay | null | undefined;
let outageRendered = false;
function safeLocalStorage(): Pick<Storage, "getItem"> | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const devLogSink = import.meta.env.DEV ? createDevLogSink() : undefined;
if (devLogSink !== undefined) {
  installDevErrorListeners(devLogSink);
}

const log = createFrontendLogger(
  {
    dev: import.meta.env.DEV,
    search: window.location.search,
    storage: safeLocalStorage(),
  },
  "frontend",
  { sink: devLogSink },
);

const viewer = new ViewerController({
  catalog: CATALOG,
  slots: new HlsVideoSlotFactory(stage),
  fetch,
  log,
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

let lastSoundtrackState: SoundtrackState | null = null;

const soundtrack = new SoundtrackController({
  onState: (state) => {
    if (
      lastSoundtrackState?.currentTrack?.id !== state.currentTrack?.id ||
      lastSoundtrackState?.playback !== state.playback ||
      lastSoundtrackState.hintVisible !== state.hintVisible
    ) {
      lastSoundtrackState = state;
      log.info("soundtrack.state", {
        track: state.currentTrack?.title ?? null,
        playback: state.playback,
        hintVisible: state.hintVisible,
      });
    }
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
  log.info("network.online");
  viewer.handleOnline();
  soundtrack.handleOnline();
});
window.addEventListener("offline", () => {
  log.warn("network.offline");
  viewer.handleOffline();
});
document.addEventListener("visibilitychange", () => {
  log.info("tab.visibility", { hidden: document.hidden });
  viewer.handleVisibilityChange(document.hidden);
});

const fullscreen = new FullscreenController({
  host: new BrowserFullscreenHost(),
  log,
  onState: (state) => {
    renderFullscreenControl(fullscreenControlRoot, state, () => {
      void fullscreen.toggle();
    });
  },
});

document.addEventListener(
  "pointermove",
  () => {
    fullscreen.handleActivity();
  },
  { passive: true },
);
document.addEventListener(
  "pointerdown",
  () => {
    fullscreen.handleActivity();
  },
  { passive: true },
);
document.addEventListener("keydown", (event) => {
  if (isFullscreenShortcut(event, isEditableEventTarget(event.target))) {
    event.preventDefault();
    void fullscreen.toggle();
  }
});

viewer.start(document.hidden);
soundtrack.start();
fullscreen.start();
