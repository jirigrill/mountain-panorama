import { describe, expect, it } from "vitest";
import type { Track } from "../src/contracts.js";
import { ShuffleBag } from "../src/soundtrack/shuffle-bag.js";

const TRACKS: readonly Track[] = [
  { id: "one", title: "One", url: "/audio/one.mp3" },
  { id: "two", title: "Two", url: "/audio/two.mp3" },
  { id: "three", title: "Three", url: "/audio/three.mp3" },
  { id: "four", title: "Four", url: "/audio/four.mp3" },
  { id: "five", title: "Five", url: "/audio/five.mp3" },
];

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("ShuffleBag", () => {
  it("plays every Track exactly once per cycle and never repeats across reshuffles", () => {
    const bag = new ShuffleBag(TRACKS, seededRng(42));
    bag.reset();

    let previousLast: string | null = null;
    for (let cycle = 0; cycle < 25; cycle += 1) {
      const played: string[] = [];
      for (let index = 0; index < TRACKS.length; index += 1) {
        const track = bag.peek();
        expect(track).not.toBeNull();
        if (track === null) {
          return;
        }
        played.push(track.id);
        bag.commitPlayed(track);
      }

      expect(played).toHaveLength(TRACKS.length);
      expect(new Set(played).size).toBe(TRACKS.length);
      if (previousLast !== null) {
        expect(played[0]).not.toBe(previousLast);
      }
      previousLast = played.at(-1) ?? null;
    }
  });

  it("does not remove a Track from the cycle when it is only peeked for preloading", () => {
    const bag = new ShuffleBag(TRACKS, seededRng(7));
    bag.reset();

    const first = bag.peek();
    expect(first).not.toBeNull();
    expect(bag.remaining()).toHaveLength(TRACKS.length);
    expect(bag.peek()?.id).toBe(first?.id);
  });

  it("skips a failed candidate without consuming another Track", () => {
    const bag = new ShuffleBag(TRACKS, seededRng(11));
    bag.reset();

    const failed = bag.peek();
    expect(failed).not.toBeNull();
    if (failed === null) {
      return;
    }
    bag.skip(failed);

    expect(bag.remaining()).toHaveLength(TRACKS.length - 1);
    expect(bag.remaining().some((track) => track.id === failed.id)).toBe(false);
  });

  it("allows the only Track to repeat when the catalog has a single Track", () => {
    const single: readonly Track[] = [{ id: "only", title: "Only", url: "/audio/only.mp3" }];
    const bag = new ShuffleBag(single, seededRng(3));
    bag.reset();

    for (let cycle = 0; cycle < 3; cycle += 1) {
      const track = bag.peek();
      expect(track?.id).toBe("only");
      if (track !== null) {
        bag.commitPlayed(track);
      }
    }
  });
});
