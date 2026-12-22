import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { FetchFn, Logger } from "../src/contracts.js";
import { createFeedHandler } from "../src/api/feed.js";
import worker from "../src/worker.js";
import {
  parseHolidayinfoCameraMetadata,
  parsePragueLocalTimestamp,
} from "../src/api/holidayinfo.js";

const HOLIDAYINFO_FIXTURE = readFileSync(
  new URL("./fixtures/holidayinfo/ldsnezka-20261222.html", import.meta.url),
  "utf8",
);
const MALFORMED_FIXTURE = readFileSync(
  new URL("./fixtures/holidayinfo/malformed.html", import.meta.url),
  "utf8",
);
const BASE_URL = "https://panorama.test";
const SNEZKA_SPOT_ID = "snezka-horni-stanice";
const SNEZKA_CAMERA_ID = "2187";
const SNEZKA_METADATA_URL = "https://holidayinfo.cz/cs/camera/ldsnezka";
const SNEZKA_CLIP_URL =
  "https://holidayinfo.cz/hol3_data.php?type=camvideo&ext=mp4&camid=2187&dt=20261222110819";
/** Fixture lastdt is 2026-12-22 11:08:19 Prague winter time (CET, UTC+1). */
const CAPTURED_AT_MS = Date.parse("2026-12-22T10:08:19Z");
const TWO_HOURS_MS = 2 * 60 * 60_000;
const FEED_CACHE_TTL_MS = 5 * 60_000;

interface RecordedLog {
  level: "info" | "warn";
  event: string;
  details: Readonly<Record<string, unknown>> | undefined;
}

function createMemoryLogger(): { log: Logger; entries: RecordedLog[] } {
  const entries: RecordedLog[] = [];
  const log: Logger = {
    info(event, details) {
      entries.push({ level: "info", event, details });
    },
    warn(event, details) {
      entries.push({ level: "warn", event, details });
    },
  };
  return { log, entries };
}

function createMetadataFetch(options: {
  html?: string;
  override?: (url: string) => Response | Promise<Response> | undefined;
} = {}) {
  const calls: string[] = [];
  const fetchFn: FetchFn = (input) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.href
          : input;
    calls.push(url);
    const overridden = options.override?.(url);
    if (overridden !== undefined) {
      return Promise.resolve(overridden);
    }
    if (url !== SNEZKA_METADATA_URL) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    return Promise.resolve(
      new Response(options.html ?? HOLIDAYINFO_FIXTURE, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );
  };
  return { fetch: fetchFn, calls };
}

