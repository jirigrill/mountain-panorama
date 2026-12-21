import { expect, test } from "@playwright/test";
import { SOUNDTRACK_TRACKS } from "../../src/audio/tracks";
import { CATALOG } from "../../src/catalog";

const AUDIO_CACHE_CONTROL = "public, max-age=86400";
const CONDITIONS_CACHE_CONTROL =
  "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800";
const MAX_CONDITION_SPOT_PROBES = 3;

interface ConditionsPayload {
  fetchedAtMs?: unknown;
  temperatureC?: unknown;
  snowDepthCm?: unknown;
  windSpeedMs?: unknown;
  wind?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasFreshMetric(payload: ConditionsPayload): boolean {
  return (
    typeof payload.temperatureC === "number" ||
    typeof payload.snowDepthCm === "number" ||
    typeof payload.windSpeedMs === "number" ||
    typeof payload.wind === "string"
  );
}

function expectAudioHeaders(headers: Record<string, string>): void {
  expect(headers["content-type"]).toBe("audio/mpeg");
  expect(headers["content-disposition"]).toBe("inline");
  expect(headers["accept-ranges"]).toBe("bytes");
  expect(headers["cache-control"]).toBe(AUDIO_CACHE_CONTROL);
}

test.describe("Live Audio / R2 API", () => {
  for (const track of SOUNDTRACK_TRACKS) {
    test(`streams Track "${track.id}" with GET, HEAD, and byte Range`, async ({
      request,
    }) => {
      const getResponse = await request.get(track.url);
      expect(getResponse.status()).toBe(200);
      expectAudioHeaders(getResponse.headers());
      const body = await getResponse.body();
      expect(body.byteLength).toBeGreaterThan(0);

      const headResponse = await request.head(track.url);
      expect(headResponse.status()).toBe(200);
      expectAudioHeaders(headResponse.headers());
      expect((await headResponse.body()).byteLength).toBe(0);

      const rangeResponse = await request.get(track.url, {
        headers: { Range: "bytes=0-1023" },
      });
      expect(rangeResponse.status()).toBe(206);
      expectAudioHeaders(rangeResponse.headers());
      expect(rangeResponse.headers()["content-range"]).toMatch(
        /^bytes 0-1023\/\d+$/,
      );
      expect((await rangeResponse.body()).byteLength).toBe(1024);
    });
  }

  test("rejects unknown Tracks, invalid Spots, and unknown API routes with no-store", async ({
    request,
  }) => {
    const missingTrack = await request.get("/api/audio/does-not-exist.mp3");
    expect(missingTrack.status()).toBe(404);
    expect(missingTrack.headers()["cache-control"]).toBe("no-store");

    const invalidSpot = await request.get("/api/conditions?spot=unknown");
    expect(invalidSpot.status()).toBe(400);
    expect(invalidSpot.headers()["cache-control"]).toBe("no-store");

    const unknownRoute = await request.get("/api/unknown");
    expect(unknownRoute.status()).toBe(404);
    expect(unknownRoute.headers()["cache-control"]).toBe("no-store");
  });
});

test.describe("Live Conditions API and edge caching", () => {
  test("returns fresh Conditions for a Catalog Spot and serves repeat GET from edge cache when present", async ({
    request,
  }) => {
    const seenStations = new Set<string>();
    const candidates = CATALOG.filter((spot) => {
      const primary =
        spot.sources.temperature[0] ??
        spot.sources.wind[0] ??
        spot.sources.snowDepth[0];
      if (primary === undefined) {
        return false;
      }
      const key = `${primary.provider}:${primary.stationId}`;
      if (seenStations.has(key)) {
        return false;
      }
      seenStations.add(key);
      return true;
    }).slice(0, MAX_CONDITION_SPOT_PROBES);
    expect(candidates.length).toBeGreaterThan(0);

    const attempts: string[] = [];
    let matchedPath: string | undefined;

    for (const spot of candidates) {
      const path = `/api/conditions?spot=${encodeURIComponent(spot.id)}`;
      const response = await request.get(path);
      const status = response.status();
      const cacheControl = response.headers()["cache-control"] ?? "";

      if (status !== 200) {
        attempts.push(`${spot.id}: HTTP ${String(status)}`);
        continue;
      }

      const rawJson: unknown = await response.json();
      const payload: ConditionsPayload = isRecord(rawJson) ? rawJson : {};
      if (
        typeof payload.fetchedAtMs === "number" &&
        hasFreshMetric(payload) &&
        cacheControl === CONDITIONS_CACHE_CONTROL
      ) {
        expect(payload).not.toHaveProperty("weatherCondition");
        matchedPath = path;
        break;
      }

      attempts.push(
        `${spot.id}: HTTP 200 but missing fresh metrics or cache header (${cacheControl})`,
      );
    }

    expect(
      matchedPath,
      `None of the ${String(candidates.length)} probed Spots returned fresh Conditions: ${attempts.join("; ")}`,
    ).toBeDefined();

    if (matchedPath === undefined) {
      return;
    }

    const repeatResponse = await request.get(matchedPath);
    expect(repeatResponse.status()).toBe(200);
    expect(repeatResponse.headers()["cache-control"]).toBe(
      CONDITIONS_CACHE_CONTROL,
    );

    const cfCacheStatus = repeatResponse.headers()["cf-cache-status"];
    if (cfCacheStatus !== undefined) {
      expect(cfCacheStatus.toUpperCase()).toBe("HIT");
    }
  });
});
