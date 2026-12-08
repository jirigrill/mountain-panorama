import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import { CONDITIONS_MAX_AGE_MS, CONDITIONS_TIMEOUT_MS } from "../src/conditions/client.js";
import type { FetchFn, Overlay, ViewerState } from "../src/contracts.js";
import { createOverlayView } from "../src/ui/overlay-view.js";
import { DWELL_MS, PRELOAD_LEAD_MS, ViewerController } from "../src/viewer/viewer.js";
import {
  confirmLive,
  createFakeFactory,
  slotAt,
  type FakeVideoSlot,
} from "./support/fake-video-slot.js";
import { createFakeConditionsFetch } from "./support/fake-conditions-fetch.js";

const NOW_MS = Date.UTC(2026, 11, 7, 15, 0, 0);
const PRELOAD_AFTER_MS = DWELL_MS - PRELOAD_LEAD_MS;

const startedViewers: ViewerController[] = [];

afterEach(() => {
  for (const viewer of startedViewers.splice(0)) {
    viewer.destroy();
  }
  vi.useRealTimers();
});

function startViewer(fetchFn: FetchFn): {
  viewer: ViewerController;
  slots: FakeVideoSlot[];
  emitted: ViewerState[];
} {
  const { factory, slots } = createFakeFactory();
  const viewer = new ViewerController({
    catalog: CATALOG,
    createVideoSlot: factory,
    fetch: fetchFn,
  });
  const emitted: ViewerState[] = [];
  viewer.subscribe((state) => emitted.push(state));
  viewer.start();
  startedViewers.push(viewer);
  return { viewer, slots, emitted };
}

function spotIdAt(index: number): string {
  const spot = CATALOG.spots[index];
  if (spot === undefined) {
    throw new Error(`Expected a Catalog Spot at index ${String(index)}`);
  }
  return spot.id;
}

function overlayOf(viewer: ViewerController): Overlay {
  const overlay = viewer.getState().overlay;
  if (overlay === null) {
    throw new Error("Expected a rendered Overlay");
  }
  return overlay;
}

async function flushConditions(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe("ViewerController Conditions pre-fetch", () => {
  it("fetches on demand for the initial Spot and the incoming Spot at the preload lead", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer, slots } = startViewer(conditionsFetch.fetch);
    confirmLive(slotAt(slots, 0));

    expect(conditionsFetch.calls.map((call) => call.spotId)).toEqual([spotIdAt(0)]);

    conditionsFetch.calls[0]?.resolve({
      temperatureC: -4.2,
      snowDepthCm: 112,
      windSpeedMs: 9,
      weatherCondition: "Sněžení",
      fetchedAtMs: NOW_MS,
    });
    await flushConditions();

    expect(overlayOf(viewer)).toEqual({
      name: CATALOG.spots[0]?.name,
      region: CATALOG.spots[0]?.region,
      feedType: "live",
      elevationMeters: 1312,
      operator: "NETAIR, s.r.o.",
      conditions: {
        temperatureC: -4.2,
        snowDepthCm: 112,
        windSpeedMs: 9,
        weatherCondition: "Sněžení",
        fetchedAtMs: NOW_MS,
      },
    });
    expect(createOverlayView(overlayOf(viewer), NOW_MS).metrics).toEqual([
      { key: "temperature", label: "Teplota", value: "-4,2 °C" },
      { key: "snow", label: "Sníh", value: "112 cm" },
      { key: "wind", label: "Vítr", value: "9,0 m/s" },
      { key: "weather", label: "Počasí", value: "Sněžení" },
    ]);

    vi.advanceTimersByTime(PRELOAD_AFTER_MS - 1);
    expect(conditionsFetch.calls).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(conditionsFetch.calls.map((call) => call.spotId)).toEqual([spotIdAt(0), spotIdAt(1)]);

    conditionsFetch.calls[1]?.resolve({
      temperatureC: 2.5,
      windSpeedMs: 3.2,
      fetchedAtMs: NOW_MS,
    });
    await flushConditions();
    confirmLive(slotAt(slots, 1));

    vi.advanceTimersByTime(PRELOAD_LEAD_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(overlayOf(viewer).conditions).toEqual({
      temperatureC: 2.5,
      windSpeedMs: 3.2,
      fetchedAtMs: NOW_MS,
    });

    // Committing the standby reuses the pre-fetched snapshot; it must not refetch.
    expect(conditionsFetch.calls).toHaveLength(2);
  });

  it("omits zero-snow depth and unavailable fields from the Overlay state and view", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer } = startViewer(conditionsFetch.fetch);

    conditionsFetch.calls[0]?.resolve({
      temperatureC: 12.4,
      snowDepthCm: 0,
      weatherCondition: "Jasno",
      fetchedAtMs: NOW_MS,
    });
    await flushConditions();

    expect(overlayOf(viewer).conditions).toEqual({
      temperatureC: 12.4,
      weatherCondition: "Jasno",
      fetchedAtMs: NOW_MS,
    });
    const metrics = createOverlayView(overlayOf(viewer), NOW_MS).metrics;
    expect(metrics.map((metric) => metric.key)).toEqual(["temperature", "weather"]);
    expect(JSON.stringify(viewer.getState())).not.toContain("--");
  });

  it("never displays readings that are already stale when the response arrives", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer } = startViewer(conditionsFetch.fetch);

    conditionsFetch.calls[0]?.resolve({
      temperatureC: -4.2,
      snowDepthCm: 112,
      weatherCondition: "Sněžení",
      fetchedAtMs: NOW_MS - CONDITIONS_MAX_AGE_MS - 1,
    });
    await flushConditions();

    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));
    expect(overlayOf(viewer).conditions).toBeUndefined();
    expect(createOverlayView(overlayOf(viewer), NOW_MS).metrics).toEqual([]);
  });

  it("keeps Spot identity and live video when Conditions arrive as an empty snapshot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer } = startViewer(conditionsFetch.fetch);

    conditionsFetch.calls[0]?.resolve({ fetchedAtMs: NOW_MS });
    await flushConditions();

    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(overlayOf(viewer).conditions).toBeUndefined();
    expect(createOverlayView(overlayOf(viewer), NOW_MS).metrics).toEqual([]);
  });
});

