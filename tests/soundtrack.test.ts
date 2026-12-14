import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Rng,
  SoundtrackPlayback,
  SoundtrackPlayer,
  SoundtrackState,
  Track,
} from "../src/contracts.js";
import { SoundtrackController } from "../src/audio/soundtrack.js";

const TRACKS: readonly Track[] = [
  { id: "a", title: "A", url: "/audio/a.mp3", durationSec: 300 },
  { id: "b", title: "B", url: "/audio/b.mp3", durationSec: 300 },
  { id: "c", title: "C", url: "/audio/c.mp3", durationSec: 300 },
  { id: "d", title: "D", url: "/audio/d.mp3", durationSec: 300 },
];

const CROSSFADE_MS = 2500;

function sequenceRng(values: readonly number[]): Rng {
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
}

class FakeSoundtrackPlayer implements SoundtrackPlayer {
  readonly preloadCalls: Track[] = [];
  readonly playCalls: Array<{ track: Track; crossfadeMs: number }> = [];
  readonly preloadFailures = new Set<string>();
  readonly playFailures = new Set<string>();
  playback: SoundtrackPlayback = "playing";
  unlockPlayback: SoundtrackPlayback = "playing";
  unlockError: Error | null = null;
  unlockCalls = 0;
  preloadHandler: ((track: Track) => Promise<void>) | null = null;
  playHandler:
    | ((track: Track, crossfadeMs: number) => Promise<SoundtrackPlayback>)
    | null = null;
  private endedHandler: (() => void) | null = null;
  private errorHandler: ((error: unknown) => void) | null = null;

  async preload(track: Track): Promise<void> {
    this.preloadCalls.push(track);
    if (this.preloadHandler) {
      await this.preloadHandler(track);
    }
    if (this.preloadFailures.has(track.id)) {
      throw new Error(`Preload failed for ${track.id}`);
    }
  }

  play(track: Track, crossfadeMs: number): Promise<SoundtrackPlayback> {
    this.playCalls.push({ crossfadeMs, track });
    if (this.playHandler) {
      return this.playHandler(track, crossfadeMs);
    }
    if (this.playFailures.has(track.id)) {
      return Promise.reject(new Error(`Playback failed for ${track.id}`));
    }
    return Promise.resolve(this.playback);
  }

  unlock(): Promise<SoundtrackPlayback> {
    this.unlockCalls += 1;
    if (this.unlockError) {
      const error = this.unlockError;
      this.unlockError = null;
      return Promise.reject(error);
    }
    return Promise.resolve(this.unlockPlayback);
  }

  onEnded(handler: () => void): void {
    this.endedHandler = handler;
  }

  onError(handler: (error: unknown) => void): void {
    this.errorHandler = handler;
  }

  destroy(): void {
    this.endedHandler = null;
    this.errorHandler = null;
  }

  fireEnded(): void {
    this.endedHandler?.();
  }

  fireError(error: unknown): void {
    this.errorHandler?.(error);
  }
}

