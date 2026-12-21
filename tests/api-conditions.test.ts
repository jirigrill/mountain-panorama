import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { Conditions, FetchFn, Logger } from "../src/contracts.js";
import { handleApiRequest } from "../src/api/conditions.js";
import { pragueDateStamp, previousDateStamp } from "../src/api/chmi.js";
import { parseDwdPoiObservations } from "../src/api/dwd.js";

const CHMI_FIXTURES = new URL("./fixtures/chmi/", import.meta.url);
const DWD_FIXTURES = new URL("./fixtures/dwd/", import.meta.url);
const RECORDED_AT = new Date("2026-12-10T21:00:00Z");
const DWD_RECORDED_AT = new Date("2026-12-21T15:30:00Z");
const CONDITIONS_URL = "https://panorama.test/api/conditions";

function chmiFixture(name: string): string {
  return readFileSync(new URL(name, CHMI_FIXTURES), "utf8");
}

function dwdFixture(name: string): string {
  return readFileSync(new URL(name, DWD_FIXTURES), "utf8");
}

/** Shift a recorded ČHMÚ fixture so its newest row lands at the given instant. */
function freshFixture(name: string, newestAtMs: number): Response {
  const payload = JSON.parse(chmiFixture(name)) as {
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
const ELEMENTS = ["T", "F", "Fprum", "SCEa", "X"] as const;
const TWO_HOURS_MS = 2 * 60 * 60_000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60_000;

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

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function parseRowForMetric(
  row: unknown,
  stationId: string,
  element: string,
): { observedAtMs: number; value: number } | undefined {
  if (!Array.isArray(row) || row.length < 4) return undefined;
  const cells = row as unknown[];
  if (
    cells[0] !== stationId ||
    cells[1] !== element ||
    typeof cells[2] !== "string"
  ) {
    return undefined;
  }
  const observedAtMs = Date.parse(cells[2]);
  const value = toFiniteNumber(cells[3]);
  if (Number.isNaN(observedAtMs) || value === undefined) return undefined;
  return { observedAtMs, value };
}

function expectedMetric(
  payload: unknown,
  stationId: string,
  element: string,
  maxAgeMs: number,
  nowMs: number,
): number | undefined {
  const root = payload as { data?: { data?: { values?: unknown } } } | null;
  const values = root?.data?.data?.values;
  if (!Array.isArray(values)) return undefined;

  let latest: { observedAtMs: number; value: number } | undefined;
  for (const row of values) {
    const parsed = parseRowForMetric(row, stationId, element);
    if (
      parsed !== undefined &&
      (latest === undefined || parsed.observedAtMs > latest.observedAtMs)
    ) {
      latest = parsed;
    }
  }
  if (latest === undefined || nowMs - latest.observedAtMs > maxAgeMs) {
    return undefined;
  }
  return latest.value;
}

interface FetchCall {
  url: string;
}

interface FakeFetchOptions {
  /** Match an upstream URL and replace the normal fixture response. */
  override?: (url: string) => Response | Promise<Response> | undefined;
}

function readFixtureResponse(
  reader: (name: string) => string,
  name: string,
  contentType: string,
  notFoundBody: string,
): Response {
  try {
    return new Response(reader(name), {
      status: 200,
      headers: { "content-type": contentType },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return new Response(notFoundBody, { status: 404 });
    }
    throw error;
  }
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

    const dwdMatch = /\/poi\/(\d{5})-BEOB\.csv$/.exec(url);
    if (dwdMatch?.[1] !== undefined) {
      return readFixtureResponse(
        dwdFixture,
        `${dwdMatch[1]}-BEOB.csv`,
        "text/csv; charset=utf-8",
        "not found",
      );
    }

    const chmiMatch = /\/data\/10m-(.+)-(\d{8})\.json$/.exec(url);
    const station = chmiMatch?.[1];
    const dateStamp = chmiMatch?.[2];
    if (station === undefined || dateStamp === undefined) {
      return new Response(chmiFixture("upstream-404.html"), { status: 404 });
    }

    return readFixtureResponse(
      chmiFixture,
      `10m-${station}-${dateStamp}.json`,
      "application/json",
      chmiFixture("upstream-404.html"),
    );
  };

  return { fetch: fetchFn, calls };
}

async function getConditions(
  spot: string,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<{ response: Response; body: Conditions }> {
  const response = await handleApiRequest(
    new Request(`${CONDITIONS_URL}?spot=${spot}`),
    log === undefined ? { fetch: fetchFn } : { fetch: fetchFn, log },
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
  it("deduplicates shared primary ObservationSources across metrics and skips backups when fresh", async () => {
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
      snowDepthCm: 61,
      fetchedAtMs: RECORDED_AT.getTime(),
    });
    // All three metrics share chmi-10m:0-203-0-11640 -> 1 upstream fetch, backup never called.
    expect(calls.map((call) => call.url)).toEqual([
      "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11640-20261210.json",
    ]);
    expect(body).not.toHaveProperty("weatherCondition");
  });

  it("extracts latest non-empty ČHMÚ readings when trailing rows are padded with empty strings", async () => {
    const { fetch, calls } = createFixtureFetch();
    const infoLogs: Array<{ event: string; details?: Readonly<Record<string, unknown>> }> = [];
    const log: Logger = {
      info: (event, details) => {
        infoLogs.push({ event, details });
      },
      warn: () => {},
    };

    // Malý Děd (0-203-0-20201004002) has SCEa=31 at 20:10Z followed by "" at 20:20/20:30/20:40Z.
    const { response, body } = await getConditions("praded-vysilac", fetch, log);

    expect(response.status).toBe(200);
    expect(body).toEqual({
      temperatureC: -3,
      windSpeedMs: 14.4,
      wind: "14,4 m/s",
      snowDepthCm: 31,
      fetchedAtMs: RECORDED_AT.getTime(),
    });
    expect(body).not.toHaveProperty("weatherCondition");
    expect(calls.map((call) => call.url)).toEqual([
      "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-11735-20261210.json",
      "https://opendata.chmi.cz/meteorology/climate/now/data/10m-0-203-0-20201004002-20261210.json",
    ]);
    const responseLog = infoLogs.find(
      (entry) => entry.event === "api.response",
    );
    expect(responseLog?.details?.conditions).toEqual({
      temperatureC: -3,
      wind: "14,4 m/s",
      snowDepthCm: 31,
    });
  });

  it("enforces asymmetric freshness windows (<= 2 h for temp/wind, <= 24 h for snow depth)", async () => {
    // Praděd T/F latest row is 20:40Z; Malý Děd SCEa latest non-empty row is 20:10Z.
    // At 22:40Z (2h after 20:40Z): temp & wind are at boundary (valid), snow is 2h30m old (valid).
    const atTwoHourBoundary = Date.parse("2026-12-10T22:40:00Z");
    vi.setSystemTime(new Date(atTwoHourBoundary));
    const boundary = await getConditions("praded-vysilac", createFixtureFetch().fetch);
    expect(boundary.response.status).toBe(200);
    expect(boundary.body).toEqual({
      temperatureC: -3,
      windSpeedMs: 14.4,
      wind: "14,4 m/s",
      snowDepthCm: 31,
      fetchedAtMs: atTwoHourBoundary,
    });

    // 1 ms past 2h for temp/wind (22:40:00.001Z): temp & wind drop out, snow (2h30m) stays fresh!
    const pastTwoHours = atTwoHourBoundary + 1;
    vi.setSystemTime(new Date(pastTwoHours));
    const snowOnly = await getConditions("praded-vysilac", createFixtureFetch().fetch);
    expect(snowOnly.response.status).toBe(200);
    expect(snowOnly.response.headers.get("cache-control")).toBe(
      "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
    );
    expect(snowOnly.body).toEqual({
      snowDepthCm: 31,
      fetchedAtMs: pastTwoHours,
    });

    // At 24h after 20:10Z (2026-12-11T20:10:00Z): snow is still valid via previous-day file.
    const atSnowBoundary = Date.parse("2026-12-11T20:10:00Z");
    vi.setSystemTime(new Date(atSnowBoundary));
    const snowAt24h = await getConditions("praded-vysilac", createFixtureFetch().fetch);
    expect(snowAt24h.response.status).toBe(200);
    expect(snowAt24h.body).toEqual({
      snowDepthCm: 31,
      fetchedAtMs: atSnowBoundary,
    });

    // 1 ms past 24h for snow: all metrics stale -> 200 no-store empty Conditions.
    const pastSnowBoundary = atSnowBoundary + 1;
    vi.setSystemTime(new Date(pastSnowBoundary));
    const allStale = await getConditions("praded-vysilac", createFixtureFetch().fetch);
    expect(allStale.response.status).toBe(200);
    expect(allStale.body).toEqual({ fetchedAtMs: pastSnowBoundary });
    expect(allStale.response.headers.get("cache-control")).toBe("no-store");
  });

  it("falls back sequentially to backup ObservationSources when primary fails", async () => {
    vi.setSystemTime(DWD_RECORDED_AT);
    const { fetch, calls } = createFixtureFetch({
      override: (url) => {
        if (url.includes("0-203-0-11420")) {
          return new Response("upstream down", { status: 503 });
        }
        return undefined;
      },
    });

    // Klínovec: temp/wind primary chmi 11420 fails -> falls back to dwd-poi:10578;
    // snowDepth primary is already dwd-poi:10578 -> deduplicated to 1 DWD fetch!
    const { response, body } = await getConditions("klinovec-ptz-jachymovska", fetch);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
    );
    expect(body).toEqual({
      temperatureC: -0.2,
      windSpeedMs: 6.4,
      wind: "6,4 m/s",
      snowDepthCm: 56,
      fetchedAtMs: DWD_RECORDED_AT.getTime(),
    });
    expect(
      calls.filter((c) => c.url.includes("10578-BEOB.csv")),
    ).toHaveLength(1);
  });

  it("omits deliberately unbound metrics without upstream calls (Boží Dar)", async () => {
    vi.setSystemTime(DWD_RECORDED_AT);
    const { fetch, calls } = createFixtureFetch();

    // Boží Dar binds only wind (dwd-poi:10578 -> chmi 11420); temperature & snowDepth are [].
    const { response, body } = await getConditions("bozi-dar-novako", fetch);

    expect(response.status).toBe(200);
    expect(body).toEqual({
      windSpeedMs: 6.4,
      wind: "6,4 m/s",
      fetchedAtMs: DWD_RECORDED_AT.getTime(),
    });
    expect(body).not.toHaveProperty("temperatureC");
    expect(body).not.toHaveProperty("snowDepthCm");
    expect(calls.map((c) => c.url)).toEqual([
      "https://opendata.dwd.de/weather/weather_reports/poi/10578-BEOB.csv",
    ]);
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

  it("degrades to a partial Conditions response when one upstream source fails", async () => {
    const { fetch } = createFixtureFetch({
      override: (url) =>
        url.includes("10m-0-203-0-11735")
          ? new Response("upstream down", { status: 503 })
          : undefined,
    });

    // Praděd primary weather fails -> temperature falls back to Malý Děd (-2.5°C),
    // wind has no backup (omitted), snow comes from Malý Děd (31 cm).
    const { response, body } = await getConditions("praded-vysilac", fetch);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
    );
    expect(body).toEqual({
      temperatureC: -2.5,
      snowDepthCm: 31,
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
        new Response(chmiFixture("malformed-response.json"), {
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
          fallback ? "upstream down" : chmiFixture("upstream-404.html"),
          { status: fallback ? 503 : 404 },
        );
        upstreamResponses.push(response);
        return response;
      },
    });

    const { response } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(upstreamResponses).toHaveLength(4);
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

  it("rejects a missing Spot parameter and legacy station query params with 400 missing_spot", async () => {
    const { fetch, calls } = createFixtureFetch();

    const missing = await handleApiRequest(new Request(CONDITIONS_URL), {
      fetch,
    });
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toMatchObject({
      error: "missing_spot",
    });

    const legacy = await handleApiRequest(
      new Request(
        `${CONDITIONS_URL}?weatherStationId=0-203-0-11640&snowStationId=0-203-0-10501021001`,
      ),
      { fetch },
    );
    expect(legacy.status).toBe(400);
    await expect(legacy.json()).resolves.toMatchObject({
      error: "missing_spot",
    });
    expect(calls).toHaveLength(0);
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

  it("aborts a hung upstream request after the timeout and returns 503", async () => {
    const hangingFetch: FetchFn = (input, init) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      if (!url.endsWith("-20261210.json")) {
        return Promise.resolve(
          new Response(chmiFixture("upstream-404.html"), { status: 404 }),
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
          new Response(chmiFixture("upstream-404.html"), { status: 404 }),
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

  it("aborts a stalled upstream response body after the timeout and returns 503", async () => {
    const stalledBodyFetch: FetchFn = (input, init) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      if (!url.endsWith("-20261210.json")) {
        return Promise.resolve(
          new Response(chmiFixture("upstream-404.html"), { status: 404 }),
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
          return new Response(chmiFixture("upstream-404.html"), { status: 404 });
        }
        const match = /\/data\/10m-(.+)-20261210\.json$/.exec(url);
        if (match === null) {
          return undefined;
        }
        const station = match[1];
        if (station === undefined) {
          return undefined;
        }
        return freshFixture(
          `10m-${station}-20261210.json`,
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
      snowDepthCm: 61,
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
          expect(toUtcDayMs(stamp) - toUtcDayMs(previous)).toBe(86_400_000);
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

  it("normalizes structured ČHMÚ envelopes with latest-non-empty-wins and asymmetric freshness", async () => {
    const stationArb = fc.constantFrom(
      PRADED_WEATHER_STATION,
      PRADED_SNOW_STATION,
      WRONG_STATION,
    );
    const elementArb = fc.constantFrom(...ELEMENTS);
    const timestampArb = fc.oneof(
      fc.constant("2026-12-10T20:40:00Z"),
      fc.constant("2026-12-10T18:00:00Z"),
      fc.constant("2026-12-10T06:00:00Z"),
      fc.constant("2026-12-10T23:59:59Z"),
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

    const nowMs = RECORDED_AT.getTime();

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
        expect(body.fetchedAtMs).toBe(nowMs);
        for (const metric of [
          body.temperatureC,
          body.snowDepthCm,
          body.windSpeedMs,
        ]) {
          if (metric !== undefined) {
            expect(Number.isFinite(metric)).toBe(true);
          }
        }
        expect("weatherCondition" in body).toBe(false);

        if (structured) {
          const temperature =
            expectedMetric(payload, PRADED_WEATHER_STATION, "T", TWO_HOURS_MS, nowMs) ??
            expectedMetric(payload, PRADED_SNOW_STATION, "T", TWO_HOURS_MS, nowMs);
          const wind =
            expectedMetric(payload, PRADED_WEATHER_STATION, "F", TWO_HOURS_MS, nowMs) ??
            expectedMetric(payload, PRADED_WEATHER_STATION, "Fprum", TWO_HOURS_MS, nowMs);
          const snow = expectedMetric(
            payload,
            PRADED_SNOW_STATION,
            "SCEa",
            TWENTY_FOUR_HOURS_MS,
            nowMs,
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

  it("parses structured and arbitrary DWD POI CSV payloads safely without throwing", () => {
    const headerLine =
      "Datum;Uhrzeit (UTC);dry_bulb_temperature_at_2_meter_above_ground;mean_wind_speed_during last_10_min_at_10_meters_above_ground;total_snow_depth";
    const unitLine = "10578;Unit;Grad C;km/h;cm";
    const germanLine = "Datum;Uhrzeit (UTC);Temperatur;Wind;Schnee";

    const cellArb = fc.oneof(
      fc.constant("---"),
      fc.constant(""),
      fc.constant("abc"),
      fc.integer({ min: -30, max: 80 }).map((n) => String(n)),
      fc
        .double({ min: -30, max: 80, noNaN: true, noDefaultInfinity: true })
        .map((n) => n.toFixed(1).replace(".", ",")),
    );
    const rowArb = fc
      .tuple(
        fc.constantFrom("21.12.26", "20.12.26", "bad-date"),
        fc.constantFrom("15:00", "14:00", "06:00", "99:99"),
        cellArb,
        cellArb,
        cellArb,
      )
      .map((cols) => cols.join(";"));

    const structuredCsvArb = fc
      .array(rowArb, { maxLength: 8 })
      .map((rows) => [headerLine, unitLine, germanLine, ...rows].join("\n"));

    fc.assert(
      fc.property(fc.oneof(fc.string(), structuredCsvArb), (csv) => {
        const parsed = parseDwdPoiObservations(csv);
        for (const obs of [parsed.temperature, parsed.wind, parsed.snowDepth]) {
          if (obs !== undefined) {
            expect(Number.isFinite(obs.value)).toBe(true);
            expect(Number.isFinite(obs.observedAtMs)).toBe(true);
          }
        }
      }),
      { seed: 42, numRuns: 100 },
    );
  });
});
