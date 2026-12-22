import { CATALOG } from "../catalog.js";
import type { FetchFn, Logger, RecordedVideoFeed, Spot } from "../contracts.js";
import {
  holidayinfoCameraUrl,
  holidayinfoVideoUrl,
  parseHolidayinfoCameraMetadata,
  type HolidayinfoCameraMetadata,
} from "./holidayinfo.js";

/** Resolved recorded-feed metadata is reused briefly so viewers do not hammer Holidayinfo. */
export const FEED_CACHE_TTL_MS = 5 * 60_000;
/** Recorded clips older than two hours are treated as unavailable. */
export const FEED_MAX_AGE_MS = 2 * 60 * 60_000;

const UPSTREAM_TIMEOUT_MS = 8_000;
const FEED_PATH = "/api/feed";
const FEED_PATH_PREFIX = `${FEED_PATH}/`;
const CACHE_CONTROL =
  "public, max-age=300, stale-while-revalidate=60, stale-if-error=600";
const NO_STORE = "no-store";

export interface FeedApiDeps {
  fetch: FetchFn;
  log?: Logger;
}

export type FeedHandler = (
  request: Request,
  deps: FeedApiDeps,
) => Promise<Response>;

interface CachedMetadata {
  metadata: HolidayinfoCameraMetadata;
  fetchedAtMs: number;
}

type MetadataResult =
  | { status: "ok"; metadata: HolidayinfoCameraMetadata }
  | { status: "unavailable" }
  | { status: "malformed" };

interface RequestContext {
  method: string;
  path: string;
  startedAtMs: number;
}

interface ResponseLogFields {
  status: number;
  cacheControl: string;
  error?: string;
  playable?: boolean;
  capturedAtMs?: number;
  reason?: string;
}

/**
 * Creates a recorded-feed resolver handler with its own short-TTL metadata
 * cache and concurrent-request deduplication. Production keeps one handler per
 * Worker isolate; tests create isolated instances through the HTTP seam.
 */
export function createFeedHandler(): FeedHandler {
  const cache = new Map<string, CachedMetadata>();
  const pending = new Map<string, Promise<MetadataResult>>();

  return async (request, deps) => {
    const startedAtMs = Date.now();
    const url = new URL(request.url);
    const context: RequestContext = {
      method: request.method,
      path: `${url.pathname}${url.search}`,
      startedAtMs,
    };

    if (!isFeedPath(url.pathname)) {
      return respondError(deps, context, 404, "not_found", "Unknown API route");
    }
    if (request.method !== "GET") {
      return respondError(
        deps,
        context,
        405,
        "method_not_allowed",
        "Only GET is supported",
        { Allow: "GET" },
      );
    }

    const spotId = parseSpotId(url.pathname);
    const spot = spotId === null ? undefined : findSpot(spotId);
    if (spot === undefined) {
      const message =
        spotId === null ? "Unknown API route" : `Unknown Spot: ${spotId}`;
      const error = spotId === null ? "not_found" : "unknown_spot";
      return respondError(deps, context, 404, error, message);
    }
    if (spot.feed.feedType !== "recorded") {
      return respondError(
        deps,
        context,
        400,
        "not_recorded",
        `Spot ${spot.id} is not a recorded feed`,
        {},
        spot.id,
      );
    }

    const result = await resolveMetadata(spot.feed, spot.id, deps, cache, pending);
    if (result.status !== "ok") {
      return result.status === "malformed"
        ? respondError(
            deps,
            context,
            502,
            "upstream_malformed",
            "Holidayinfo camera metadata is malformed",
            {},
            spot.id,
          )
        : respondError(
            deps,
            context,
            503,
            "upstream_unavailable",
            "Holidayinfo camera metadata is unavailable",
            {},
            spot.id,
          );
    }

    const { metadata } = result;
    const nowMs = Date.now();
    if (nowMs - metadata.capturedAtMs > FEED_MAX_AGE_MS) {
      const body = {
        playable: false,
        feedType: "recorded" as const,
        reason: "stale",
        capturedAtMs: metadata.capturedAtMs,
      };
      logResponse(deps.log, "info", context, spot.id, {
        status: 200,
        cacheControl: NO_STORE,
        playable: false,
        capturedAtMs: metadata.capturedAtMs,
        reason: "stale",
      });
      return jsonResponse(body, 200, NO_STORE);
    }

    const body = {
      playable: true,
      feedType: "recorded" as const,
      url: holidayinfoVideoUrl(spot.feed.cameraId, metadata.dtStamp),
      capturedAtMs: metadata.capturedAtMs,
    };
    logResponse(deps.log, "info", context, spot.id, {
      status: 200,
      cacheControl: CACHE_CONTROL,
      playable: true,
      capturedAtMs: metadata.capturedAtMs,
    });
    return jsonResponse(body, 200, CACHE_CONTROL);
  };
}