function createController(player: FakeSoundtrackPlayer, onState?: (state: SoundtrackState) => void) {
  return new SoundtrackController({
    crossfadeMs: CROSSFADE_MS,
    onState,
    player,
    rng: sequenceRng([0.19, 0.73, 0.41, 0.88, 0.27, 0.64]),
    tracks: TRACKS,
  });
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function firstPlayCall(player: FakeSoundtrackPlayer): { track: Track; crossfadeMs: number } {
  const call = player.playCalls[0];
  if (!call) {
    throw new Error("Expected the Soundtrack to attempt playback");
  }
  return call;
}

describe("SoundtrackController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts autoplay zero-click without a hint pill and preloads the next Track", async () => {
    const player = new FakeSoundtrackPlayer();
    const states: SoundtrackState[] = [];
    const soundtrack = createController(player, (state) => states.push(state));

    soundtrack.start();
    await settle();

    const first = firstPlayCall(player);
    expect(first.crossfadeMs).toBe(0);
    expect(soundtrack.getState()).toMatchObject({
      currentTrack: first.track,
      hintVisible: false,
      playback: "playing",
    });
    expect(states.some((state) => state.hintVisible)).toBe(false);
    expect(player.preloadCalls).toHaveLength(1);
    expect(player.preloadCalls[0]?.id).not.toBe(first.track.id);
  });

  it("crossfades to the verified preloaded Track shortly before the current Track ends", async () => {
    const player = new FakeSoundtrackPlayer();
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const first = firstPlayCall(player);
    const next = player.preloadCalls[0];
    if (!next) {
      throw new Error("Expected the next Track to be preloaded");
    }

    await vi.advanceTimersByTimeAsync(first.track.durationSec * 1000 - CROSSFADE_MS - 1);
    expect(player.playCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    await settle();

    expect(player.playCalls[1]).toEqual({ crossfadeMs: CROSSFADE_MS, track: next });
    expect(soundtrack.getState().currentTrack?.id).toBe(next.id);
  });

  it("shows the Czech unlock hint when autoplay is blocked and hides it after a successful gesture unlock", async () => {
    const player = new FakeSoundtrackPlayer();
    player.playback = "blocked";
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    expect(soundtrack.getState()).toMatchObject({
      hintVisible: true,
      playback: "blocked",
    });
    expect(player.preloadCalls).toHaveLength(0);

    const unlock = soundtrack.unlock();
    expect(player.unlockCalls).toBe(1);
    await unlock;
    await settle();

    expect(soundtrack.getState()).toMatchObject({
      hintVisible: false,
      playback: "playing",
    });
    expect(player.preloadCalls).toHaveLength(1);
  });

  it("keeps the hint visible and retries unlock after an unsuccessful gesture", async () => {
    const player = new FakeSoundtrackPlayer();
    player.playback = "blocked";
    player.unlockPlayback = "blocked";
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    await soundtrack.unlock();
    await settle();
    expect(soundtrack.getState()).toMatchObject({ hintVisible: true, playback: "blocked" });

    player.unlockPlayback = "playing";
    const secondUnlock = soundtrack.unlock();
    expect(player.unlockCalls).toBe(2);
    await secondUnlock;
    await settle();

    expect(soundtrack.getState()).toMatchObject({ hintVisible: false, playback: "playing" });
  });

  it("recovers from a rejected unlock instead of leaving the hint stuck forever", async () => {
    const player = new FakeSoundtrackPlayer();
    player.playback = "blocked";
    player.unlockError = new Error("Audio decode failed");
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const blockedTrack = soundtrack.getState().currentTrack;
    expect(soundtrack.getState()).toMatchObject({ hintVisible: true, playback: "blocked" });

    await soundtrack.unlock();
    await settle();

    // The rejected Track is set aside and playback is retried with a fresh
    // pending element, so the pill stays visible instead of getting stuck.
    expect(player.playCalls.length).toBeGreaterThanOrEqual(2);
    expect(soundtrack.getState().currentTrack?.id).not.toBe(blockedTrack?.id);
    expect(soundtrack.getState()).toMatchObject({ hintVisible: true, playback: "blocked" });

    await soundtrack.unlock();
    await settle();

    expect(soundtrack.getState()).toMatchObject({ hintVisible: false, playback: "playing" });
  });

  it("skips a Track whose preload fails and verifies the next candidate", async () => {
    const player = new FakeSoundtrackPlayer();
    let attempts = 0;
    player.preloadHandler = () => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new Error("decode failed"));
      }
      return Promise.resolve();
    };
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    expect(player.preloadCalls).toHaveLength(2);
    const failed = player.preloadCalls[0];
    const verified = player.preloadCalls[1];
    if (!failed || !verified) {
      throw new Error("Expected the preloader to skip to a verified Track");
    }
    expect(verified.id).not.toBe(failed.id);

    const first = firstPlayCall(player);
    await vi.advanceTimersByTimeAsync(first.track.durationSec * 1000 - CROSSFADE_MS);
    await settle();

    expect(player.playCalls[1]?.track.id).toBe(verified.id);
    expect(soundtrack.getState().playback).toBe("playing");
  });

  it("skips a Track that fails to start even after it was preloaded", async () => {
    const player = new FakeSoundtrackPlayer();
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const next = player.preloadCalls[0];
    if (!next) {
      throw new Error("Expected a preloaded Track");
    }
    player.playFailures.add(next.id);

    const first = firstPlayCall(player);
    await vi.advanceTimersByTimeAsync(first.track.durationSec * 1000 - CROSSFADE_MS);
    await settle();

    expect(player.playCalls.length).toBeGreaterThanOrEqual(3);
    expect(player.playCalls[1]?.track.id).toBe(next.id);
    expect(player.playCalls[2]?.track.id).not.toBe(next.id);
    expect(soundtrack.getState()).toMatchObject({
      hintVisible: false,
      playback: "playing",
    });
  });

  it("honours an in-flight preload when ended fires before the crossfade timer", async () => {
    const player = new FakeSoundtrackPlayer();
    const gateControl: { release: (() => void) | null } = { release: null };
    const gate = new Promise<void>((resolve) => {
      gateControl.release = resolve;
    });
    player.preloadHandler = async () => {
      await gate;
    };
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const next = player.preloadCalls[0];
    if (!next || !gateControl.release) {
      throw new Error("Expected a preload in flight");
    }

    player.fireEnded();
    await settle();
    gateControl.release();
    await settle();

    expect(player.playCalls[1]?.track.id).toBe(next.id);
    expect(soundtrack.getState().currentTrack?.id).toBe(next.id);
  });

  it("retries exhausted preloads with capped backoff and recovers immediately on online", async () => {
    const player = new FakeSoundtrackPlayer();
    player.preloadHandler = () => Promise.reject(new Error("offline"));
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const attemptsPerRound = TRACKS.length;
    expect(player.preloadCalls).toHaveLength(attemptsPerRound);
    expect(soundtrack.getState().playback).toBe("playing");

    await vi.advanceTimersByTimeAsync(14999);
    expect(player.preloadCalls).toHaveLength(attemptsPerRound);

    await vi.advanceTimersByTimeAsync(1);
    expect(player.preloadCalls).toHaveLength(attemptsPerRound * 2);

    await vi.advanceTimersByTimeAsync(15000);
    expect(player.preloadCalls).toHaveLength(attemptsPerRound * 2);

    await vi.advanceTimersByTimeAsync(15000);
    expect(player.preloadCalls).toHaveLength(attemptsPerRound * 3);

    player.preloadHandler = null;
    soundtrack.handleOnline();
    await settle();

    expect(player.preloadCalls).toHaveLength(attemptsPerRound * 3 + 1);
  });

  it("falls back to the ended event when the crossfade timer has not fired", async () => {
    const player = new FakeSoundtrackPlayer();
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    const next = player.preloadCalls[0];
    if (!next) {
      throw new Error("Expected the next Track to be preloaded");
    }

    player.fireEnded();
    await settle();

    expect(player.playCalls[1]).toEqual({ crossfadeMs: CROSSFADE_MS, track: next });
    expect(soundtrack.getState().currentTrack?.id).toBe(next.id);
  });

  it("retries from an idle state when every initial playback attempt fails", async () => {
    const player = new FakeSoundtrackPlayer();
    for (const track of TRACKS) {
      player.playFailures.add(track.id);
    }
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    expect(player.playCalls).toHaveLength(TRACKS.length);
    expect(soundtrack.getState().playback).toBe("idle");

    await vi.advanceTimersByTimeAsync(15000);
    expect(player.playCalls).toHaveLength(TRACKS.length * 2);

    for (const track of TRACKS) {
      player.playFailures.delete(track.id);
    }
    soundtrack.handleOnline();
    await settle();

    expect(soundtrack.getState()).toMatchObject({
      hintVisible: false,
      playback: "playing",
    });
  });

  it("keeps offering healthy Tracks across cycles when one Track always fails to preload", async () => {
    const player = new FakeSoundtrackPlayer();
    const broken = TRACKS[2];
    if (!broken) {
      throw new Error("Expected a Track fixture");
    }
    player.preloadFailures.add(broken.id);
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();

    for (let cycle = 0; cycle < 4; cycle += 1) {
      const current = soundtrack.getState().currentTrack;
      if (!current) {
        throw new Error("Expected a current Track");
      }
      await vi.advanceTimersByTimeAsync(current.durationSec * 1000 - CROSSFADE_MS);
      await settle();
    }

    const playedIds = player.playCalls.map((call) => call.track.id);
    expect(playedIds).not.toContain(broken.id);
    expect(playedIds.length).toBeGreaterThanOrEqual(5);
    for (const track of TRACKS) {
      if (track.id !== broken.id) {
        expect(playedIds).toContain(track.id);
      }
    }
    expect(soundtrack.getState().playback).toBe("playing");
  });

  it("ignores online recovery while the initial playback attempt is still pending", async () => {
    const player = new FakeSoundtrackPlayer();
    const gate: { release: ((result: SoundtrackPlayback) => void) | null } = {
      release: null,
    };
    player.playHandler = () =>
      new Promise<SoundtrackPlayback>((resolve) => {
        gate.release = resolve;
      });
    const soundtrack = createController(player);

    soundtrack.start();
    await settle();
    expect(player.playCalls).toHaveLength(1);

    soundtrack.handleOnline();
    await settle();
    expect(player.playCalls).toHaveLength(1);

    if (!gate.release) {
      throw new Error("Expected a pending playback attempt");
    }
    gate.release("playing");
    await settle();

    expect(player.playCalls).toHaveLength(1);
    expect(soundtrack.getState()).toMatchObject({
      currentTrack: player.playCalls[0]?.track,
      playback: "playing",
    });
  });

  it("resumes playback when preloads failed across the crossfade timer", async () => {
    const shortTracks = TRACKS.map((track) => ({ ...track, durationSec: 10 }));
    const player = new FakeSoundtrackPlayer();
    player.preloadHandler = () => Promise.reject(new Error("offline"));
    const soundtrack = new SoundtrackController({
      crossfadeMs: CROSSFADE_MS,
      player,
      rng: sequenceRng([0.19, 0.73, 0.41, 0.88]),
      tracks: shortTracks,
    });

    soundtrack.start();
    await settle();

    const first = firstPlayCall(player);
    await vi.advanceTimersByTimeAsync(first.track.durationSec * 1000 - CROSSFADE_MS);
    await settle();

    expect(player.playCalls).toHaveLength(1);
    expect(soundtrack.getState()).toMatchObject({
      currentTrack: first.track,
      playback: "playing",
    });

    player.preloadHandler = null;
    soundtrack.handleOnline();
    await settle();

    expect(player.playCalls).toHaveLength(2);
    expect(player.playCalls[1]?.track.id).not.toBe(first.track.id);
  });
});
