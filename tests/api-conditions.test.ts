import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { Conditions, FetchFn } from "../src/contracts.js";
import { handleApiRequest } from "../src/api/conditions.js";
import {
  czechWeatherCondition,
  pragueDateStamp,
  previousDateStamp,
} from "../src/api/chmi.js";

const FIXTURES = new URL("./fixtures/chmi/", import.meta.url);
const RECORDED_AT = new Date("2026-12-10T21:00:00Z");
const CONDITIONS_URL = "https://panorama.test/api/conditions";

function fixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

/** Shift a recorded fixture so its newest row lands at the given instant. */
function freshFixture(name: string, newestAtMs: number): Response {
  const payload = JSON.parse(fixture(name)) as {
    data: { data: { values: unknown[][] } };
  };
  const timestamps = payload.data.data.values
    .map((row) => (typeof row[2] === "string" ? Date.parse(row[2]) : Number.NaN))
    .filter((value) => !Number.isNaN(value));
  const shiftMs = newestAtMs - Math.max(...timestamps);
  for (const row of payload.data.data.values) {
    if (typeof row[2] === "string") {
      row[2] = new Date(Date.parse(row[2]) + shiftMs).toISOString();
    }
  }
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const PRADED_WEATHER_STATION = "0-203-0-11735";
const PRADED_SNOW_STATION = "0-203-0-20201004002";
const WRONG_STATION = "0-203-0-99999";
const ELEMENTS = ["T", "F", "Fprum", "SCEa", "ww", "X"] as const;
const TEN_MINUTE_MAX_AGE_MS = 60 * 60_000;
const DOCUMENTED_CONDITIONS = new Set([
  "Jasno",
  "Polojasno",
  "Oblačno",
  "Zataženo",
  "Mlha",
  "Mrznoucí mrholení",
  "Mrznoucí déšť",
  "Sněhová zrna",
  "Mrholení",
  "Déšť",
  "Sněžení",
  "Přeháňky",
  "Sněhové přeháňky",
  "Kroupy",
  "Bouřka",
]);

const pragueDayFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Prague",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function pragueDayStamp(date: Date): string {
  let year = "";
  let month = "";
  let day = "";
  for (const part of pragueDayFormatter.formatToParts(date)) {
    if (part.type === "year") year = part.value;
    if (part.type === "month") month = part.value;
    if (part.type === "day") day = part.value;
  }
  return `${year}${month}${day}`;
}

function toUtcDayMs(stamp: string): number {
  return Date.UTC(
    Number(stamp.slice(0, 4)),
    Number(stamp.slice(4, 6)) - 1,
    Number(stamp.slice(6, 8)),
  );
}

function latestRawValue(
  payload: unknown,
  stationId: string,
  element: string,
): { observedAtMs: number; rawValue: unknown } | undefined {
  const root = payload as
    | { data?: { data?: { values?: unknown } } }
    | null;
  const values = root?.data?.data?.values;
  if (!Array.isArray(values)) {
    return undefined;
  }

  let latest: { observedAtMs: number; rawValue: unknown } | undefined;
  for (const row of values) {
    if (!Array.isArray(row) || row.length < 4) {
      continue;
    }
    const cells = row as unknown[];
    const station = cells[0];
    const rowElement = cells[1];
    const timestamp = cells[2];
    const rawValue = cells[3];
    if (
      station !== stationId ||
      rowElement !== element ||
      typeof timestamp !== "string"
    ) {
      continue;
    }
    const observedAtMs = Date.parse(timestamp);
    if (Number.isNaN(observedAtMs)) {
      continue;
    }
    if (latest === undefined || observedAtMs > latest.observedAtMs) {
      latest = { observedAtMs, rawValue };
    }
  }
  return latest;
}

