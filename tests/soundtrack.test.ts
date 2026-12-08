import { afterEach, describe, expect, it, vi } from "vitest";
import type { NetworkStatus, SoundtrackState, Track } from "../src/contracts.js";
import {
  SOUNDTRACK_CROSSFADE_MS,
  SOUNDTRACK_PRELOAD_LEAD_MS,
  SOUNDTRACK_RETRY_BACKOFF_MS,
  SoundtrackController,
} from "../src/soundtrack/controller.js";
import { FakeSoundtrackPlayer } from "./support/fake-soundtrack-player.js";

const TRACKS: readonly Track[] = [
  { id: "one", title: "One", url: "/audio/one.mp3" },
  { id: "two", title: "Two", url: "/audio/two.mp3" },
  { id: "three", title: "Three", url: "/audio/three.mp3" },
];

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function createFakeNetwork(): { network: NetworkStatus; goOnline(): void } {
  let onlineListener: (() => void) | null = null;
  return {
    network: {
      onOnline(listener) {
        onlineListener = listener;
        return () => {
          onlineListener = null;
        };
      },
    },
    goOnline() {
      onlineListener?.();
    },
  };
}

const controllers: SoundtrackController[] = [];

function startController(options?: {
  player?: FakeSoundtrackPlayer;
  network?: NetworkStatus;
  tracks?: readonly Track[];
}): {
  controller: SoundtrackController;
  player: FakeSoundtrackPlayer;
  states: SoundtrackState[];
} {
  const player = options?.player ?? new FakeSoundtrackPlayer();
  const controller = new SoundtrackController({
    tracks: options?.tracks ?? TRACKS,
    rng: seededRng(99),
    player,
    ...(options?.network === undefined ? {} : { network: options.network }),
  });
  const states: SoundtrackState[] = [];
  controller.subscribe((state) => states.push(state));
  controller.start();
  controllers.push(controller);
  return { controller, player, states };
}

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.destroy();
  }
  vi.useRealTimers();
});

