import type { WebcamEntry } from "../contracts.js";

/**
 * Simple index-based cycler for browsing mountain webcams in order.
 */
export class WebcamCycler {
  private index = 0;

  constructor(private readonly feeds: readonly WebcamEntry[]) {}

  current(): WebcamEntry | null {
    if (this.feeds.length === 0) {
      return null;
    }
    return this.feeds[this.index] ?? null;
  }

  next(): WebcamEntry | null {
    if (this.feeds.length === 0) {
      return null;
    }
    this.index = (this.index + 1) % this.feeds.length;
    return this.feeds[this.index] ?? null;
  }

  prev(): WebcamEntry | null {
    if (this.feeds.length === 0) {
      return null;
    }
    this.index = (this.index - 1 + this.feeds.length) % this.feeds.length;
    return this.feeds[this.index] ?? null;
  }
}
