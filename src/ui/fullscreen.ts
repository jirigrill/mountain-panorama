import type { FullscreenHost, FullscreenState, Logger } from "../contracts.js";

export const DEFAULT_FULLSCREEN_IDLE_MS = 3_000;

export const FULLSCREEN_ENTER_LABEL = "Celá obrazovka";
export const FULLSCREEN_EXIT_LABEL = "Ukončit celou obrazovku";

const EXPAND_ICON_SVG =
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<path d="M8 3H5a2 2 0 0 0-2 2v3"/>` +
  `<path d="M21 8V5a2 2 0 0 0-2-2h-3"/>` +
  `<path d="M3 16v3a2 2 0 0 0 2 2h3"/>` +
  `<path d="M16 21h3a2 2 0 0 0 2-2v-3"/>` +
  `</svg>`;

const COLLAPSE_ICON_SVG =
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<path d="M8 3v3a2 2 0 0 1-2 2H3"/>` +
  `<path d="M21 8h-3a2 2 0 0 1-2-2V3"/>` +
  `<path d="M3 16h3a2 2 0 0 1 2 2v3"/>` +
  `<path d="M16 21v-3a2 2 0 0 1 2-2h3"/>` +
  `</svg>`;

export interface FullscreenControllerOptions {
  host: FullscreenHost;
  onState: (state: FullscreenState) => void;
  log?: Logger;
  idleTimeoutMs?: number;
}

export interface ShortcutKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export function isFullscreenShortcut(
  event: ShortcutKeyEvent,
  isEditableTarget: boolean,
): boolean {
  if (isEditableTarget || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  return event.key === "f" || event.key === "F";
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

/**
 * Coordinates browser fullscreen state and idle auto-hide for the standalone
 * top-right toggle button and fullscreen cursor.
 */
export class FullscreenController {
  private readonly host: FullscreenHost;
  private readonly onState: (state: FullscreenState) => void;
  private readonly log: Logger | undefined;
  private readonly idleTimeoutMs: number;

  private started = false;
  private active = false;
  private idle = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeHost: (() => void) | null = null;

  constructor(options: FullscreenControllerOptions) {
    this.host = options.host;
    this.onState = options.onState;
    this.log = options.log;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_FULLSCREEN_IDLE_MS;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;

    if (!this.host.isSupported) {
      this.emit();
      return;
    }

    this.active = this.host.isFullscreen();
    this.idle = false;
    this.unsubscribeHost = this.host.onChange(() => {
      this.active = this.host.isFullscreen();
      this.log?.info("fullscreen.change", { active: this.active });
      this.idle = false;
      this.armIdleTimer();
      this.emit();
    });
    this.armIdleTimer();
    this.emit();
  }

  handleActivity(): void {
    if (!this.started || !this.host.isSupported) {
      return;
    }
    const wasIdle = this.idle;
    this.idle = false;
    this.armIdleTimer();
    if (wasIdle) {
      this.emit();
    }
  }

  async toggle(): Promise<void> {
    if (!this.started || !this.host.isSupported) {
      return;
    }
    this.handleActivity();
    const targetFullscreen = !this.host.isFullscreen();
    try {
      if (targetFullscreen) {
        await this.host.enter();
      } else {
        await this.host.exit();
      }
    } catch (error: unknown) {
      this.log?.warn("fullscreen.toggle_failed", {
        targetFullscreen,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  destroy(): void {
    this.clearIdleTimer();
    this.unsubscribeHost?.();
    this.unsubscribeHost = null;
    this.started = false;
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.idle = true;
      this.emit();
    }, this.idleTimeoutMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private emit(): void {
    if (!this.host.isSupported) {
      this.onState({
        supported: false,
        active: false,
        controlVisible: false,
        cursorHidden: false,
      });
      return;
    }
    this.onState({
      supported: true,
      active: this.active,
      controlVisible: !this.idle,
      cursorHidden: this.active && this.idle,
    });
  }
}

export class BrowserFullscreenHost implements FullscreenHost {
  get isSupported(): boolean {
    return (
      document.fullscreenEnabled &&
      typeof document.documentElement.requestFullscreen === "function"
    );
  }

  isFullscreen(): boolean {
    return document.fullscreenElement !== null;
  }

  enter(): Promise<void> {
    return document.documentElement.requestFullscreen();
  }

  exit(): Promise<void> {
    return document.exitFullscreen();
  }

  onChange(handler: () => void): () => void {
    document.addEventListener("fullscreenchange", handler);
    return () => {
      document.removeEventListener("fullscreenchange", handler);
    };
  }
}

/**
 * Renders the top-right frosted glass fullscreen toggle icon and syncs the
 * document-level idle cursor class. Reuses the button element so CSS opacity
 * transitions remain smooth.
 */
export function renderFullscreenControl(
  root: HTMLElement,
  state: FullscreenState,
  onToggle: () => void,
): void {
  document.documentElement.classList.toggle(
    "fullscreen-cursor-hidden",
    state.cursorHidden,
  );

  const existing = root.querySelector<HTMLButtonElement>(".fullscreen-button");
  if (!state.supported) {
    existing?.remove();
    return;
  }

  const label = state.active ? FULLSCREEN_EXIT_LABEL : FULLSCREEN_ENTER_LABEL;
  const iconSvg = state.active ? COLLAPSE_ICON_SVG : EXPAND_ICON_SVG;

  let button = existing;
  if (button === null) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "fullscreen-button";

    const icon = document.createElement("span");
    icon.className = "fullscreen-icon";
    icon.setAttribute("aria-hidden", "true");

    const tooltip = document.createElement("span");
    tooltip.className = "fullscreen-tooltip";

    button.append(icon, tooltip);
    button.addEventListener("click", onToggle);
    root.append(button);
  }

  const iconEl = button.querySelector<HTMLElement>(".fullscreen-icon");
  if (iconEl !== null && button.dataset.active !== String(state.active)) {
    iconEl.innerHTML = iconSvg;
    button.dataset.active = String(state.active);
  }

  const tooltipEl = button.querySelector<HTMLElement>(".fullscreen-tooltip");
  if (tooltipEl !== null) {
    tooltipEl.textContent = `${label} (F)`;
  }

  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(state.active));
  button.classList.toggle("is-idle", !state.controlVisible);
}
