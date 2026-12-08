import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUDIO_PRELOAD_TIMEOUT_MS,
  createHtmlSoundtrackPlayer,
} from "../src/audio/html-soundtrack-player.js";
import type { SoundtrackPlayer, Track } from "../src/contracts.js";
import {
  installFakeAudio,
  type FakeAudioElement,
  type FakeAudioHarness,
} from "./support/fake-audio.js";

const CROSSFADE_MS = 2_500;

const TRACK_A: Track = { id: "a", title: "A", url: "/audio/a.mp3" };
const TRACK_B: Track = { id: "b", title: "B", url: "/audio/b.mp3" };
const TRACK_C: Track = { id: "c", title: "C", url: "/audio/c.mp3" };

let audio: FakeAudioHarness;
let player: SoundtrackPlayer;

function elementHolding(url: string): FakeAudioElement {
  const element = audio.instances.find((candidate) => candidate.src === url);
  if (element === undefined) {
    throw new Error(`No audio deck holds ${url}`);
  }
  return element;
}

beforeEach(() => {
  vi.useFakeTimers();
  audio = installFakeAudio();
  player = createHtmlSoundtrackPlayer();
});

afterEach(() => {
  player.destroy();
  audio.restore();
  vi.useRealTimers();
});

describe("HtmlSoundtrackPlayer crossfades", () => {
  it("keeps the outgoing deck playing its Track for the full crossfade while both volumes ramp", async () => {
    await player.preload(TRACK_A);
    await player.play(TRACK_A, 0);
    await player.preload(TRACK_B);

    const outgoing = elementHolding(TRACK_A.url);
    const incoming = elementHolding(TRACK_B.url);

    await player.play(TRACK_B, CROSSFADE_MS);

    expect(outgoing.paused).toBe(false);
    expect(outgoing.src).toBe(TRACK_A.url);
    expect(incoming.paused).toBe(false);
    expect(incoming.volume).toBe(0);

    vi.advanceTimersByTime(CROSSFADE_MS / 2);

    expect(outgoing.paused).toBe(false);
    expect(outgoing.src).toBe(TRACK_A.url);
    expect(outgoing.volume).toBeGreaterThan(0);
    expect(outgoing.volume).toBeLessThan(1);
    expect(incoming.volume).toBeGreaterThan(0);
    expect(incoming.volume).toBeLessThan(1);

    vi.advanceTimersByTime(CROSSFADE_MS / 2);

    expect(outgoing.paused).toBe(true);
    expect(outgoing.src).toBe("");
    expect(incoming.volume).toBe(1);
  });

  it("preloads mid-crossfade onto a genuinely idle deck and keeps it playable", async () => {
    await player.preload(TRACK_A);
    await player.play(TRACK_A, 0);
    await player.preload(TRACK_B);
    await player.play(TRACK_B, CROSSFADE_MS);

    const fadingOut = elementHolding(TRACK_A.url);
    const active = elementHolding(TRACK_B.url);

    await player.preload(TRACK_C);

    const prepared = elementHolding(TRACK_C.url);
    expect(prepared).not.toBe(fadingOut);
    expect(prepared).not.toBe(active);
    expect(fadingOut.paused).toBe(false);
    expect(fadingOut.src).toBe(TRACK_A.url);

    vi.advanceTimersByTime(CROSSFADE_MS);

    expect(prepared.src).toBe(TRACK_C.url);
    expect(prepared.paused).toBe(true);
    expect(prepared.playCallCount).toBe(0);

    await player.play(TRACK_C, CROSSFADE_MS);

    expect(prepared.paused).toBe(false);
    expect(prepared.src).toBe(TRACK_C.url);
    expect(prepared.playCallCount).toBe(1);
  });

  it("stops a superseded fading deck when a new crossfade begins", async () => {
    await player.preload(TRACK_A);
    await player.play(TRACK_A, 0);
    await player.preload(TRACK_B);
    await player.play(TRACK_B, CROSSFADE_MS);
    await player.preload(TRACK_C);

    const firstOutgoing = elementHolding(TRACK_A.url);
    expect(firstOutgoing.paused).toBe(false);

    await player.play(TRACK_C, CROSSFADE_MS);

    expect(firstOutgoing.paused).toBe(true);
    expect(firstOutgoing.src).toBe("");
  });
});

describe("HtmlSoundtrackPlayer preload verification", () => {
  it("rejects a preload that never reaches canplay after the timeout", async () => {
    player.destroy();
    audio.restore();
    audio = installFakeAudio({ canPlayOnLoad: false });
    player = createHtmlSoundtrackPlayer();

    const pending = player.preload(TRACK_A);
    const rejection = expect(pending).rejects.toThrow(/Timed out/);

    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(AUDIO_PRELOAD_TIMEOUT_MS - 1);
    await Promise.resolve();
    vi.advanceTimersByTime(1);

    await rejection;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("HtmlSoundtrackPlayer teardown", () => {
  it("stops every deck and clears the fade timer on destroy", async () => {
    await player.preload(TRACK_A);
    await player.play(TRACK_A, 0);
    await player.preload(TRACK_B);
    await player.play(TRACK_B, CROSSFADE_MS);
    await player.preload(TRACK_C);

    expect(vi.getTimerCount()).toBeGreaterThan(0);

    player.destroy();

    for (const element of audio.instances) {
      expect(element.paused).toBe(true);
      expect(element.src).toBe("");
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears a pending preload timer and rejects the pending preload on destroy", async () => {
    player.destroy();
    audio.restore();
    audio = installFakeAudio({ canPlayOnLoad: false });
    player = createHtmlSoundtrackPlayer();

    const pending = player.preload(TRACK_A);
    const rejection = expect(pending).rejects.toThrow(/destroyed/);

    expect(vi.getTimerCount()).toBe(1);
    player.destroy();
    await rejection;
    expect(vi.getTimerCount()).toBe(0);
  });
});