function expectedMetric(
  payload: unknown,
  stationId: string,
  element: string,
  maxAgeMs: number,
): number | undefined {
  const latest = latestRawValue(payload, stationId, element);
  if (
    latest === undefined ||
    RECORDED_AT.getTime() - latest.observedAtMs > maxAgeMs
  ) {
    return undefined;
  }
  const value = latest.rawValue;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

interface FetchCall {
  url: string;
}

interface FakeFetchOptions {
  /** Match an upstream file and replace the normal fixture response. */
  override?: (url: string) => Response | Promise<Response> | undefined;
}

function createFixtureFetch(options: FakeFetchOptions = {}): {
  fetch: FetchFn;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];

  const fetchFn: FetchFn = async (input) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.href
          : input;
    calls.push({ url });

    const overridden = options.override?.(url);
    if (overridden) {
      return overridden;
    }

    const match = /\/data\/(10m|1h)-(.+)-(\d{8})\.json$/.exec(url);
    if (!match) {
      return new Response(fixture("upstream-404.html"), { status: 404 });
    }

    const kind = match[1];
    const station = match[2];
    const dateStamp = match[3];
    if (kind === undefined || station === undefined || dateStamp === undefined) {
      return new Response(fixture("upstream-404.html"), { status: 404 });
    }

    const fixtureName = `${kind}-${station}-${dateStamp}.json`;
    try {
      return new Response(fixture(fixtureName), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return new Response(fixture("upstream-404.html"), { status: 404 });
      }
      throw error;
    }
  };

  return { fetch: fetchFn, calls };
}

