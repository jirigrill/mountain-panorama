import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { Conditions, FetchFn } from "../src/contracts.js";
import { handleApiRequest } from "../src/api/conditions.js";
import { pragueDateStamp, previousDateStamp } from "../src/api/chmi.js";

const FIXTURES = new URL("./fixtures/chmi/", import.meta.url);
const RECORDED_AT = new Date("2026-12-10T21:00:00Z");
const CONDITIONS_URL = "https://panorama.test/api/conditions";

function fixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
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
    expect(response.headers.get("cache-control")).toContain("public");
    expect(response.headers.get("cache-control")).toContain("max-age=600");
    expect(response.headers.get("cache-control")).toContain("s-maxage=600");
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

  it("degrades to a partial Conditions response when one upstream file fails", async () => {
    const { fetch } = createFixtureFetch({
      override: (url) =>
        url.includes("10m-0-203-0-11640") || url.includes("1h-0-203-0-11640")
          ? new Response("upstream down", { status: 503 })
          : undefined,
    });

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(200);
    expect(body).toEqual({
      snowDepthCm: 34,
      fetchedAtMs: RECORDED_AT.getTime(),
    });
  });

  it("returns a clean empty Conditions response when all upstream files fail", async () => {
    const failingFetch: FetchFn = () =>
      Promise.reject(new Error("network unavailable"));

    const { response, body } = await getConditions(
      "lysa-hora-rokytnice",
      failingFetch,
    );

    expect(response.status).toBe(200);
    expect(body).toEqual({ fetchedAtMs: RECORDED_AT.getTime() });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("handles malformed upstream JSON without throwing", async () => {
    const { fetch } = createFixtureFetch({
      override: () =>
        new Response(fixture("malformed-response.json"), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const { response, body } = await getConditions("lysa-hora-rokytnice", fetch);

    expect(response.status).toBe(200);
    expect(body).toEqual({ fetchedAtMs: RECORDED_AT.getTime() });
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

  it("never throws for arbitrary malformed upstream payloads", async () => {
    const payloadArb = fc.oneof(
      fc.jsonValue(),
      fc.dictionary(fc.string(), fc.jsonValue()),
      fc.array(fc.array(fc.jsonValue())),
    );

    await fc.assert(
      fc.asyncProperty(payloadArb, async (payload) => {
        const fetchFn: FetchFn = () =>
          Promise.resolve(
            new Response(JSON.stringify(payload), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );

        const { response, body } = await getConditions("praded-vysilac", fetchFn);

        expect(response.status).toBe(200);
        expect(body.fetchedAtMs).toBe(RECORDED_AT.getTime());
      }),
      { seed: 42, numRuns: 40 },
    );
  });
});
