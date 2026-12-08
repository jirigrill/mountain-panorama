import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/catalog.js";
import type { ViewerState } from "../src/contracts.js";
import {
  CROSSFADE_MS,
  DWELL_MS,
  PRELOAD_LEAD_MS,
  STALL_TIMEOUT_MS,
  ViewerController,
} from "../src/viewer/viewer.js";
import {
  confirmLive,
  createFakeFactory,
  failSlot,
  recoverSlot,
  slotAt,
  stallSlot,
  type FakeVideoSlot,
} from "./support/fake-video-slot.js";
import { unavailableFetch } from "./support/fake-conditions-fetch.js";

// Independent source of truth for the deterministic region-grouped tour order.
// Deliberately not derived from CATALOG.spots so a Catalog reorder fails this test.
const EXPECTED_TOUR_IDS = [
  "lysa-hora-rokytnice",
  "dvoracky-panorama",
  "cerny-dul-lanovka",
  "paseky-nad-jizerou-lanovka",
  "vysoke-nad-jizerou-sachty",
  "klinovec-ptz-jachymovska",
  "klinovec-premostena",
  "bozi-dar-novako",
  "sport-areal-kliny",
  "praded-vysilac",
  "cervenohorske-sedlo-modra",
  "ramzova-horni-sjezdovka",
  "skipark-filipovice-horni-stanice",
  "skiareal-karolinka-ptz",
] as const;

const startedViewers: ViewerController[] = [];

afterEach(() => {
  for (const viewer of startedViewers.splice(0)) {
    viewer.destroy();
  }
  vi.useRealTimers();
});

function startViewer(): {
  viewer: ViewerController;
  slots: FakeVideoSlot[];
  emitted: ViewerState[];
} {
  const { factory, slots } = createFakeFactory();
  const viewer = new ViewerController({
    catalog: CATALOG,
    createVideoSlot: factory,
    fetch: unavailableFetch,
  });
  const emitted: ViewerState[] = [];
  viewer.subscribe((state) => emitted.push(state));
  viewer.start();
  startedViewers.push(viewer);
  return { viewer, slots, emitted };
}

function spotIdAt(index: number): string | undefined {
  return CATALOG.spots[index]?.id;
}

describe("ViewerController", () => {
  it("emits the initial ViewerState for the first Catalog Spot without network access", () => {
    const { viewer, slots, emitted } = startViewer();

    expect(emitted).toHaveLength(1);
    const state = emitted[0];
    expect(state).toEqual(viewer.getState());
    expect(state?.spot?.id).toBe("lysa-hora-rokytnice");
    expect(state?.overlay).toEqual({
      name: "Lysá hora (Rokytnice n. J.)",
      region: "Krkonoše",
      feedType: "live",
      elevationMeters: 1312,
      operator: "NETAIR, s.r.o.",
    });
    expect(state?.streamHealth).toBe("live");
    expect(state?.totalOutage).toBe(false);

    expect(slots).toHaveLength(1);
    expect(slots[0]?.feed).toEqual(CATALOG.spots[0]?.feed);
    expect(slots[0]?.callbacks).not.toBeNull();
  });

  it("reports a failed active feed as unavailable", () => {
    const { viewer, slots, emitted } = startViewer();

    slots[0]?.callbacks?.onError(new Error("stream failed"));

    expect(emitted.map((state) => state.streamHealth)).toEqual(["live", "unavailable"]);
    expect(viewer.getState().streamHealth).toBe("unavailable");
  });

  it("keeps a transient mid-playback stall live when playback recovers within 5 s", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    stallSlot(slotAt(slots, 0));
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    expect(viewer.getState().streamHealth).toBe("live");

    recoverSlot(slotAt(slots, 0));
    vi.advanceTimersByTime(1);
    expect(viewer.getState().streamHealth).toBe("live");
    expect(emitted.map((state) => state.streamHealth)).toEqual(["live"]);
  });

  it("does not create another VideoSlot when started twice", () => {
    const { viewer, slots } = startViewer();

    viewer.start();

    expect(slots).toHaveLength(1);
  });

  it("destroys the active VideoSlot and stops emitting after teardown", () => {
    const { viewer, slots, emitted } = startViewer();

    viewer.destroy();
    slots[0]?.callbacks?.onError(new Error("late error"));

    expect(slots[0]?.destroyed).toBe(true);
    expect(emitted).toHaveLength(1);
  });
});

