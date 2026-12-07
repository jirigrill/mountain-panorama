import type { Rng, Track } from "../contracts.js";

/**
 * Non-repeating shuffle bag over the Soundtrack manifest.
 *
 * `peek()` never consumes a Track, so the controller can preload a candidate
 * without losing it. A Track leaves the current cycle only when it starts
 * playing (`commitPlayed`) or fails (`skip`). A fresh cycle is reshuffled and
 * its first Track never repeats the last Track of the previous cycle.
 */
export class ShuffleBag {
  private queue: Track[] = [];
  private lastPlayed: Track | null = null;

  constructor(
    private readonly tracks: readonly Track[],
    private readonly rng: Rng,
  ) {}

  reset(): void {
    const shuffled = [...this.tracks];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(this.rng() * (index + 1));
      const current = shuffled[index];
      const other = shuffled[swapIndex];
      if (current === undefined || other === undefined) {
        continue;
      }
      shuffled[index] = other;
      shuffled[swapIndex] = current;
    }

    const last = this.lastPlayed;
    const first = shuffled[0];
    if (last !== null && shuffled.length > 1 && first?.id === last.id) {
      const replacementIndex = shuffled.findIndex(
        (track, index) => index > 0 && track.id !== last.id,
      );
      const replacement = shuffled[replacementIndex];
      if (replacementIndex > 0 && replacement !== undefined) {
        shuffled[0] = replacement;
        shuffled[replacementIndex] = first;
      }
    }

    this.queue = shuffled;
  }

  peek(): Track | null {
    return this.queue[0] ?? null;
  }

  remaining(): readonly Track[] {
    return [...this.queue];
  }

  isEmpty(): boolean {
    return this.queue.length === 0;
  }

  commitPlayed(track: Track): void {
    this.remove(track);
    this.lastPlayed = track;
    if (this.queue.length === 0) {
      this.reset();
    }
  }

  skip(track: Track): void {
    this.remove(track);
  }

  private remove(track: Track): void {
    const index = this.queue.findIndex((candidate) => candidate.id === track.id);
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
  }
}
