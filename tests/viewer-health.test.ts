import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type { Catalog, NetworkStatus, ViewerState } from "../src/contracts.js";
import {
  COOLDOWN_STEPS_MS,
  CROSSFADE_MS,
  DWELL_MS,
  OUTAGE_BACKOFF_MS,
  PRELOAD_LEAD_MS,
  STALL_TIMEOUT_MS,
  STARTUP_TIMEOUT_MS,
  ViewerController,
} from "../src/viewer/viewer.js";
import {
  confirmLive,
  createFakeFactory,
  failSlot,
  slotAt,
  stallSlot,
  type FakeVideoSlot,
} from "./support/fake-video-slot.js";
import { unavailableFetch } from "./support/fake-conditions-fetch.js";

const TWO_SPOT_CATALOG: Catalog = { spots: CATALOG.spots.slice(0, 2) };

const startedViewers: ViewerController[] = [];

afterEach(() => {
  for (const viewer of startedViewers.splice(0)) {
    viewer.destroy();
  }
  vi.useRealTimers();
});

function idAt(index: number): string | undefined {
  return CATALOG.spots[index]?.id;
}

function createFakeNetwork(): {
  network: NetworkStatus;
  goOnline: () => void;
  listenerCount: () => number;
} {
  const listeners = new Set<() => void>();
  return {
    network: {
      onOnline(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    goOnline() {
      for (const listener of [...listeners]) {
        listener();
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function startViewer(options: { catalog?: Catalog; network?: NetworkStatus } = {}): {
  viewer: ViewerController;
  slots: FakeVideoSlot[];
  emitted: ViewerState[];
} {
  const { factory, slots } = createFakeFactory();
  const viewer = new ViewerController({
    catalog: options.catalog ?? CATALOG,
    createVideoSlot: factory,
    fetch: unavailableFetch,
    network: options.network,
  });
  const emitted: ViewerState[] = [];
  viewer.subscribe((state) => emitted.push(state));
  viewer.start();
  startedViewers.push(viewer);
  return { viewer, slots, emitted };
}

describe("ViewerController resilience configuration", () => {
  it("uses an 8 s startup timeout, a 5 s stall timeout, 5→15→30 min cooldowns, and 15→30→60 s outage backoff", () => {
    expect(STARTUP_TIMEOUT_MS).toBe(8_000);
    expect(STALL_TIMEOUT_MS).toBe(5_000);
    expect(COOLDOWN_STEPS_MS).toEqual([300_000, 900_000, 1_800_000]);
    expect(OUTAGE_BACKOFF_MS).toEqual([15_000, 30_000, 60_000]);
  });
});

describe("ViewerController standby health", () => {
  it("skips a standby feed that exceeds the 8 s startup timeout while the active Spot stays visible", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);

    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1);
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).destroyed).toBe(false);

    vi.advanceTimersByTime(1);
    expect(slotAt(slots, 1).destroyed).toBe(true);
    expect(slots).toHaveLength(3);
    expect(slotAt(slots, 2).feed).toEqual(CATALOG.spots[2]?.feed);
    expect(viewer.getState().spot?.id).toBe(idAt(0));
    expect(viewer.getState().streamHealth).toBe("live");

    // The retry confirms after the dwell expired and is committed immediately.
    confirmLive(slotAt(slots, 2));
    expect(viewer.getState().spot?.id).toBe(idAt(2));
    expect(emitted.map((state) => state.spot?.id)).toEqual([idAt(0), idAt(2)]);
  });

  it("ignores startup stall events before a standby confirms playback", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    stallSlot(slotAt(slots, 1));

    expect(slotAt(slots, 1).destroyed).toBe(false);
    expect(viewer.getState().spot?.id).toBe(idAt(0));
    expect(slots).toHaveLength(2);
  });
});

describe("ViewerController active health", () => {
  it("switches early to the next healthy Spot when the active feed stalls for 5 s", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    stallSlot(slotAt(slots, 0));
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(slots).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);
    expect(viewer.getState().spot?.id).toBe(idAt(0));

    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(idAt(1));
    expect(viewer.getState().streamHealth).toBe("live");

    // The switch happened at the 5 s mark, well before the 20 s dwell.
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(CROSSFADE_MS - 1);
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(slotAt(slots, 0).destroyed).toBe(true);

    expect(emitted.map((state) => state.streamHealth)).toEqual([
      "live",
      "unavailable",
      "live",
    ]);
  });

  it("skips the initial active feed that never confirms within 8 s", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1);
    expect(slots).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);

    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(idAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
  });

  it("switches early and marks the Spot unavailable when the active feed errors", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    failSlot(slotAt(slots, 0));
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);

    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(idAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
  });
});