describe("ViewerController cycling", () => {
  it("uses a fixed 20 s dwell, a 6–8 s preload lead, and a 900 ms crossfade", () => {
    expect(DWELL_MS).toBe(20_000);
    expect(PRELOAD_LEAD_MS).toBeGreaterThanOrEqual(6_000);
    expect(PRELOAD_LEAD_MS).toBeLessThanOrEqual(8_000);
    expect(CROSSFADE_MS).toBe(900);
  });

  it("preloads the next Spot in a hidden standby slot before the dwell expires and switches only after onLive", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    expect(slotAt(slots, 0).activated).toBe(true);

    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS - 1);
    expect(slots).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(slots).toHaveLength(2);
    expect(slotAt(slots, 1).feed).toEqual(CATALOG.spots[1]?.feed);
    expect(slotAt(slots, 1).activated).toBe(false);

    // The standby confirms playback early; the switch must still wait for the dwell to expire.
    confirmLive(slotAt(slots, 1));
    expect(slotAt(slots, 1).activated).toBe(false);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    vi.advanceTimersByTime(PRELOAD_LEAD_MS - 1);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    vi.advanceTimersByTime(1);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(slotAt(slots, 1).activated).toBe(true);
    expect(emitted.map((state) => state.spot?.id)).toEqual([spotIdAt(0), spotIdAt(1)]);

    // The outgoing slot stays visible for the 900 ms crossfade, then is torn down.
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(CROSSFADE_MS - 1);
    expect(slotAt(slots, 0).destroyed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(false);

    viewer.destroy();
  });

  it("waits for standby onLive when the dwell expires before playback confirms", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS);
    expect(slots).toHaveLength(2);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));

    viewer.destroy();
  });

  it("re-arms the dwell with a fresh start marker when no next Spot is eligible", () => {
    vi.useFakeTimers();
    const nowMs = Date.UTC(2026, 11, 7, 15, 0, 0);
    vi.setSystemTime(nowMs);

    const onlySpot = CATALOG.spots[0];
    if (onlySpot === undefined) {
      throw new Error("Expected a Catalog Spot");
    }
    const { factory, slots } = createFakeFactory();
    const viewer = new ViewerController({
      catalog: { spots: [onlySpot] },
      createVideoSlot: factory,
      fetch: unavailableFetch,
    });
    const emitted: ViewerState[] = [];
    viewer.subscribe((state) => emitted.push(state));
    viewer.start();
    startedViewers.push(viewer);
    confirmLive(slotAt(slots, 0));

    expect(emitted.at(-1)?.spot?.id).toBe(onlySpot.id);
    expect(emitted.at(-1)?.dwellStartedAtMs).toBe(nowMs);

    // Every expiry with no eligible candidate begins a fresh 20 s dwell and
    // must be observable so the Overlay can restart its progress animation.
    vi.advanceTimersByTime(DWELL_MS);
    expect(emitted.at(-1)?.spot?.id).toBe(onlySpot.id);
    expect(emitted.at(-1)?.dwellStartedAtMs).toBe(nowMs + DWELL_MS);

    vi.advanceTimersByTime(DWELL_MS);
    expect(emitted.at(-1)?.dwellStartedAtMs).toBe(nowMs + 2 * DWELL_MS);
  });

  it("cycles through every Catalog Spot in deterministic region-grouped order and wraps", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();
    confirmLive(slotAt(slots, 0));
    const visited = [viewer.getState().spot?.id];

    for (let step = 0; step < EXPECTED_TOUR_IDS.length; step += 1) {
      vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
      confirmLive(slotAt(slots, slots.length - 1));
      vi.advanceTimersByTime(PRELOAD_LEAD_MS);
      visited.push(viewer.getState().spot?.id);
    }

    expect(visited).toEqual([...EXPECTED_TOUR_IDS, EXPECTED_TOUR_IDS[0]]);

    viewer.destroy();
  });

  it("invisibly retries the next eligible candidate when preloaded standbys fail", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(slots).toHaveLength(2);

    // The first standby fails; the current Spot stays visible and the next
    // candidate starts loading immediately.
    failSlot(slotAt(slots, 1));
    expect(slotAt(slots, 1).destroyed).toBe(true);
    expect(slots).toHaveLength(3);
    expect(slotAt(slots, 2).feed).toEqual(CATALOG.spots[2]?.feed);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    // The second candidate also fails; the tour keeps trying without a black screen.
    failSlot(slotAt(slots, 2));
    expect(slotAt(slots, 2).destroyed).toBe(true);
    expect(slots).toHaveLength(4);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));

    // The third candidate confirms and is committed at dwell expiry.
    confirmLive(slotAt(slots, 3));
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(3));
    expect(emitted.map((state) => state.spot?.id)).toEqual([spotIdAt(0), spotIdAt(3)]);

    viewer.destroy();
  });

  it("does not commit a standby that stalls after confirming playback", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    confirmLive(slotAt(slots, 1));
    stallSlot(slotAt(slots, 1));
    expect(slotAt(slots, 1).destroyed).toBe(true);
    expect(slots).toHaveLength(3);

    // Dwell expiry must not commit the stalled standby; its Spot is skipped.
    vi.advanceTimersByTime(PRELOAD_LEAD_MS);
    expect(viewer.getState().spot?.id).toBe(spotIdAt(0));
    expect(slots).toHaveLength(3);

    confirmLive(slotAt(slots, 2));
    expect(viewer.getState().spot?.id).toBe(spotIdAt(2));

    viewer.destroy();
  });

  it("ignores duplicate onLive callbacks without re-emitting or re-switching", () => {
    vi.useFakeTimers();
    const { viewer, slots, emitted } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS);
    confirmLive(slotAt(slots, 1));
    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    const emittedCount = emitted.length;

    // A second live signal from the now-active slot and a late one from the
    // outgoing slot must not cause another transition or state emission.
    confirmLive(slotAt(slots, 1));
    confirmLive(slotAt(slots, 0));

    expect(viewer.getState().spot?.id).toBe(spotIdAt(1));
    expect(emitted).toHaveLength(emittedCount);

    viewer.destroy();
  });

  it("destroys the active and pending standby slots and clears cycle timers on teardown", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS - PRELOAD_LEAD_MS);
    expect(slots).toHaveLength(2);

    viewer.destroy();
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(true);

    vi.advanceTimersByTime(DWELL_MS * 3);
    expect(slots).toHaveLength(2);
  });

  it("destroys the outgoing slot immediately when torn down mid-crossfade", () => {
    vi.useFakeTimers();
    const { viewer, slots } = startViewer();

    confirmLive(slotAt(slots, 0));
    vi.advanceTimersByTime(DWELL_MS);
    confirmLive(slotAt(slots, 1));
    expect(slotAt(slots, 0).destroyed).toBe(false);

    viewer.destroy();
    expect(slotAt(slots, 0).destroyed).toBe(true);
    expect(slotAt(slots, 1).destroyed).toBe(true);

    vi.advanceTimersByTime(CROSSFADE_MS);
    expect(slots).toHaveLength(2);
  });
});
