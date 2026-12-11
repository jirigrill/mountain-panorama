import type { Rng } from "../contracts.js";

/**
 * Non-repeating shuffle bag: every item is drawn once before the bag reshuffles,
 * and a new cycle never opens with the item that closed the previous one.
 *
 * Drawn items are removed immediately so playback candidates can be prepared
 * ahead of time. If a candidate fails before it actually plays, `requeue` puts
 * it back into the current cycle instead of dropping it until the next shuffle;
 * the previous cycle final item stays deferred until another Track opens the
 * new cycle.
 */
export class ShuffleBag<T> {
  private remaining: T[];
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
    if (
      item !== null &&
      this.awaitingCycleFirst &&
      this.remaining.length > 0 &&
      item === this.cycleAnchor
    ) {
      this.remaining.push(item);
      item = this.remaining.shift() ?? null;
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
    if (this.remaining.includes(item)) {
      return;
    }
    this.remaining.push(item);
  }

  private refill(): void {
    if (this.items.length === 0) {
      return;
    }

    this.remaining = this.shuffle(this.items);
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