describe("SoundtrackController", () => {
  it("starts zero-click when autoplay is allowed and preloads the next Track", async () => {
    const { controller, player, states } = startController();

    const first = player.playCallAt(0);
    expect(first.crossfadeMs).toBe(0);
    first.resolve("playing");
    await flushMicrotasks();

    expect(controller.getState().status).toBe("playing");
    expect(controller.getState().currentTrack?.id).toBe(first.track.id);
    expect(states.at(-1)?.autoplayBlocked).toBe(false);
    expect(player.preloadCalls).toHaveLength(1);
    expect(player.preloadCalls[0]?.track.id).not.toBe(first.track.id);
  });

  it("exposes a blocked state, unlocks synchronously, and hides the hint after playback succeeds", async () => {
    const { controller, player, states } = startController();

    const first = player.playCallAt(0);
    first.resolve("blocked");
    await flushMicrotasks();

    expect(controller.getState()).toMatchObject({
      status: "blocked",
      autoplayBlocked: true,
    });
    expect(states.at(-1)?.autoplayBlocked).toBe(true);
    expect(player.preloadCalls).toHaveLength(0);

    const unlocking = controller.unlock();
    expect(player.unlockCalls).toBe(1);

    player.unlockResult?.resolve("playing");
    await unlocking;
    await flushMicrotasks();

    expect(controller.getState()).toMatchObject({
      status: "playing",
      autoplayBlocked: false,
      currentTrack: { id: first.track.id },
    });
    expect(player.preloadCalls).toHaveLength(1);
  });

  it("skips a Track whose preload fails and continues with the next candidate", async () => {
    const { controller, player } = startController();

    player.playCallAt(0).resolve("playing");
    await flushMicrotasks();

    const failed = player.preloadCallAt(0);
    failed.reject(new Error("decode failed"));
    await flushMicrotasks();

    expect(player.preloadCalls).toHaveLength(2);
    const recovered = player.preloadCalls[1];
    expect(recovered?.track.id).not.toBe(failed.track.id);
    recovered?.resolve();
    await flushMicrotasks();

    expect(controller.getState().status).toBe("playing");
    expect(player.playCalls).toHaveLength(1);
  });

  it("starts the next Track with a 2.5 s crossfade when the current Track is nearly over", async () => {
    const { player } = startController();

    const first = player.playCallAt(0);
    first.resolve("playing");
    await flushMicrotasks();

    const next = player.preloadCallAt(0);
    next.resolve();
    await flushMicrotasks();

    player.emitRemaining(SOUNDTRACK_PRELOAD_LEAD_MS + 500);
    expect(player.playCalls).toHaveLength(1);

    player.emitRemaining(SOUNDTRACK_PRELOAD_LEAD_MS);
    expect(player.playCalls).toHaveLength(2);
    const transition = player.playCallAt(1);
    expect(transition.track.id).toBe(next.track.id);
    expect(transition.crossfadeMs).toBe(SOUNDTRACK_CROSSFADE_MS);
  });

  it("uses ended only as a fallback and does not discard a preload that was still in flight", async () => {
    const { controller, player } = startController();

    const first = player.playCallAt(0);
    first.resolve("playing");
    await flushMicrotasks();

    const preload = player.preloadCallAt(0);
    player.emitEnded();
    expect(player.playCalls).toHaveLength(1);

    preload.resolve();
    await flushMicrotasks();

    expect(player.playCalls).toHaveLength(2);
    const fallback = player.playCallAt(1);
    expect(fallback.track.id).toBe(preload.track.id);
    expect(fallback.crossfadeMs).toBe(0);
    fallback.resolve("playing");
    await flushMicrotasks();
    expect(controller.getState().currentTrack?.id).toBe(preload.track.id);
  });

  it("enters capped-backoff retry when every remaining preload fails, then recovers on online", async () => {
    vi.useFakeTimers();
    const fakeNetwork = createFakeNetwork();
    const { controller, player } = startController({ network: fakeNetwork.network });

    player.playCallAt(0).resolve("playing");
    await flushMicrotasks();

    player.preloadCallAt(0).reject(new Error("offline"));
    await flushMicrotasks();
    player.preloadCallAt(1).reject(new Error("offline"));
    await flushMicrotasks();

    expect(controller.getState().status).toBe("retrying");
    expect(player.preloadCalls).toHaveLength(2);

    vi.advanceTimersByTime(SOUNDTRACK_RETRY_BACKOFF_MS[0] - 1);
    await flushMicrotasks();
    expect(player.preloadCalls).toHaveLength(2);

    fakeNetwork.goOnline();
    await flushMicrotasks();
    expect(player.preloadCalls).toHaveLength(3);
    expect(controller.getState().status).toBe("retrying");

    player.preloadCallAt(2).resolve();
    await flushMicrotasks();
    expect(controller.getState().status).toBe("playing");
  });

  it("restarts a blocked crossfade candidate when the outgoing Track ends, then self-heals", async () => {
    vi.useFakeTimers();
    const { controller, player } = startController();

    player.playCallAt(0).resolve("playing");
    await flushMicrotasks();

    const preload = player.preloadCallAt(0);
    preload.resolve();
    await flushMicrotasks();

    player.emitRemaining(SOUNDTRACK_PRELOAD_LEAD_MS);
    const transition = player.playCallAt(1);
    expect(transition.crossfadeMs).toBe(SOUNDTRACK_CROSSFADE_MS);
    transition.resolve("blocked");
    await flushMicrotasks();

    // The outgoing Track is still audible, so no retry has started yet.
    expect(controller.getState()).toMatchObject({ status: "blocked", autoplayBlocked: true });
    expect(player.playCalls).toHaveLength(2);

    // The outgoing Track ends; the pending Track must not be abandoned.
    player.emitEnded();
    await flushMicrotasks();
    expect(player.playCalls).toHaveLength(3);
    const immediate = player.playCallAt(2);
    expect(immediate.track.id).toBe(transition.track.id);
    expect(immediate.crossfadeMs).toBe(0);
    immediate.resolve("blocked");
    await flushMicrotasks();

    // Still blocked: the capped backoff keeps trying instead of going silent.
    vi.advanceTimersByTime(SOUNDTRACK_RETRY_BACKOFF_MS[0] - 1);
    await flushMicrotasks();
    expect(player.playCalls).toHaveLength(3);

    vi.advanceTimersByTime(1);
    await flushMicrotasks();
    expect(player.playCalls).toHaveLength(4);
    const retried = player.playCallAt(3);
    expect(retried.track.id).toBe(transition.track.id);
    retried.resolve("playing");
    await flushMicrotasks();

    expect(controller.getState()).toMatchObject({
      status: "playing",
      autoplayBlocked: false,
      currentTrack: { id: transition.track.id },
    });
  });

  it("does not discard the verified next Track when the current Track errors mid-playback", async () => {
    const { controller, player } = startController();

    const first = player.playCallAt(0);
    first.resolve("playing");
    await flushMicrotasks();

    const preload = player.preloadCallAt(0);
    preload.resolve();
    await flushMicrotasks();

    player.emitError();
    await flushMicrotasks();

    expect(player.playCalls).toHaveLength(2);
    const next = player.playCallAt(1);
    expect(next.track.id).toBe(preload.track.id);
    next.resolve("playing");
    await flushMicrotasks();
    expect(controller.getState().currentTrack?.id).toBe(preload.track.id);
  });

  it("skips a Track that fails to start playback", async () => {
    const { player } = startController();

    player.playCallAt(0).reject(new Error("unsupported audio"));
    await flushMicrotasks();

    expect(player.playCalls).toHaveLength(2);
    expect(player.playCalls[1]?.track.id).not.toBe(player.playCalls[0]?.track.id);
  });

  it("destroys the player and clears retry timers and online listeners", async () => {
    vi.useFakeTimers();
    const fakeNetwork = createFakeNetwork();
    const { controller, player } = startController({ network: fakeNetwork.network });

    player.playCallAt(0).resolve("playing");
    await flushMicrotasks();
    player.preloadCallAt(0).reject(new Error("offline"));
    await flushMicrotasks();
    player.preloadCallAt(1).reject(new Error("offline"));
    await flushMicrotasks();

    controller.destroy();
    expect(player.destroyed).toBe(true);

    vi.advanceTimersByTime(SOUNDTRACK_RETRY_BACKOFF_MS[2] * 2);
    fakeNetwork.goOnline();
    await flushMicrotasks();
    expect(player.preloadCalls).toHaveLength(2);
  });
});
