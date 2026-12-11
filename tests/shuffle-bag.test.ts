import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Rng, Track } from "../src/contracts.js";
import { ShuffleBag } from "../src/audio/shuffle-bag.js";

const TRACKS: readonly Track[] = [
  { id: "a", title: "A", url: "/audio/a.mp3", durationSec: 30 },
  { id: "b", title: "B", url: "/audio/b.mp3", durationSec: 30 },
  { id: "c", title: "C", url: "/audio/c.mp3", durationSec: 30 },
  { id: "d", title: "D", url: "/audio/d.mp3", durationSec: 30 },
];

function sequenceRng(values: readonly number[]): Rng {
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
}

function drawCycle(bag: ShuffleBag<Track>, size: number): string[] {
  const cycle: string[] = [];
  for (let index = 0; index < size; index += 1) {
    const track = bag.draw();
    if (!track) {
      throw new Error("Expected the shuffle bag to yield a Track");
    }
    bag.markPlayed(track);
    cycle.push(track.id);
  }
  return cycle;
}

describe("ShuffleBag", () => {
  it("plays every Track exactly once per cycle", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0.17, 0.83, 0.42, 0.61]));
    const cycle = drawCycle(bag, TRACKS.length);

    expect(new Set(cycle)).toEqual(new Set(TRACKS.map((track) => track.id)));
    expect(cycle).toHaveLength(TRACKS.length);
  });

  it("never repeats the last Track of one cycle as the first Track of the next", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0.93, 0.07, 0.58, 0.31, 0.79]));
    const cycles = [
      drawCycle(bag, TRACKS.length),
      drawCycle(bag, TRACKS.length),
      drawCycle(bag, TRACKS.length),
    ];

    for (let index = 1; index < cycles.length; index += 1) {
      const previous = cycles[index - 1];
      const current = cycles[index];
      if (!previous || !current) {
        throw new Error("Expected every cycle to contain Tracks");
      }
      expect(current[0]).not.toBe(previous[previous.length - 1]);
    }
  });

  it("keeps every Track in the current cycle until it has actually played", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0.11, 0.71, 0.37]));
    const failed = bag.draw();
    if (!failed) {
      throw new Error("Expected a Track");
    }

    bag.requeue(failed);
    const remaining = drawCycle(bag, TRACKS.length);

    expect(remaining).toContain(failed.id);
    expect(new Set(remaining)).toEqual(new Set(TRACKS.map((track) => track.id)));
  });

  it("never repeats the last drawn Track across reshuffles when callers only draw", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0, 0, 0, 0.6]));
    const cycles = [0, 1, 2].map(() => {
      const cycle: string[] = [];
      for (let index = 0; index < TRACKS.length; index += 1) {
        const track = bag.draw();
        if (!track) {
          throw new Error("Expected the shuffle bag to yield a Track");
        }
        cycle.push(track.id);
      }
      return cycle;
    });

    for (let index = 1; index < cycles.length; index += 1) {
      const previous = cycles[index - 1];
      const current = cycles[index];
      if (!previous || !current) {
        throw new Error("Expected every cycle to contain Tracks");
      }
      expect(current[0]).not.toBe(previous[previous.length - 1]);
    }
  });

  it("avoids the previous cycle final Track even after new-cycle candidates fail", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0]));
    const firstCycle = drawCycle(bag, TRACKS.length);
    const previousLast = firstCycle[firstCycle.length - 1];

    for (let index = 0; index < TRACKS.length - 1; index += 1) {
      const failed = bag.draw();
      if (!failed) {
        throw new Error("Expected a new-cycle candidate");
      }
      bag.requeue(failed);
    }

    const next = bag.draw();
    expect(next?.id).not.toBe(previousLast);
  });

  it("starts a fresh cycle when the final remaining candidate is requeued", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0]));
    const played: string[] = [];
    for (let index = 0; index < TRACKS.length - 1; index += 1) {
      const track = bag.draw();
      if (!track) {
        throw new Error("Expected a Track");
      }
      bag.markPlayed(track);
      played.push(track.id);
    }

    const failed = bag.draw();
    if (!failed) {
      throw new Error("Expected the final remaining candidate");
    }
    bag.requeue(failed);

    const next = bag.draw();
    expect(next).not.toBeNull();
    expect(next?.id).not.toBe(failed.id);
    expect(next?.id).not.toBe(played[played.length - 1]);
  });

  it("keeps offering healthy Tracks across cycles when one Track always fails", () => {
    const bag = new ShuffleBag(TRACKS, sequenceRng([0]));
    const brokenId = "c";
    const offered = new Set<string>();

    for (let index = 0; index < 40; index += 1) {
      const track = bag.draw();
      if (!track) {
        throw new Error("Expected the shuffle bag to keep yielding Tracks");
      }
      offered.add(track.id);
      if (track.id === brokenId) {
        bag.requeue(track);
      } else {
        bag.markPlayed(track);
      }
    }

    expect(offered).toEqual(new Set(TRACKS.map((track) => track.id)));
  });

  it("preserves per-cycle permutations and cross-cycle non-repeats for arbitrary Rng streams", () => {
    const property = fc.property(
      fc.array(fc.double({ max: 0.999999, min: 0, noNaN: true }), {
        maxLength: 500,
        minLength: 500,
      }),
      (values) => {
        let index = 0;
        const bag = new ShuffleBag(TRACKS, () => {
          const value = values[index % values.length] ?? 0;
          index += 1;
          return value;
        });
        const cycleSize = TRACKS.length;
        const cycles = [
          drawCycle(bag, cycleSize),
          drawCycle(bag, cycleSize),
          drawCycle(bag, cycleSize),
        ];
        const ids = new Set(TRACKS.map((track) => track.id));

        return cycles.every((cycle, cycleIndex) => {
          const previous = cycles[cycleIndex - 1];
          return (
            new Set(cycle).size === cycleSize &&
            cycle.every((id) => ids.has(id)) &&
            (cycleIndex === 0 ||
              (previous !== undefined && cycle[0] !== previous[cycleSize - 1]))
          );
        });
      },
    );

    expect(() => {
      fc.assert(property, { numRuns: 100, seed: 42 });
    }).not.toThrow();
  });
});