function deferred<T>() {
  let resolve = (_value: T): void => {
    throw new Error("Deferred resolver was not initialized");
  };
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

async function getFeed(
  handler: ReturnType<typeof createFeedHandler>,
  spotId: string,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  const response = await handler(
    new Request(`${BASE_URL}/api/feed/${spotId}`),
    log === undefined ? { fetch: fetchFn } : { fetch: fetchFn, log },
  );
  const body = (await response.json()) as Record<string, unknown>;
  return { response, body };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(CAPTURED_AT_MS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("handleFeedRequest GET /api/feed/:spotId", () => {
  it("resolves the latest Holidayinfo capture timestamp into a direct MP4 URL without proxying video", async () => {
    const handler = createFeedHandler();
    const { fetch, calls } = createMetadataFetch();
    const { log, entries } = createMemoryLogger();

    const { response, body } = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      fetch,
      log,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=300, stale-while-revalidate=60, stale-if-error=600",
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(body).toEqual({
      playable: true,
      feedType: "recorded",
      url: SNEZKA_CLIP_URL,
      capturedAtMs: CAPTURED_AT_MS,
    });
    expect(calls).toEqual([SNEZKA_METADATA_URL]);
    const responseLog = entries.find((entry) => entry.event === "api.response");
    expect(responseLog).toMatchObject({
      level: "info",
      details: {
        method: "GET",
        path: `/api/feed/${SNEZKA_SPOT_ID}`,
        spot: SNEZKA_SPOT_ID,
        status: 200,
        playable: true,
        capturedAtMs: CAPTURED_AT_MS,
        source: "feed-recorded",
      },
    });
  });

  it("enforces the exact 2-hour freshness cutoff (<= 2 h playable, > 2 h stale)", async () => {
    const handler = createFeedHandler();

    vi.setSystemTime(CAPTURED_AT_MS + TWO_HOURS_MS);
    const boundary = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch().fetch,
    );
    expect(boundary.response.status).toBe(200);
    expect(boundary.body).toMatchObject({
      playable: true,
      url: SNEZKA_CLIP_URL,
      capturedAtMs: CAPTURED_AT_MS,
    });

    const staleHandler = createFeedHandler();
    vi.setSystemTime(CAPTURED_AT_MS + TWO_HOURS_MS + 1);
    const { log, entries } = createMemoryLogger();
    const stale = await getFeed(
      staleHandler,
      SNEZKA_SPOT_ID,
      createMetadataFetch().fetch,
      log,
    );
    expect(stale.response.status).toBe(200);
    expect(stale.response.headers.get("cache-control")).toBe("no-store");
    expect(stale.body).toEqual({
      playable: false,
      feedType: "recorded",
      reason: "stale",
      capturedAtMs: CAPTURED_AT_MS,
    });
    expect(stale.body).not.toHaveProperty("url");
    expect(
      entries.some(
        (entry) =>
          entry.event === "api.response" &&
          entry.details?.playable === false &&
          entry.details.reason === "stale",
      ),
    ).toBe(true);
  });

  it("caches resolved metadata for a short TTL and refetches after expiry", async () => {
    const handler = createFeedHandler();
    const { fetch, calls } = createMetadataFetch();

    await getFeed(handler, SNEZKA_SPOT_ID, fetch);
    await getFeed(handler, SNEZKA_SPOT_ID, fetch);
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(FEED_CACHE_TTL_MS - 1);
    await getFeed(handler, SNEZKA_SPOT_ID, fetch);
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(1);
    await getFeed(handler, SNEZKA_SPOT_ID, fetch);
    expect(calls).toHaveLength(2);
  });

  it("does not cache stale metadata so a recovered camera becomes playable immediately", async () => {
    const handler = createFeedHandler();
    vi.setSystemTime(CAPTURED_AT_MS + TWO_HOURS_MS + 1);
    const stale = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch().fetch,
    );
    expect(stale.body).toMatchObject({ playable: false, reason: "stale" });

    vi.setSystemTime(CAPTURED_AT_MS);
    const recovered = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch().fetch,
    );
    expect(recovered.body).toMatchObject({ playable: true, url: SNEZKA_CLIP_URL });
  });

  it("deduplicates concurrent metadata requests for the same recorded Spot", async () => {
    const handler = createFeedHandler();
    const gate = deferred<Response>();
    const calls: string[] = [];
    const fetchFn: FetchFn = (input) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      calls.push(url);
      return gate.promise;
    };

    const first = getFeed(handler, SNEZKA_SPOT_ID, fetchFn);
    const second = getFeed(handler, SNEZKA_SPOT_ID, fetchFn);
    expect(calls).toEqual([SNEZKA_METADATA_URL]);

    gate.resolve(
      new Response(HOLIDAYINFO_FIXTURE, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );
    const [a, b] = await Promise.all([first, second]);

    expect(a.body).toEqual(b.body);
    expect(a.body).toMatchObject({ playable: true, url: SNEZKA_CLIP_URL });
    expect(calls).toHaveLength(1);
  });

  it("rejects unknown Spot IDs and live-only Spot IDs without upstream calls", async () => {
    const handler = createFeedHandler();
    const { fetch, calls } = createMetadataFetch();
    const { log, entries } = createMemoryLogger();

    const unknown = await getFeed(handler, "not-a-spot", fetch, log);
    expect(unknown.response.status).toBe(404);
    expect(unknown.response.headers.get("cache-control")).toBe("no-store");
    expect(unknown.body).toMatchObject({ error: "unknown_spot" });

    const liveOnly = await getFeed(
      handler,
      "lysa-hora-rokytnice",
      fetch,
      log,
    );
    expect(liveOnly.response.status).toBe(400);
    expect(liveOnly.response.headers.get("cache-control")).toBe("no-store");
    expect(liveOnly.body).toMatchObject({ error: "not_recorded" });
    expect(calls).toHaveLength(0);
    expect(entries.filter((entry) => entry.level === "warn")).toHaveLength(2);
  });

  it("maps malformed upstream payloads and missing timestamps to a clean non-playable error", async () => {
    const handler = createFeedHandler();
    const { log, entries } = createMemoryLogger();

    const truncated = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch({ html: MALFORMED_FIXTURE }).fetch,
      log,
    );
    expect(truncated.response.status).toBe(502);
    expect(truncated.response.headers.get("cache-control")).toBe("no-store");
    expect(truncated.body).toMatchObject({
      error: "upstream_malformed",
      playable: false,
    });

    const badStamp = HOLIDAYINFO_FIXTURE.replace(
      /"lastdt":"\d{14}"/g,
      "\"lastdt\":\"not-a-timestamp\"",
    );
    const invalid = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch({ html: badStamp }).fetch,
    );
    expect(invalid.response.status).toBe(502);
    expect(invalid.body).toMatchObject({ error: "upstream_malformed" });

    const inactive = HOLIDAYINFO_FIXTURE.replace(
      /("camid":"2187"[^}]*?"camactive"):1/,
      "$1:0",
    );
    const inactiveResponse = await getFeed(
      handler,
      SNEZKA_SPOT_ID,
      createMetadataFetch({ html: inactive }).fetch,
    );
    expect(inactiveResponse.response.status).toBe(502);
    expect(entries.some((entry) => entry.level === "warn")).toBe(true);
  });

  it("maps upstream HTTP and network failures to 503 and cancels non-ok bodies", async () => {
    const handler = createFeedHandler();
    const upstreamResponses: Response[] = [];
    const { fetch } = createMetadataFetch({
      override: () => {
        const response = new Response("upstream down", { status: 503 });
        upstreamResponses.push(response);
        return response;
      },
    });
    const { log, entries } = createMemoryLogger();

    const failed = await getFeed(handler, SNEZKA_SPOT_ID, fetch, log);
    expect(failed.response.status).toBe(503);
    expect(failed.response.headers.get("cache-control")).toBe("no-store");
    expect(failed.body).toMatchObject({
      error: "upstream_unavailable",
      playable: false,
    });
    expect(upstreamResponses).toHaveLength(1);
    expect(upstreamResponses[0]?.bodyUsed).toBe(true);

    const network = await getFeed(handler, SNEZKA_SPOT_ID, () =>
      Promise.reject(new Error("network unavailable")),
    );
    expect(network.response.status).toBe(503);
    expect(network.body).toMatchObject({ error: "upstream_unavailable" });
    expect(
      entries.some((entry) => entry.event === "holidayinfo.fetch"),
    ).toBe(true);
  });

  it("aborts a hung Holidayinfo metadata request after the timeout", async () => {
    const handler = createFeedHandler();
    let aborted = false;
    const hangingFetch: FetchFn = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });

    const pending = getFeed(handler, SNEZKA_SPOT_ID, hangingFetch);
    await vi.advanceTimersByTimeAsync(8_000);
    const { response, body } = await pending;

    expect(aborted).toBe(true);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({ error: "upstream_unavailable" });
  });

  it("routes GET /api/feed/:spotId through the Cloudflare Worker entry point", async () => {
    const { fetch, calls } = createMetadataFetch();
    vi.stubGlobal("fetch", fetch);
    const infoSpy = vi
      .spyOn(console, "info")
      .mockImplementation(() => undefined);
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const response = await worker.fetch(
      new Request(`${BASE_URL}/api/feed/${SNEZKA_SPOT_ID}`),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      playable: true,
      url: SNEZKA_CLIP_URL,
    });
    expect(calls).toEqual([SNEZKA_METADATA_URL]);
    expect(infoSpy).toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("returns 405 for non-GET methods and 404 for unsupported feed paths", async () => {
    const handler = createFeedHandler();
    const { fetch, calls } = createMetadataFetch();

    const post = await handler(
      new Request(`${BASE_URL}/api/feed/${SNEZKA_SPOT_ID}`, {
        method: "POST",
      }),
      { fetch },
    );
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET");
    expect(post.headers.get("cache-control")).toBe("no-store");

    for (const path of ["/api/feed", "/api/feed/", "/api/feed/a/b"]) {
      const response = await handler(new Request(`${BASE_URL}${path}`), {
        fetch,
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("Holidayinfo metadata parsing", () => {
  it("parses the real Sněžka camera page and converts Prague local time to UTC", () => {
    expect(
      parseHolidayinfoCameraMetadata(HOLIDAYINFO_FIXTURE, SNEZKA_CAMERA_ID),
    ).toEqual({
      dtStamp: "20261222110819",
      capturedAtMs: CAPTURED_AT_MS,
    });
  });

  it("also accepts direct JSON metadata payloads carrying lastdt", () => {
    expect(
      parseHolidayinfoCameraMetadata(
        JSON.stringify({ camid: SNEZKA_CAMERA_ID, lastdt: "20261222110819" }),
        SNEZKA_CAMERA_ID,
      ),
    ).toEqual({ dtStamp: "20261222110819", capturedAtMs: CAPTURED_AT_MS });
  });

  it("handles Prague CET/CEST offsets and rejects nonexistent DST wall times", () => {
    expect(parsePragueLocalTimestamp("20260101120000")).toBe(
      Date.parse("2026-01-01T11:00:00Z"),
    );
    expect(parsePragueLocalTimestamp("20260701120000")).toBe(
      Date.parse("2026-07-01T10:00:00Z"),
    );
    expect(parsePragueLocalTimestamp("20261025102000")).toBe(
      Date.parse("2026-10-25T09:20:00Z"),
    );
    expect(parsePragueLocalTimestamp("20260329023000")).toBeNull();
    expect(parsePragueLocalTimestamp("20260230120000")).toBeNull();
    expect(parsePragueLocalTimestamp("2026122211081")).toBeNull();
  });

  it("round-trips arbitrary valid Prague wall-clock timestamps across DST", () => {
    const pragueFormatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Prague",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const formatPragueStamp = (ms: number): string => {
      const parts = pragueFormatter.formatToParts(new Date(ms));
      const values: Record<string, string> = {};
      for (const part of parts) {
        values[part.type] = part.value;
      }
      return `${values.year ?? ""}${values.month ?? ""}${values.day ?? ""}${values.hour ?? ""}${values.minute ?? ""}${values.second ?? ""}`;
    };

    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2020-01-01T00:00:00Z"),
          max: new Date("2035-12-31T23:59:59Z"),
          noInvalidDate: true,
        }),
        (date) => {
          const secondsMs = Math.floor(date.getTime() / 1000) * 1000;
          const stamp = formatPragueStamp(secondsMs);
          expect(stamp).toMatch(/^\d{14}$/);
          expect(parsePragueLocalTimestamp(stamp)).toBe(secondsMs);
        },
      ),
      { seed: 42, numRuns: 100 },
    );
  });

  it("never throws for arbitrary metadata payloads and returns only validated timestamps", () => {
    const stampArb = fc.oneof(
      fc.constantFrom(
        "20261222110819",
        "20260101120000",
        "20260701120000",
        "20260329023000",
        "",
        "2026122211081",
        "20261301120000",
        "20261222250000",
      ),
      fc.string(),
      fc.integer().map(String),
    );
    const activeArb = fc.oneof(
      fc.constant(1),
      fc.constant(0),
      fc.constant("1"),
      fc.string(),
    );
    const structuredHtmlArb = fc
      .record({
        cameraId: fc.constantFrom(SNEZKA_CAMERA_ID, "9999", ""),
        lastdt: stampArb,
        camactive: activeArb,
      })
      .map(({ cameraId, lastdt, camactive }) => {
        const payload = {
          loccams: {
            bycamid: {
              [cameraId]: {
                camid: cameraId,
                camactive,
                _has_video: 1,
                lastdt,
              },
            },
          },
        };
        return `<html><body><script>$pws.hol3_cams.setupCamDiv(${JSON.stringify(payload)});</script></body></html>`;
      });

    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          structuredHtmlArb,
          fc.jsonValue().map((value) => JSON.stringify(value)),
        ),
        (payload) => {
          const parsed = parseHolidayinfoCameraMetadata(
            payload,
            SNEZKA_CAMERA_ID,
          );
          if (parsed !== null) {
            expect(parsed.dtStamp).toMatch(/^\d{14}$/);
            expect(Number.isFinite(parsed.capturedAtMs)).toBe(true);
          }
        },
      ),
      { seed: 42, numRuns: 100 },
    );
  });
});