describe("ViewerController cooldowns", () => {
  it("skips an unavailable Spot during its 5-minute cooldown and retries it afterwards", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer({ catalog: TWO_SPOT_CATALOG });

    confirmLive(slotAt(slots, 0));
    failSlot(slotAt(slots, 0));
    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(idAt(1));
    expect(slots).toHaveLength(2);

    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0] - 1);
    expect(slots).toHaveLength(2);
    expect(viewer.getState().spot?.id).toBe(idAt(1));

    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(3);
    expect(slotAt(slots, 2).feed).toEqual(TWO_SPOT_CATALOG.spots[0]?.feed);
    confirmLive(slotAt(slots, 2));
    expect(viewer.getState().spot?.id).toBe(idAt(0));
  });

  it("escalates the cooldown 5 → 15 → 30 minutes and caps at 30 minutes", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer({ catalog: TWO_SPOT_CATALOG });

    confirmLive(slotAt(slots, 0));
    failSlot(slotAt(slots, 0));
    confirmLive(slotAt(slots, 1));

    // 5 min: the Spot is retried and fails again.
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0]);
    expect(slots).toHaveLength(3);
    failSlot(slotAt(slots, 2));
    expect(viewer.getState().spot?.id).toBe(idAt(1));

    // 15 min: no retry before the second cooldown elapses.
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[1] - 1);
    expect(slots).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(4);
    failSlot(slotAt(slots, 3));

    // 30 min: no retry before the third cooldown elapses.
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[2] - 1);
    expect(slots).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(5);
    failSlot(slotAt(slots, 4));

    // Subsequent failures stay capped at 30 minutes.
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[2] - 1);
    expect(slots).toHaveLength(5);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(6);
    confirmLive(slotAt(slots, 5));
    expect(viewer.getState().spot?.id).toBe(idAt(0));
  });

  it("resets the exponential cooldown once a Spot confirms live again", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer({ catalog: TWO_SPOT_CATALOG });

    confirmLive(slotAt(slots, 0));
    failSlot(slotAt(slots, 0));
    confirmLive(slotAt(slots, 1));

    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0]);
    expect(slots).toHaveLength(3);
    confirmLive(slotAt(slots, 2));
    expect(viewer.getState().spot?.id).toBe(idAt(0));

    // The next failure starts a fresh 5-minute cooldown instead of 15 minutes.
    failSlot(slotAt(slots, 2));
    confirmLive(slotAt(slots, 3));
    vi.advanceTimersByTime(COOLDOWN_STEPS_MS[0] - 1);
    expect(slots).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(5);
    confirmLive(slotAt(slots, 4));
    expect(viewer.getState().spot?.id).toBe(idAt(0));
  });
});

describe("ViewerController total outage", () => {
  function enterOutage(): {
    viewer: ViewerController;
    slots: FakeVideoSlot[];
    emitted: ViewerState[];
  } {
    const started = startViewer({ catalog: TWO_SPOT_CATALOG });
    confirmLive(slotAt(started.slots, 0));
    failSlot(slotAt(started.slots, 0));
    failSlot(slotAt(started.slots, 1));
    return started;
  }

  it("enters the calm total-outage state when every Spot is unavailable", () => {
    vi.useFakeTimers();
    const { viewer, emitted } = enterOutage();

    expect(viewer.getState().totalOutage).toBe(true);
    expect(viewer.getState().spot).toBeNull();
    expect(viewer.getState().overlay).toBeNull();
    expect(viewer.getState().streamHealth).toBe("unavailable");
    expect(emitted.map((state) => state.totalOutage)).toEqual([false, false, true]);
  });

  it("retries total outage with 15 s → 30 s → 60 s capped backoff and resumes once live", () => {
    vi.useFakeTimers();
    const { viewer, slots } = enterOutage();
    expect(slots).toHaveLength(2);

    vi.advanceTimersByTime(OUTAGE_BACKOFF_MS[0] - 1);
    expect(slots).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(3);
    expect(slotAt(slots, 2).feed).toEqual(TWO_SPOT_CATALOG.spots[0]?.feed);
    failSlot(slotAt(slots, 2));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_MS[1] - 1);
    expect(slots).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(4);
    expect(slotAt(slots, 3).feed).toEqual(TWO_SPOT_CATALOG.spots[1]?.feed);
    failSlot(slotAt(slots, 3));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_MS[2] - 1);
    expect(slots).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(5);
    failSlot(slotAt(slots, 4));

    // Another 60 s retry proves the backoff stays capped.
    vi.advanceTimersByTime(OUTAGE_BACKOFF_MS[2] - 1);
    expect(slots).toHaveLength(5);
    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(6);
    failSlot(slotAt(slots, 5));

    vi.advanceTimersByTime(OUTAGE_BACKOFF_MS[2]);
    expect(slots).toHaveLength(7);

    confirmLive(slotAt(slots, 6));
    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().spot?.id).toBe(idAt(0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(slotAt(slots, 6).activated).toBe(true);
  });

  it("retries immediately when the browser online event fires during total outage", () => {
    vi.useFakeTimers();
    const network = createFakeNetwork();
    const { viewer, slots } = startViewer({
      catalog: TWO_SPOT_CATALOG,
      network: network.network,
    });

    confirmLive(slotAt(slots, 0));
    failSlot(slotAt(slots, 0));
    failSlot(slotAt(slots, 1));
    expect(viewer.getState().totalOutage).toBe(true);
    expect(slots).toHaveLength(2);

    vi.advanceTimersByTime(5_000);
    expect(slots).toHaveLength(2);

    network.goOnline();
    expect(slots).toHaveLength(3);
    confirmLive(slotAt(slots, 2));
    expect(viewer.getState().totalOutage).toBe(false);
    expect(viewer.getState().spot?.id).toBe(idAt(0));
    expect(slotAt(slots, 2).activated).toBe(true);
  });

  it("unsubscribes from the online signal on teardown", () => {
    const network = createFakeNetwork();
    const { viewer } = startViewer({ catalog: TWO_SPOT_CATALOG, network: network.network });
    expect(network.listenerCount()).toBe(1);

    viewer.destroy();
    expect(network.listenerCount()).toBe(0);
  });
});