async function getConditions(
  spot: string,
  fetchFn: FetchFn,
): Promise<{ response: Response; body: Conditions }> {
  const response = await handleApiRequest(
    new Request(`${CONDITIONS_URL}?spot=${spot}`),
    { fetch: fetchFn },
  );
  const body = (await response.json()) as Conditions;
  return { response, body };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(RECORDED_AT);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("handleApiRequest /api/conditions", () => {
  it("serves normalized 10-minute temperature, wind, and SCEa snow for a Catalog Spot", async () => {
    const { fetch, calls } = createFixtureFetch();

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(body).toEqual({
      temperatureC: -1.4,
      windSpeedMs: 1.9,
      wind: "1,9 m/s",
      snowDepthCm: 34,
      fetchedAtMs: RECORDED_AT.getTime(),
    });
    expect(calls.map((call) => call.url)).toEqual(
      expect.arrayContaining([
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11640-20261210.json",
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-10501021001-20261210.json",
        "https://opendata.chmi.cz/meteorology/climate/now/data/1h-0-203-0-11640-20261210.json",
      ]),
    );
  });

  it("uses the 1-hour synoptic ww code for a Czech weather condition and omits missing snow", async () => {
    const { fetch } = createFixtureFetch();

    const { response, body } = await getConditions("praded-vysilac", fetch);

    expect(response.status).toBe(200);
    expect(body).toEqual({
      temperatureC: -3,
      windSpeedMs: 14.4,
      wind: "14,4 m/s",
      weatherCondition: "Sněžení",
      fetchedAtMs: RECORDED_AT.getTime(),
    });
    expect(body).not.toHaveProperty("snowDepthCm");
  });

  it("omits stale 10-minute observations while keeping fresh hourly conditions", async () => {
    const staleNowMs = RECORDED_AT.getTime() + 41 * 60_000;
    vi.setSystemTime(new Date(staleNowMs));
    const { fetch } = createFixtureFetch();

    const { body } = await getConditions("praded-vysilac", fetch);

    expect(body).toEqual({
      weatherCondition: "Sněžení",
      fetchedAtMs: staleNowMs,
    });
  });

  it("keeps 10-minute and hourly observations through their 60-minute and 2-hour freshness boundaries", async () => {
    const atTenMinuteBoundary = RECORDED_AT.getTime() + 40 * 60_000;
    vi.setSystemTime(new Date(atTenMinuteBoundary));
    const first = createFixtureFetch();
    const boundary = await getConditions("praded-vysilac", first.fetch);
    expect(boundary.response.status).toBe(200);
    expect(boundary.body).toMatchObject({
      temperatureC: -3,
      windSpeedMs: 14.4,
      weatherCondition: "Sněžení",
    });

    const justPastTenMinuteBoundary = atTenMinuteBoundary + 1;
    vi.setSystemTime(new Date(justPastTenMinuteBoundary));
    const second = createFixtureFetch();
    const past = await getConditions("praded-vysilac", second.fetch);
    expect(past.response.status).toBe(200);
    expect(past.body).toEqual({
      weatherCondition: "Sněžení",
      fetchedAtMs: justPastTenMinuteBoundary,
    });

    const atHourlyBoundary = RECORDED_AT.getTime() + 60 * 60_000;
    vi.setSystemTime(new Date(atHourlyBoundary));
    const third = createFixtureFetch();
    const hourly = await getConditions("praded-vysilac", third.fetch);
    expect(hourly.response.status).toBe(200);
    expect(hourly.body).toEqual({
      weatherCondition: "Sněžení",
      fetchedAtMs: atHourlyBoundary,
    });

    const pastHourlyBoundary = atHourlyBoundary + 1;
    vi.setSystemTime(new Date(pastHourlyBoundary));
    const fourth = createFixtureFetch();
    const stale = await getConditions("praded-vysilac", fourth.fetch);
    expect(stale.response.status).toBe(200);
    expect(stale.body).toEqual({ fetchedAtMs: pastHourlyBoundary });
    expect(stale.response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 200 with an empty no-store payload when upstream succeeds with no fresh observations", async () => {
    const staleNowMs = RECORDED_AT.getTime() + 61 * 60_000;
    vi.setSystemTime(new Date(staleNowMs));
    const { fetch } = createFixtureFetch();

    const { response, body } = await getConditions("praded-vysilac", fetch);

    expect(response.status).toBe(200);
    expect(body).toEqual({ fetchedAtMs: staleNowMs });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 200 with an empty no-store payload when upstream files are missing", async () => {
    const missingFetch: FetchFn = () =>
      Promise.resolve(new Response("not found", { status: 404 }));
    const { response, body } = await getConditions(
      "praded-vysilac",
      missingFetch,
    );

    expect(response.status).toBe(200);
    expect(body).toEqual({ fetchedAtMs: RECORDED_AT.getTime() });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("degrades to a partial Conditions response when one upstream file fails", async () => {
    const { fetch } = createFixtureFetch({
      override: (url) =>
        url.includes("10m-0-203-0-11640") || url.includes("1h-0-203-0-11640")
          ? new Response("upstream down", { status: 503 })
          : undefined,
    });

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
    );
    expect(body).toEqual({
      snowDepthCm: 34,
      fetchedAtMs: RECORDED_AT.getTime(),
    });
  });

  it("returns 503 no-store when all upstream files fail with a network error", async () => {
    const failingFetch: FetchFn = () =>
      Promise.reject(new Error("network unavailable"));

    const { response, body } = await getConditions(
      "lysa-hora-rokytnice",
      failingFetch,
    );

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "upstream_unavailable" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("maps malformed upstream JSON to 503 no-store without throwing", async () => {
    const { fetch } = createFixtureFetch({
      override: () =>
        new Response(fixture("malformed-response.json"), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "upstream_unavailable" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("cancels non-ok upstream response bodies without reading them", async () => {
    const upstreamResponses: Response[] = [];
    const { fetch } = createFixtureFetch({
      override: (url) => {
        const fallback = url.endsWith("-20261209.json");
        const response = new Response(
          fallback ? "upstream down" : fixture("upstream-404.html"),
          { status: fallback ? 503 : 404 },
        );
        upstreamResponses.push(response);
        return response;
      },
    });

    const { response } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(upstreamResponses).toHaveLength(6);
    for (const upstream of upstreamResponses) {
      expect(upstream.bodyUsed).toBe(true);
    }
  });

  it("rejects an unknown Spot with a clean 4xx response and no upstream call", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(`${CONDITIONS_URL}?spot=not-a-spot`),
      { fetch },
    );

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
    await expect(response.json()).resolves.toMatchObject({
      error: "unknown_spot",
    });
  });

  it("rejects a missing Spot parameter with a clean 4xx response", async () => {
    const { fetch } = createFixtureFetch();

    const response = await handleApiRequest(new Request(CONDITIONS_URL), {
      fetch,
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "missing_spot",
    });
  });

  it("returns 404 for unsupported routes", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request("https://panorama.test/api/unknown?spot=lysa-hora-rokytnice"),
      { fetch },
    );

    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
    await expect(response.json()).resolves.toMatchObject({
      error: "not_found",
    });
  });

  it("uses the Czech local date and handles the midnight rollover", () => {
    vi.setSystemTime(new Date("2026-12-10T23:30:00Z"));

    expect(pragueDateStamp(Date.now())).toBe("20261211");
    expect(previousDateStamp("20261211")).toBe("20261210");
    expect(previousDateStamp("20260101")).toBe("20251231");
  });

  it("resolves a verified station WSI pair from the shared Catalog", async () => {
    const { fetch } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(
        `${CONDITIONS_URL}?weatherStationId=0-203-0-11640&snowStationId=0-203-0-10501021001`,
      ),
      { fetch },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      temperatureC: -1.4,
      snowDepthCm: 34,
    });
  });

  it("rejects a mismatched station WSI pair with a clean 4xx response", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(
        `${CONDITIONS_URL}?weatherStationId=0-203-0-10501021001&snowStationId=0-203-0-11640`,
      ),
      { fetch },
    );

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
    await expect(response.json()).resolves.toMatchObject({
      error: "unknown_station_pair",
    });
  });

  it("rejects a lone station WSI with a clean 4xx response", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(`${CONDITIONS_URL}?weatherStationId=0-203-0-11640`),
      { fetch },
    );

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
    await expect(response.json()).resolves.toMatchObject({
      error: "missing_station_pair",
    });
  });

  it("resolves a station pair sharing a weather WSI with earlier Catalog entries", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(
        `${CONDITIONS_URL}?weatherStationId=0-203-0-11420&snowStationId=0-203-0-11302058001`,
      ),
      { fetch },
    );

    expect(response.status).toBe(200);
    expect(calls.map((call) => call.url)).toEqual(
      expect.arrayContaining([
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11420-20261210.json",
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11302058001-20261210.json",
      ]),
    );
    expect(calls.some((call) => call.url.includes("0-203-0-11430"))).toBe(
      false,
    );
  });

  it("returns 405 with an Allow header for unsupported methods", async () => {
    const { fetch, calls } = createFixtureFetch();

    const response = await handleApiRequest(
      new Request(`${CONDITIONS_URL}?spot=lysa-hora-rokytnice`, {
        method: "POST",
      }),
      { fetch },
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(calls).toHaveLength(0);
  });

  it("aborts a hung upstream request after the timeout and returns empty Conditions", async () => {
    const hangingFetch: FetchFn = (input, init) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      if (!url.endsWith("-20261210.json")) {
        return Promise.resolve(
          new Response(fixture("upstream-404.html"), { status: 404 }),
        );
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    };

    const pending = getConditions("lysa-hora-rokytnice", hangingFetch);
    await vi.advanceTimersByTimeAsync(8_000);
    const { response, body } = await pending;

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "upstream_unavailable" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("shares one timeout budget across the previous-day fallback", async () => {
    const fallbackFetch: FetchFn = (input, init) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      if (url.endsWith("-20261210.json")) {
        return Promise.resolve(
          new Response(fixture("upstream-404.html"), { status: 404 }),
        );
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    };

    const startedAt = Date.now();
    const pending = getConditions("lysa-hora-rokytnice", fallbackFetch);
    await vi.advanceTimersByTimeAsync(8_000);
    const { response, body } = await pending;

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "upstream_unavailable" });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(8_000);
  });

  it("aborts a stalled upstream response body after the timeout and returns empty Conditions", async () => {
    const stalledBodyFetch: FetchFn = (input, init) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      if (!url.endsWith("-20261210.json")) {
        return Promise.resolve(
          new Response(fixture("upstream-404.html"), { status: 404 }),
        );
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(
        new Response(body, {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    const pending = getConditions("lysa-hora-rokytnice", stalledBodyFetch);
    await vi.advanceTimersByTimeAsync(8_000);
    const { response, body } = await pending;

    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "upstream_unavailable" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("falls back to the previous Prague day across the midnight rollover", async () => {
    vi.setSystemTime(new Date("2026-12-10T23:30:00Z"));
    const { fetch, calls } = createFixtureFetch({
      override: (url) => {
        if (url.endsWith("-20261211.json")) {
          return new Response(fixture("upstream-404.html"), { status: 404 });
        }
        const match = /\/data\/(10m|1h)-(.+)-20261210\.json$/.exec(url);
        if (match === null) {
          return undefined;
        }
        const kind = match[1];
        const station = match[2];
        if (kind === undefined || station === undefined) {
          return undefined;
        }
        return freshFixture(
          `${kind}-${station}-20261210.json`,
          new Date("2026-12-10T23:25:00Z").getTime(),
        );
      },
    });

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(calls.map((call) => call.url)).toEqual(
      expect.arrayContaining([
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11640-20261211.json",
        "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11640-20261210.json",
      ]),
    );
    expect(response.status).toBe(200);
    expect(body).toEqual({
      temperatureC: -1.4,
      windSpeedMs: 1.9,
      wind: "1,9 m/s",
      snowDepthCm: 34,
      fetchedAtMs: new Date("2026-12-10T23:30:00Z").getTime(),
    });
  });

  it("keeps Prague date stamps and previous-day fallback valid across the calendar", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2000-01-01T00:00:00Z"),
          max: new Date("2035-12-31T23:59:59Z"),
          noInvalidDate: true,
        }),
        (date) => {
          const stamp = pragueDateStamp(date.getTime());
          expect(stamp).toMatch(/^\d{8}$/);
          expect(stamp).toBe(pragueDayStamp(date));

          const previous = previousDateStamp(stamp);
          expect(previous).toMatch(/^\d{8}$/);
          expect(
            toUtcDayMs(stamp) - toUtcDayMs(previous),
          ).toBe(86_400_000);
        },
      ),
      { seed: 42, numRuns: 100 },
    );
  });

  it("handles year and DST Prague calendar boundaries", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["2026-01-01T00:30:00+01:00", "20260101", "20251231"],
      ["2026-03-29T03:30:00+02:00", "20260329", "20260328"],
      ["2026-10-25T02:30:00+01:00", "20261025", "20261024"],
      ["2025-12-31T23:30:00+01:00", "20251231", "20251230"],
    ];

    for (const [iso, stamp, previous] of cases) {
      expect(pragueDateStamp(Date.parse(iso))).toBe(stamp);
      expect(previousDateStamp(stamp)).toBe(previous);
    }
  });

  it("maps weather codes only to documented Czech labels", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer(),
          fc.double({ noNaN: true, noDefaultInfinity: true }),
          fc.constant(Number.NaN),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.constant(Number.NEGATIVE_INFINITY),
          fc.constant(undefined),
        ),
        (code) => {
          const label = czechWeatherCondition(code);
          expect(label === undefined || DOCUMENTED_CONDITIONS.has(label)).toBe(
            true,
          );
        },
      ),
      { seed: 42, numRuns: 100 },
    );
  });

  it("normalizes structured ČHMÚ envelopes with latest-row-wins and blank omission", async () => {
    const stationArb = fc.constantFrom(
      PRADED_WEATHER_STATION,
      PRADED_SNOW_STATION,
      WRONG_STATION,
    );
    const elementArb = fc.constantFrom(...ELEMENTS);
    const timestampArb = fc.oneof(
      fc.constant("2026-12-10T20:40:00Z"),
      fc.constant("2026-12-10T23:59:59Z"),
      fc.constant("2026-12-11T00:00:00Z"),
      fc
        .date({
          min: new Date("2025-12-01T00:00:00Z"),
          max: new Date("2027-01-01T00:00:00Z"),
          noInvalidDate: true,
        })
        .map((date) => date.toISOString()),
      fc.string(),
    );
    const valueArb = fc.oneof(
      fc.double({
        min: -50,
        max: 100,
        noNaN: true,
        noDefaultInfinity: true,
      }),
      fc.integer({ min: 0, max: 99 }),
      fc.integer({ min: 500, max: 599 }),
      fc.integer({ min: 100, max: 999 }),
      fc.constantFrom(
        "",
        " ",
        "12,5",
        "NaN",
        "Infinity",
        "abc",
        "12.5",
        "-3",
        "0",
        null,
      ),
    );
    const structuredPayloadArb = fc.record({
      data: fc.record({
        data: fc.record({
          header: fc.constant("STATION,ELEMENT,DT,VAL,FLAG,QUALITY"),
          values: fc.array(
            fc.tuple(
              stationArb,
              elementArb,
              timestampArb,
              valueArb,
              fc.constant(""),
              fc.integer({ min: 1, max: 5 }),
            ),
            { maxLength: 16 },
          ),
        }),
      }),
    });
    const blindPayloadArb = fc.oneof(
      fc.jsonValue(),
      fc.dictionary(fc.string(), fc.jsonValue()),
      fc.array(fc.array(fc.jsonValue())),
    );
    const payloadArb = fc.oneof(
      blindPayloadArb.map((payload) => ({
        payload,
        structured: false as const,
      })),
      structuredPayloadArb.map((payload) => ({
        payload,
        structured: true as const,
      })),
    );

    await fc.assert(
      fc.asyncProperty(payloadArb, async ({ payload, structured }) => {
        const fetchFn: FetchFn = () =>
          Promise.resolve(
            new Response(JSON.stringify(payload), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );

        const { response, body } = await getConditions(
          "praded-vysilac",
          fetchFn,
        );

        expect(response.status).toBe(200);
        expect(body.fetchedAtMs).toBe(RECORDED_AT.getTime());
        for (const metric of [
          body.temperatureC,
          body.snowDepthCm,
          body.windSpeedMs,
        ]) {
          if (metric !== undefined) {
            expect(Number.isFinite(metric)).toBe(true);
          }
        }
        if (body.weatherCondition !== undefined) {
          expect(DOCUMENTED_CONDITIONS.has(body.weatherCondition)).toBe(true);
        }

        if (structured) {
          const temperature = expectedMetric(
            payload,
            PRADED_WEATHER_STATION,
            "T",
            TEN_MINUTE_MAX_AGE_MS,
          );
          const wind =
            expectedMetric(
              payload,
              PRADED_WEATHER_STATION,
              "F",
              TEN_MINUTE_MAX_AGE_MS,
            ) ??
            expectedMetric(
              payload,
              PRADED_WEATHER_STATION,
              "Fprum",
              TEN_MINUTE_MAX_AGE_MS,
            );
          const snow =
            expectedMetric(
              payload,
              PRADED_SNOW_STATION,
              "SCEa",
              TEN_MINUTE_MAX_AGE_MS,
            ) ??
            expectedMetric(
              payload,
              PRADED_WEATHER_STATION,
              "SCEa",
              TEN_MINUTE_MAX_AGE_MS,
            );

          expect(body.temperatureC).toBe(temperature);
          expect(body.windSpeedMs).toBe(wind);
          expect(body.snowDepthCm).toBe(snow);
          expect(body.wind).toBe(
            wind === undefined
              ? undefined
              : `${String(wind).replace(".", ",")} m/s`,
          );
        }
      }),
      { seed: 42, numRuns: 100 },
    );
  });
});
