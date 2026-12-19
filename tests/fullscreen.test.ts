import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FullscreenHost, FullscreenState, Logger } from "../src/contracts.js";
import {
  DEFAULT_FULLSCREEN_IDLE_MS,
  FullscreenController,
  isFullscreenShortcut,
} from "../src/ui/fullscreen.js";

class FakeFullscreenHost implements FullscreenHost {
  readonly isSupported: boolean;
  fullscreen = false;
  enterCalls = 0;
  exitCalls = 0;
  enterError: Error | null = null;
  exitError: Error | null = null;
  private listeners = new Set<() => void>();

  constructor(supported = true) {
    this.isSupported = supported;
  }

  isFullscreen(): boolean {
    return this.fullscreen;
  }

  enter(): Promise<void> {
    this.enterCalls += 1;
    if (this.enterError !== null) {
      return Promise.reject(this.enterError);
    }
    this.fullscreen = true;
    this.emitChange();
    return Promise.resolve();
  }

  exit(): Promise<void> {
    this.exitCalls += 1;
    if (this.exitError !== null) {
      return Promise.reject(this.exitError);
    }
    this.fullscreen = false;
    this.emitChange();
    return Promise.resolve();
  }

  onChange(handler: () => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  emitChange(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}

describe("FullscreenController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("hides control and cursor when Fullscreen API is unavailable", async () => {
    const host = new FakeFullscreenHost(false);
    const states: FullscreenState[] = [];
    const controller = new FullscreenController({
      host,
      onState: (state) => {
        states.push(state);
      },
    });

    controller.start();
    controller.handleActivity();
    await controller.toggle();
    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS * 2);

    expect(states).toEqual([
      {
        supported: false,
        active: false,
        controlVisible: false,
        cursorHidden: false,
      },
    ]);
    expect(host.enterCalls).toBe(0);
    expect(host.listenerCount).toBe(0);
  });

  it("hides only the button after idle in windowed mode, and hides cursor too in fullscreen", async () => {
    const host = new FakeFullscreenHost(true);
    const states: FullscreenState[] = [];
    const controller = new FullscreenController({
      host,
      onState: (state) => {
        states.push(state);
      },
    });

    controller.start();
    expect(states.at(-1)).toEqual({
      supported: true,
      active: false,
      controlVisible: true,
      cursorHidden: false,
    });

    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS);
    expect(states.at(-1)).toEqual({
      supported: true,
      active: false,
      controlVisible: false,
      cursorHidden: false,
    });

    await controller.toggle();
    expect(host.enterCalls).toBe(1);
    expect(states.at(-1)).toEqual({
      supported: true,
      active: true,
      controlVisible: true,
      cursorHidden: false,
    });

    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS);
    expect(states.at(-1)).toEqual({
      supported: true,
      active: true,
      controlVisible: false,
      cursorHidden: true,
    });

    controller.handleActivity();
    expect(states.at(-1)).toEqual({
      supported: true,
      active: true,
      controlVisible: true,
      cursorHidden: false,
    });

    await controller.toggle();
    expect(host.exitCalls).toBe(1);
    expect(states.at(-1)).toEqual({
      supported: true,
      active: false,
      controlVisible: true,
      cursorHidden: false,
    });

    controller.destroy();
  });

  it("resets the idle timer on repeated pointer activity", () => {
    const host = new FakeFullscreenHost(true);
    const states: FullscreenState[] = [];
    const controller = new FullscreenController({
      host,
      onState: (state) => {
        states.push(state);
      },
    });

    controller.start();
    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS - 500);
    controller.handleActivity();
    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS - 500);

    expect(states.at(-1)?.controlVisible).toBe(true);

    vi.advanceTimersByTime(500);
    expect(states.at(-1)?.controlVisible).toBe(false);

    controller.destroy();
  });

  it("logs a warning when enter() or exit() rejects", async () => {
    const host = new FakeFullscreenHost(true);
    host.enterError = new Error("Permissions check failed");
    const warnings: Array<{ event: string; details: unknown }> = [];
    const log: Logger = {
      info: () => undefined,
      warn: (event, details) => {
        warnings.push({ event, details });
      },
    };
    const controller = new FullscreenController({
      host,
      log,
      onState: () => undefined,
    });

    controller.start();
    await controller.toggle();

    expect(warnings).toEqual([
      {
        event: "fullscreen.toggle_failed",
        details: {
          targetFullscreen: true,
          error: "Permissions check failed",
        },
      },
    ]);

    controller.destroy();
  });

  it("cleans up listeners and idle timers on destroy()", () => {
    const host = new FakeFullscreenHost(true);
    const states: FullscreenState[] = [];
    const controller = new FullscreenController({
      host,
      onState: (state) => {
        states.push(state);
      },
    });

    controller.start();
    expect(host.listenerCount).toBe(1);

    controller.destroy();
    expect(host.listenerCount).toBe(0);

    const countAfterDestroy = states.length;
    vi.advanceTimersByTime(DEFAULT_FULLSCREEN_IDLE_MS * 2);
    expect(states.length).toBe(countAfterDestroy);
  });
});

describe("isFullscreenShortcut", () => {
  it("matches unmodified f / F outside editable elements", () => {
    expect(
      isFullscreenShortcut(
        { key: "f", ctrlKey: false, metaKey: false, altKey: false },
        false,
      ),
    ).toBe(true);
    expect(
      isFullscreenShortcut(
        { key: "F", ctrlKey: false, metaKey: false, altKey: false },
        false,
      ),
    ).toBe(true);
  });

  it("ignores editable targets, modifier combos, and other keys", () => {
    expect(
      isFullscreenShortcut(
        { key: "f", ctrlKey: false, metaKey: false, altKey: false },
        true,
      ),
    ).toBe(false);
    expect(
      isFullscreenShortcut(
        { key: "f", ctrlKey: true, metaKey: false, altKey: false },
        false,
      ),
    ).toBe(false);
    expect(
      isFullscreenShortcut(
        { key: "f", ctrlKey: false, metaKey: true, altKey: false },
        false,
      ),
    ).toBe(false);
    expect(
      isFullscreenShortcut(
        { key: "f", ctrlKey: false, metaKey: false, altKey: true },
        false,
      ),
    ).toBe(false);
    expect(
      isFullscreenShortcut(
        { key: "Escape", ctrlKey: false, metaKey: false, altKey: false },
        false,
      ),
    ).toBe(false);
  });
});
