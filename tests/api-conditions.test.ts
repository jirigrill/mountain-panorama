import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApiRequest } from "../src/api/conditions.js";
import type { FetchFn } from "../src/contracts.js";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/chmu/", import.meta.url));
const NOW_MS = Date.UTC(2026, 11, 7, 15, 0, 0);

function fixture(name: string): Response {
  return new Response(readFileSync(`${FIXTURE_DIR}${name}`, "utf8"), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** Serves committed ČHMÚ fixtures by URL suffix and 404s everything else. */
function fixtureFetch(routes: Readonly<Record<string, () => Response>>): FetchFn {
  return (input) => {
    const url = input instanceof Request ? input.url : String(input);
    for (const [suffix, create] of Object.entries(routes)) {
      if (url.endsWith(suffix)) {
        return Promise.resolve(create());
      }
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  };
}

function conditionsRequest(spot: string): Request {
  return new Request(`https://mountain-panorama.example/api/conditions?spot=${spot}`);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("handleApiRequest /api/conditions", () => {
  it("serves normalized Conditions with edge cache headers for a valid Spot", async () => {
    const fetchFn = fixtureFetch({
      "10m-0-203-0-11640-20261207.json": () =>
        fixture("10m-0-203-0-11640-20261207.json"),
      "10m-0-203-0-10501021001-20261207.json": () =>
        fixture("10m-0-203-0-10501021001-20261207.json"),
    });

    const response = await handleApiRequest(conditionsRequest("lysa-hora-rokytnice"), {
      fetch: fetchFn,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=60, s-maxage=600, stale-while-revalidate=120",
    );
    expect(await response.json()).toEqual({
      temperatureC: 0,
      snowDepthCm: 11,
      windSpeedMs: 0.6,
      fetchedAtMs: NOW_MS,
    });
  });

  it("normalizes a synoptic weather condition and omits a missing snow metric", async () => {
    const fetchFn = fixtureFetch({
      "10m-0-203-0-11735-20261207.json": () => fixture("10m-0-203-0-11735-20261207.json"),
      "10m-0-203-0-20201004002-20261207.json": () =>
        fixture("10m-0-203-0-20201004002-20261207.json"),
      "1h-0-203-0-11735-20261207.json": () => fixture("1h-0-203-0-11735-20261207.json"),
    });

    const response = await handleApiRequest(conditionsRequest("praded-vysilac"), {
      fetch: fetchFn,
    });
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toEqual({
      temperatureC: -1.5,
      windSpeedMs: 1.4,
      weatherCondition: "Mlha",
      fetchedAtMs: NOW_MS,
    });
    expect(body).not.toHaveProperty("snowDepthCm");
  });

  it("rejects an unknown Spot id without calling ČHMÚ", async () => {
    let calls = 0;
    const fetchFn: FetchFn = () => {
      calls += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    };

    const response = await handleApiRequest(conditionsRequest("not-in-catalog"), {
      fetch: fetchFn,
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "unknown-spot" });
    expect(calls).toBe(0);
  });

  it("rejects a missing Spot id and unsupported routes with clean 4xx responses", async () => {
    const fetchFn: FetchFn = () => Promise.resolve(new Response("{}", { status: 200 }));

    const missingSpot = await handleApiRequest(
      new Request("https://mountain-panorama.example/api/conditions"),
      { fetch: fetchFn },
    );
    expect(missingSpot.status).toBe(400);
    expect(await missingSpot.json()).toEqual({ error: "missing-spot" });

    const unsupportedRoute = await handleApiRequest(
      new Request("https://mountain-panorama.example/api/unknown?spot=lysa-hora-rokytnice"),
      { fetch: fetchFn },
    );
    expect(unsupportedRoute.status).toBe(404);
    expect(await unsupportedRoute.json()).toEqual({ error: "not-found" });
  });

  it("rejects unsupported methods with 405 and an Allow header", async () => {
    const fetchFn: FetchFn = () => Promise.resolve(new Response("{}", { status: 200 }));

    const response = await handleApiRequest(
      new Request("https://mountain-panorama.example/api/conditions?spot=lysa-hora-rokytnice", {
        method: "POST",
      }),
      { fetch: fetchFn },
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(await response.json()).toEqual({ error: "method-not-allowed" });
  });

  it("degrades to a clean 502 when every ČHMÚ request fails", async () => {
    const failingFetchers: readonly FetchFn[] = [
      () => Promise.resolve(new Response("upstream down", { status: 503 })),
      () => Promise.reject(new Error("network down")),
      () => Promise.resolve(new Response("not json", { status: 200 })),
    ];

    for (const fetchFn of failingFetchers) {
      const response = await handleApiRequest(conditionsRequest("praded-vysilac"), {
        fetch: fetchFn,
      });

      expect(response.status).toBe(502);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "upstream-unavailable" });
    }
  });

  it("returns partial Conditions when some ČHMÚ files are unavailable", async () => {
    const fetchFn = fixtureFetch({
      "10m-0-203-0-11735-20261207.json": () => fixture("10m-0-203-0-11735-20261207.json"),
    });

    const response = await handleApiRequest(conditionsRequest("praded-vysilac"), {
      fetch: fetchFn,
    });
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=60, s-maxage=600, stale-while-revalidate=120",
    );
    expect(body).toEqual({
      temperatureC: -1.5,
      windSpeedMs: 1.4,
      fetchedAtMs: NOW_MS,
    });
    expect(body).not.toHaveProperty("snowDepthCm");
    expect(body).not.toHaveProperty("weatherCondition");
  });

  it("returns an empty Conditions snapshot when upstream payloads omit all metrics", async () => {
    const fetchFn: FetchFn = () =>
      Promise.resolve(
        new Response(JSON.stringify({ data: { data: { header: "STATION,ELEMENT,DT,VAL,FLAG,QUALITY", values: [] } } }), {
          status: 200,
        }),
      );

    const response = await handleApiRequest(conditionsRequest("lysa-hora-rokytnice"), {
      fetch: fetchFn,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ fetchedAtMs: NOW_MS });
  });

  it("falls back to the weather station's SCEa when the snow station is unavailable", async () => {
    const fetchFn = fixtureFetch({
      "10m-0-203-0-11640-20261207.json": () => fixture("10m-0-203-0-11640-20261207.json"),
    });

    const response = await handleApiRequest(conditionsRequest("lysa-hora-rokytnice"), {
      fetch: fetchFn,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      temperatureC: 0,
      snowDepthCm: 38,
      windSpeedMs: 0.6,
      fetchedAtMs: NOW_MS,
    });
  });
});