const handlersByFetch = new WeakMap<FetchFn, FeedHandler>();

/** Stateless Worker entry point for GET /api/feed/:spotId with a per-isolate cache. */
export function handleFeedRequest(
  request: Request,
  deps: FeedApiDeps,
): Promise<Response> {
  let handler = handlersByFetch.get(deps.fetch);
  if (handler === undefined) {
    handler = createFeedHandler();
    handlersByFetch.set(deps.fetch, handler);
  }
  return handler(request, deps);
}

function isFeedPath(pathname: string): boolean {
  return pathname === FEED_PATH || pathname.startsWith(FEED_PATH_PREFIX);
}

function parseSpotId(pathname: string): string | null {
  if (!pathname.startsWith(FEED_PATH_PREFIX)) {
    return null;
  }
  const raw = pathname.slice(FEED_PATH_PREFIX.length);
  if (raw === "" || raw.includes("/")) {
    return null;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function findSpot(spotId: string): Spot | undefined {
  return CATALOG.find((spot) => spot.id === spotId);
}

async function resolveMetadata(
  feed: RecordedVideoFeed,
  spotId: string,
  deps: FeedApiDeps,
  cache: Map<string, CachedMetadata>,
  pending: Map<string, Promise<MetadataResult>>,
): Promise<MetadataResult> {
  const key = `${feed.cameraAlias}:${feed.cameraId}`;
  const cached = cache.get(key);
  if (cached !== undefined && Date.now() - cached.fetchedAtMs < FEED_CACHE_TTL_MS) {
    return { status: "ok", metadata: cached.metadata };
  }
  const existing = pending.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const request = fetchMetadata(feed, spotId, deps.fetch, deps.log).then(
    (result) => {
      if (
        result.status === "ok" &&
        Date.now() - result.metadata.capturedAtMs <= FEED_MAX_AGE_MS
      ) {
        cache.set(key, { metadata: result.metadata, fetchedAtMs: Date.now() });
      }
      return result;
    },
  );
  pending.set(key, request);
  try {
    return await request;
  } finally {
    pending.delete(key);
  }
}

async function fetchMetadata(
  feed: RecordedVideoFeed,
  spotId: string,
  fetchFn: FetchFn,
  log?: Logger,
): Promise<MetadataResult> {
  const url = holidayinfoCameraUrl(feed.cameraAlias);
  const startedAtMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetchFn(url, { signal: controller.signal });
    const durationMs = Date.now() - startedAtMs;
    if (!response.ok) {
      log?.warn("holidayinfo.fetch", {
        spot: spotId,
        cameraId: feed.cameraId,
        url,
        status: response.status,
        durationMs,
      });
      void response.body?.cancel().catch((error: unknown) => error);
      return { status: "unavailable" };
    }
    const html = await response.text();
    const metadata = parseHolidayinfoCameraMetadata(html, feed.cameraId);
    if (metadata === null) {
      log?.warn("holidayinfo.fetch", {
        spot: spotId,
        cameraId: feed.cameraId,
        url,
        error: "malformed_payload",
        durationMs: Date.now() - startedAtMs,
      });
      return { status: "malformed" };
    }
    return { status: "ok", metadata };
  } catch {
    log?.warn("holidayinfo.fetch", {
      spot: spotId,
      cameraId: feed.cameraId,
      url,
      error: controller.signal.aborted ? "timeout" : "network_or_parse",
      durationMs: Date.now() - startedAtMs,
    });
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

function respondError(
  deps: FeedApiDeps,
  context: RequestContext,
  status: number,
  error: string,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
  spotId?: string,
): Response {
  logResponse(deps.log, "warn", context, spotId, {
    status,
    cacheControl: NO_STORE,
    error,
    playable: false,
  });
  return jsonResponse(
    { error, message, playable: false },
    status,
    NO_STORE,
    extraHeaders,
  );
}

function logResponse(
  log: Logger | undefined,
  level: "info" | "warn",
  context: RequestContext,
  spotId: string | undefined,
  fields: ResponseLogFields,
): void {
  if (log === undefined) {
    return;
  }
  const details: Record<string, unknown> = {
    method: context.method,
    path: context.path,
    status: fields.status,
    durationMs: Date.now() - context.startedAtMs,
    source: "feed-recorded",
    cacheControl: fields.cacheControl,
    playable: fields.playable ?? false,
  };
  if (spotId !== undefined) {
    details.spot = spotId;
  }
  if (fields.error !== undefined) {
    details.error = fields.error;
  }
  if (fields.capturedAtMs !== undefined) {
    details.capturedAtMs = fields.capturedAtMs;
  }
  if (fields.reason !== undefined) {
    details.reason = fields.reason;
  }
  if (level === "warn") {
    log.warn("api.response", details);
  } else {
    log.info("api.response", details);
  }
}

function jsonResponse(
  body: unknown,
  status: number,
  cacheControl: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}
