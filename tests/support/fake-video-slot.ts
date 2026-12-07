import type {
  VideoFeed,
  VideoSlot,
  VideoSlotCallbacks,
  VideoSlotFactory,
} from "../../src/contracts.js";

/** In-memory VideoSlot double whose callbacks the test drives explicitly. */
export class FakeVideoSlot implements VideoSlot {
  feed: VideoFeed | null = null;
  callbacks: VideoSlotCallbacks | null = null;
  destroyed = false;
  activated = false;

  load(feed: VideoFeed, callbacks: VideoSlotCallbacks): void {
    this.feed = feed;
    this.callbacks = callbacks;
  }

  activate(): void {
    this.activated = true;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

export function createFakeFactory(): {
  factory: VideoSlotFactory;
  slots: FakeVideoSlot[];
} {
  const slots: FakeVideoSlot[] = [];
  return {
    slots,
    factory: {
      create() {
        const slot = new FakeVideoSlot();
        slots.push(slot);
        return slot;
      },
    },
  };
}

export function slotAt(slots: readonly FakeVideoSlot[], index: number): FakeVideoSlot {
  const slot = slots[index];
  if (slot === undefined) {
    throw new Error(`Expected a VideoSlot at index ${String(index)}`);
  }
  return slot;
}

export function confirmLive(slot: FakeVideoSlot): void {
  if (slot.callbacks === null) {
    throw new Error("Expected the VideoSlot to have loaded");
  }
  slot.callbacks.onLive();
}

export function failSlot(slot: FakeVideoSlot, message = "stream failed"): void {
  if (slot.callbacks === null) {
    throw new Error("Expected the VideoSlot to have loaded");
  }
  slot.callbacks.onError(new Error(message));
}

export function stallSlot(slot: FakeVideoSlot): void {
  if (slot.callbacks === null) {
    throw new Error("Expected the VideoSlot to have loaded");
  }
  slot.callbacks.onStall();
}

export function recoverSlot(slot: FakeVideoSlot): void {
  if (slot.callbacks === null) {
    throw new Error("Expected the VideoSlot to have loaded");
  }
  slot.callbacks.onRecovered();
}
