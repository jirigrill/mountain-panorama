import type { Rng } from "../contracts.js";

/**
 * Non-repeating shuffle bag: every item is drawn once before the bag reshuffles,
 * and a new cycle never opens with the item that closed the previous one.
 *
 * Drawn items are removed immediately so playback candidates can be prepared
 * ahead of time. If a candidate fails before it actually plays, `requeue` puts
 * it back into the current cycle instead of dropping it until the next shuffle.
 */
export class ShuffleBag<T> {
  private remaining: T[];
  private lastPlayed: T | null = null;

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
    return this.remaining.shift() ?? null;
  }

  markPlayed(item: T): void {
    this.lastPlayed = item;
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
    if (this.items.length > 1 && this.remaining[0] === this.lastPlayed) {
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