describe("ViewerController weather-outage resilience", () => {
  it("switches Spots on schedule when /api/conditions returns HTTP errors", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer, slots } = startViewer(conditionsFetch.fetch);
    confirmLive(slotAt(slots, 0));

    conditionsFetch.calls[0]?.httpError(503);
    await flushConditions();
    expect(overlayOf(viewer).conditions).toBeUndefined();

    vi.advanceTimersByTime(PRELOAD_AFTER_MS);
    expect(conditionsFetch.calls.map((call) => call.spotId)).toEqual([spotIdAt(0), spotIdAt(1)]);
    conditionsFetch.calls[1]?.httpError(500);
    await flushConditions();
    confirmLive(slotAt(slots, 1));

    vi.advanceTimersByTime(PRELOAD_LEAD_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(slotAt(slots, 1).activated).toBe(true);
    expect(overlayOf(viewer).conditions).toBeUndefined();
  });

  it("survives network rejections without rejecting or blocking the transition", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer, slots, emitted } = startViewer(conditionsFetch.fetch);
    confirmLive(slotAt(slots, 0));

    conditionsFetch.calls[0]?.reject(new Error("network down"));
    await flushConditions();

    vi.advanceTimersByTime(PRELOAD_AFTER_MS);
    conditionsFetch.calls[1]?.reject(new Error("network down"));
    await flushConditions();
    confirmLive(slotAt(slots, 1));

    vi.advanceTimersByTime(PRELOAD_LEAD_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(emitted.every((state) => !state.totalOutage)).toBe(true);
    expect(overlayOf(viewer).conditions).toBeUndefined();
  });

  it("times out stalled Conditions requests without delaying the Spot transition", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer, slots } = startViewer(conditionsFetch.fetch);
    confirmLive(slotAt(slots, 0));

    // Neither request is answered; both requests remain pending.
    vi.advanceTimersByTime(PRELOAD_AFTER_MS);
    confirmLive(slotAt(slots, 1));

    vi.advanceTimersByTime(CONDITIONS_TIMEOUT_MS);
    expect(conditionsFetch.calls[0]?.signal?.aborted).toBe(true);
    expect(conditionsFetch.calls[1]?.signal?.aborted).toBe(true);

    vi.advanceTimersByTime(PRELOAD_LEAD_MS - CONDITIONS_TIMEOUT_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(overlayOf(viewer).conditions).toBeUndefined();
  });

  it("updates the active Overlay asynchronously without touching the current video slot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const conditionsFetch = createFakeConditionsFetch();
    const { viewer, slots } = startViewer(conditionsFetch.fetch);
    confirmLive(slotAt(slots, 0));

    const activeSlot = slotAt(slots, 0);
    const slotCount = slots.length;
    expect(overlayOf(viewer).conditions).toBeUndefined();

    conditionsFetch.calls[0]?.resolve({
      temperatureC: -1.5,
      weatherCondition: "Mlha",
      fetchedAtMs: NOW_MS,
    });
    await flushConditions();

    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));
    expect(viewer.getState().streamHealth).toBe("live");
    expect(overlayOf(viewer).conditions).toEqual({
      temperatureC: -1.5,
      weatherCondition: "Mlha",
      fetchedAtMs: NOW_MS,
    });
    expect(slots).toHaveLength(slotCount);
    expect(activeSlot.destroyed).toBe(false);
    expect(activeSlot.activated).toBe(true);
  });
});
