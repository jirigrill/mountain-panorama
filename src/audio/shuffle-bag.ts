import type { Rng } from "../contracts.js";

/**
 * Non-repeating shuffle bag: every item is drawn once before the bag reshuffles,
 * and a new cycle never opens with the item that closed the previous one.
 *
 * Drawn items are removed immediately so playback candidates can be prepared
 * ahead of time. If a candidate fails before it actually plays, `requeue` sets
 * it aside until the next refill instead of dropping it or blocking the current
 * cycle; the previous cycle final item stays protected until another Track
 * opens the new cycle.
 */
export class ShuffleBag<T> {
  private remaining: T[];
  private deferred: T[] = [];
  private lastPlayed: T | null = null;
  private lastDrawn: T | null = null;
  private cycleAnchor: T | null = null;
  private awaitingCycleFirst = false;

  constructor(
    private readonly items: readonly T[],
    private readonly rng: Rng,
  ) {
    this.remaining = this.shuffle(items);
  }

  draw(): T | null {
    if (this.remaining.length === 0) {
      this.refill();
    }

    let item = this.remaining.shift() ?? null;
    if (item !== null && this.awaitingCycleFirst && item === this.cycleAnchor) {
      if (this.remaining.length > 0) {
        this.remaining.push(item);
        item = this.remaining.shift() ?? null;
      } else {
        // The protected Track is the final candidate. Set it aside and open a
        // fresh cycle so the new cycle never starts with the previous final
        // Track, even when every other candidate has been requeued.
        this.deferred.push(item);
        this.refill();
        item = this.remaining.shift() ?? null;
      }
    }
    if (item !== null) {
      this.lastDrawn = item;
    }
    return item;
  }

  markPlayed(item: T): void {
    this.lastPlayed = item;
    this.lastDrawn = item;
    this.awaitingCycleFirst = false;
  }

  requeue(item: T): void {
    if (this.remaining.includes(item) || this.deferred.includes(item)) {
      return;
    }
    // A failed candidate is set aside instead of re-entering the current
    // cycle immediately; otherwise a single persistently-failing Track could
    // keep `remaining` non-empty forever and block every future refill.
    this.deferred.push(item);
  }

  private refill(): void {
    if (this.items.length === 0) {
      return;
    }

    // Reinserting every item also restores any deferred failures, so a Track
    // is never dropped from the rotation just because one preload failed.
    this.remaining = this.shuffle(this.items);
    this.deferred = [];
    this.cycleAnchor = this.lastPlayed ?? this.lastDrawn;
    this.awaitingCycleFirst = this.items.length > 1;
    if (this.awaitingCycleFirst && this.remaining[0] === this.cycleAnchor) {
      const swapIndex = 1 + this.randomIndex(this.remaining.length - 1);
      const first = this.remaining[0];
      const replacement = this.remaining[swapIndex];
      if (first !== undefined && replacement !== undefined) {
        this.remaining[0] = replacement;
        this.remaining[swapIndex] = first;
      }
    }
  }

  private shuffle(source: readonly T[]): T[] {
    const shuffled = [...source];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = this.randomIndex(index + 1);
      const current = shuffled[index];
      const other = shuffled[swapIndex];
      if (current !== undefined && other !== undefined) {
        shuffled[index] = other;
        shuffled[swapIndex] = current;
      }
    }
    return shuffled;
  }

  private randomIndex(maxExclusive: number): number {
    const value = this.rng();
    const normalized = Number.isFinite(value)
      ? Math.min(Math.max(value, 0), 0.9999999999999999)
      : 0;
    return Math.floor(normalized * maxExclusive);
  }
}
