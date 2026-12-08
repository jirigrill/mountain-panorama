import type {
  PlaybackResult,
  SoundtrackPlayer,
  Track,
} from "../../src/contracts.js";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function deferVoid(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
} {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = () => {
      resolvePromise();
    };
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

export interface PlayCall {
  readonly track: Track;
  readonly crossfadeMs: number;
  resolve(result: PlaybackResult): void;
  reject(error: Error): void;
}

export interface PreloadCall {
  readonly track: Track;
  resolve(): void;
  reject(error: Error): void;
}

/** In-memory SoundtrackPlayer double whose promises the test settles explicitly. */
export class FakeSoundtrackPlayer implements SoundtrackPlayer {
  readonly preloadCalls: PreloadCall[] = [];
  readonly playCalls: PlayCall[] = [];
  unlockCalls = 0;
  destroyed = false;
  unlockResult: Deferred<PlaybackResult> | null = null;

  private endedListener: (() => void) | null = null;
  private errorListener: ((error: Error) => void) | null = null;
  private remainingListener: ((remainingMs: number) => void) | null = null;

  preload(track: Track): Promise<void> {
    const deferred = deferVoid();
    this.preloadCalls.push({
      track,
      resolve: deferred.resolve,
      reject: deferred.reject,
    });
    return deferred.promise;
  }

  play(track: Track, crossfadeMs: number): Promise<PlaybackResult> {
    const deferred = defer<PlaybackResult>();
    this.playCalls.push({
      track,
      crossfadeMs,
      resolve: deferred.resolve,
      reject: deferred.reject,
    });
    return deferred.promise;
  }

  unlock(): Promise<PlaybackResult> {
    this.unlockCalls += 1;
    if (this.unlockResult === null) {
      this.unlockResult = defer<PlaybackResult>();
    }
    return this.unlockResult.promise;
  }

  onEnded(listener: () => void): void {
    this.endedListener = listener;
  }

  onError(listener: (error: Error) => void): void {
    this.errorListener = listener;
  }

  onTimeRemaining(listener: (remainingMs: number) => void): void {
    this.remainingListener = listener;
  }

  destroy(): void {
    this.destroyed = true;
  }

  emitEnded(): void {
    this.endedListener?.();
  }

  emitError(error = new Error("audio failed")): void {
    this.errorListener?.(error);
  }

  emitRemaining(remainingMs: number): void {
    this.remainingListener?.(remainingMs);
  }

  playCallAt(index: number): PlayCall {
    const call = this.playCalls[index];
    if (call === undefined) {
      throw new Error(`Expected a play call at index ${String(index)}`);
    }
    return call;
  }

  preloadCallAt(index: number): PreloadCall {
    const call = this.preloadCalls[index];
    if (call === undefined) {
      throw new Error(`Expected a preload call at index ${String(index)}`);
    }
    return call;
  }
}
