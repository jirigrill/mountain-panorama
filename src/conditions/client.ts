import type { Conditions, FetchFn } from "../contracts.js";

/** Browser-facing conditions endpoint served by the stateless Worker proxy. */
export const CONDITIONS_ENDPOINT = "/api/conditions";

/** A stalled conditions request must never block the on-screen tour. */
export const CONDITIONS_TIMEOUT_MS = 3_000;

/** Readings older than this are treated as stale and omitted from the Overlay. */
export const CONDITIONS_MAX_AGE_MS = 10 * 60 * 1_000;

type Timer = ReturnType<typeof setTimeout>;

export interface ConditionsClientDeps {
  readonly fetch: FetchFn;
  /** Hard cap; the viewer passes the fixed Catalog size. */
  readonly maxEntries: number;
  readonly endpoint?: string;
  readonly timeoutMs?: number;
  readonly maxAgeMs?: number;
  readonly now?: () => number;
}

interface CachedConditions {
  readonly conditions: Conditions;
  readonly cachedAtMs: number;
}

interface PendingRequest {
  readonly promise: Promise<Conditions | null>;
  readonly controller: AbortController;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Normalizes an untrusted `/api/conditions` payload into optional domain
 * readings. Non-finite or empty metrics are dropped rather than cached.
 */
export function normalizeConditions(payload: unknown, fallbackFetchedAtMs: number): Conditions | null {
  if (!isRecord(payload)) {
    return null;
  }

  const temperatureC = toFiniteNumber(payload["temperatureC"]);
  const snowDepthCm = toFiniteNumber(payload["snowDepthCm"]);
  const windSpeedMs = toFiniteNumber(payload["windSpeedMs"]);
  const weatherCondition = toNonEmptyString(payload["weatherCondition"]);
  const fetchedAtMs = toFiniteNumber(payload["fetchedAtMs"]) ?? fallbackFetchedAtMs;

  return {
    fetchedAtMs,
    ...(temperatureC === null ? {} : { temperatureC }),
    ...(snowDepthCm === null ? {} : { snowDepthCm }),
    ...(windSpeedMs === null ? {} : { windSpeedMs }),
    ...(weatherCondition === null ? {} : { weatherCondition }),
  };
}

/**
 * On-demand Conditions source with a strictly bounded, freshness-checked cache.
 *
 * Every request is best-effort: HTTP errors, network failures, and timeouts
 * resolve to `null` so playback and Spot switching never depend on weather.
 */
export class ConditionsClient {
  private readonly cache = new Map<string, CachedConditions>();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly timers = new Set<Timer>();
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;
  private destroyed = false;

  constructor(private readonly deps: ConditionsClientDeps) {
    this.endpoint = deps.endpoint ?? CONDITIONS_ENDPOINT;
    this.timeoutMs = deps.timeoutMs ?? CONDITIONS_TIMEOUT_MS;
    this.maxAgeMs = deps.maxAgeMs ?? CONDITIONS_MAX_AGE_MS;
    this.now = deps.now ?? Date.now;
  }

  /** Returns fresh cached Conditions, or null when absent or stale. */
  get(spotId: string): Conditions | null {
    const entry = this.cache.get(spotId);
    if (entry === undefined) {
      return null;
    }
    if (this.now() - entry.cachedAtMs > this.maxAgeMs) {
      this.cache.delete(spotId);
      return null;
    }
    return entry.conditions;
  }

  /** Starts (or joins) a best-effort on-demand fetch for one Spot. */
  prefetch(spotId: string): Promise<Conditions | null> {
    if (this.destroyed) {
      return Promise.resolve(null);
    }
    const existing = this.pending.get(spotId);
    if (existing !== undefined) {
      return existing.promise;
    }

    const controller = new AbortController();
    const promise = this.request(spotId, controller).finally(() => {
      this.pending.delete(spotId);
    });
    this.pending.set(spotId, { promise, controller });
    return promise;
  }

  destroy(): void {
    this.destroyed = true;
    for (const { controller } of this.pending.values()) {
      controller.abort();
    }
    this.pending.clear();
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.cache.clear();
  }

  private async request(
    spotId: string,
    controller: AbortController,
  ): Promise<Conditions | null> {
    const url = `${this.endpoint}?${new URLSearchParams({ spot: spotId }).toString()}`;
    const fetchPromise = (async (): Promise<Conditions | null> => {
      const response = await this.deps.fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        return null;
      }
      const payload: unknown = await response.json();
      return normalizeConditions(payload, this.now());
    })();

    const result = await this.withTimeout(fetchPromise, controller);
    if (result === null || this.destroyed) {
      return null;
    }
    this.remember(spotId, result);
    return result;
  }

  private withTimeout(
    promise: Promise<Conditions | null>,
    controller: AbortController,
  ): Promise<Conditions | null> {
    return new Promise((resolve) => {
      let settled = false;
      let timer: Timer | null = null;

      const finish = (value: Conditions | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          this.timers.delete(timer);
        }
        controller.signal.removeEventListener("abort", handleAbort);
        resolve(value);
      };

      const handleAbort = (): void => {
        finish(null);
      };

      if (controller.signal.aborted) {
        finish(null);
        return;
      }

      controller.signal.addEventListener("abort", handleAbort, { once: true });
      timer = setTimeout(() => {
        controller.abort();
        finish(null);
      }, this.timeoutMs);
      this.timers.add(timer);

      promise.then(
        (value) => {
          finish(value);
        },
        () => {
          finish(null);
        },
      );
    });
  }

  private remember(spotId: string, conditions: Conditions): void {
    this.cache.delete(spotId);
    this.cache.set(spotId, { conditions, cachedAtMs: this.now() });

    const maxEntries = Math.max(1, this.deps.maxEntries);
    while (this.cache.size > maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) {
        return;
      }
      this.cache.delete(oldest);
    }
  }
}
