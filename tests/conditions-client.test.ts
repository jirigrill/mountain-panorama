import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONDITIONS_MAX_AGE_MS,
  CONDITIONS_TIMEOUT_MS,
  ConditionsClient,
} from "../src/conditions/client.js";
import { createFakeConditionsFetch } from "./support/fake-conditions-fetch.js";

const NOW_MS = Date.UTC(2026, 11, 7, 15, 0, 0);

const CONDITIONS = {
  temperatureC: -4.2,
  snowDepthCm: 112,
  windSpeedMs: 9,
  weatherCondition: "Sněžení",
  fetchedAtMs: NOW_MS,
} as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ConditionsClient", () => {
  it("fetches Conditions on demand and caches the normalized snapshot per Spot", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const pending = client.prefetch("lysa-hora-rokytnice");
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe("/api/conditions?spot=lysa-hora-rokytnice");

    fake.calls[0]?.resolve(CONDITIONS);
    await expect(pending).resolves.toEqual(CONDITIONS);
    expect(client.get("lysa-hora-rokytnice")).toEqual(CONDITIONS);
    expect(client.get("dvoracky-panorama")).toBeNull();

    client.destroy();
  });

  it("deduplicates concurrent pre-fetches for the same Spot", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const first = client.prefetch("lysa-hora-rokytnice");
    const second = client.prefetch("lysa-hora-rokytnice");
    expect(first).toBe(second);
    expect(fake.calls).toHaveLength(1);

    fake.calls[0]?.resolve(CONDITIONS);
    await expect(first).resolves.toEqual(CONDITIONS);

    client.destroy();
  });

  it("bounds the cache to maxEntries and evicts the oldest Spot", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 2 });

    for (const spotId of ["one", "two", "three"]) {
      const pending = client.prefetch(spotId);
      fake.calls.at(-1)?.resolve({ temperatureC: 1, fetchedAtMs: NOW_MS });
      await pending;
    }

    expect(client.get("one")).toBeNull();
    expect(client.get("two")).toEqual({ temperatureC: 1, fetchedAtMs: NOW_MS });
    expect(client.get("three")).toEqual({ temperatureC: 1, fetchedAtMs: NOW_MS });

    client.destroy();
  });

  it("omits stale cached Conditions instead of rendering old readings", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const pending = client.prefetch("lysa-hora-rokytnice");
    fake.calls[0]?.resolve(CONDITIONS);
    await pending;
    expect(client.get("lysa-hora-rokytnice")).toEqual(CONDITIONS);

    vi.advanceTimersByTime(CONDITIONS_MAX_AGE_MS + 1);
    expect(client.get("lysa-hora-rokytnice")).toBeNull();

    client.destroy();
  });

  it("drops a payload that is already stale when it is received", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const pending = client.prefetch("lysa-hora-rokytnice");
    fake.calls[0]?.resolve({
      temperatureC: -4.2,
      snowDepthCm: 112,
      fetchedAtMs: NOW_MS - CONDITIONS_MAX_AGE_MS - 1,
    });

    await expect(pending).resolves.toBeNull();
    expect(client.get("lysa-hora-rokytnice")).toBeNull();

    client.destroy();
  });

  it("expires cached Conditions based on the payload fetchedAtMs, not receipt time", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });
    const ageAtReceiptMs = 120_000;

    const pending = client.prefetch("lysa-hora-rokytnice");
    fake.calls[0]?.resolve({
      temperatureC: -4.2,
      fetchedAtMs: NOW_MS - ageAtReceiptMs,
    });
    await pending;

    vi.advanceTimersByTime(CONDITIONS_MAX_AGE_MS - ageAtReceiptMs);
    expect(client.get("lysa-hora-rokytnice")).not.toBeNull();

    vi.advanceTimersByTime(1);
    expect(client.get("lysa-hora-rokytnice")).toBeNull();

    client.destroy();
  });

  it("resolves null on HTTP or network failures without rejecting", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const httpFailure = client.prefetch("lysa-hora-rokytnice");
    fake.calls[0]?.httpError(503);
    await expect(httpFailure).resolves.toBeNull();

    const networkFailure = client.prefetch("dvoracky-panorama");
    fake.calls[1]?.reject(new Error("network down"));
    await expect(networkFailure).resolves.toBeNull();

    client.destroy();
  });

  it("times out a stalled request, aborts it, and resolves null", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const pending = client.prefetch("lysa-hora-rokytnice");
    expect(fake.calls[0]?.signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(CONDITIONS_TIMEOUT_MS);

    await expect(pending).resolves.toBeNull();
    expect(fake.calls[0]?.signal?.aborted).toBe(true);
    expect(client.get("lysa-hora-rokytnice")).toBeNull();

    client.destroy();
  });

  it("aborts pending requests and ignores late results on teardown", async () => {
    const fake = createFakeConditionsFetch();
    const client = new ConditionsClient({ fetch: fake.fetch, maxEntries: 14 });

    const pending = client.prefetch("lysa-hora-rokytnice");
    const signal = fake.calls[0]?.signal;

    client.destroy();

    expect(signal?.aborted).toBe(true);
    await expect(pending).resolves.toBeNull();
    expect(client.get("lysa-hora-rokytnice")).toBeNull();
    await expect(client.prefetch("dvoracky-panorama")).resolves.toBeNull();
    expect(fake.calls).toHaveLength(1);
  });
});
