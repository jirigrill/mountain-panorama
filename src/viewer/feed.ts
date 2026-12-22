import type { FetchFn, Logger, Spot } from "../contracts.js";

const FEED_PATH = "/api/feed";

export interface ResolvedRecordedFeed {
  url: string;
  capturedAtMs: number;
}

/** Same-origin Worker resolver URL for one recorded Catalog Spot. */
export function feedRequestUrl(spot: Spot): string {
  return `${FEED_PATH}/${encodeURIComponent(spot.id)}`;
}

/**
 * Resolves a fresh direct MP4 URL for a recorded Spot. Any network, timeout,
 * HTTP, stale, or malformed response maps to null so the viewer can skip the
 * Spot invisibly and apply its normal cooldown.
 */
export async function fetchRecordedFeed(
  spot: Spot,
  fetchFn: FetchFn,
  signal: AbortSignal,
  log?: Logger,
): Promise<ResolvedRecordedFeed | null> {
  const url = feedRequestUrl(spot);
  const startedAtMs = Date.now();
  log?.info("feed.request", { spot: spot.id, url });

  try {
    const response = await fetchFn(url, { signal });
    const durationMs = Date.now() - startedAtMs;
    if (!response.ok) {
      log?.warn("feed.response", {
        spot: spot.id,
        url,
        status: response.status,
        durationMs,
        playable: false,
      });
      void response.body?.cancel().catch((error: unknown) => error);
      return null;
    }
    const payload: unknown = await response.json();
    const resolved = mapResolvedFeed(payload);
    log?.info("feed.response", {
      spot: spot.id,
      url,
      status: response.status,
      durationMs,
      playable: resolved !== null,
      ...(resolved === null
        ? {}
        : { capturedAtMs: resolved.capturedAtMs }),
    });
    return resolved;
  } catch {
    log?.warn("feed.error", {
      spot: spot.id,
      url,
      aborted: signal.aborted,
      durationMs: Date.now() - startedAtMs,
    });
    return null;
  }
}

function mapResolvedFeed(payload: unknown): ResolvedRecordedFeed | null {
  if (!isRecord(payload) || payload["playable"] !== true) {
    return null;
  }
  if (
    payload["feedType"] !== undefined &&
    payload["feedType"] !== "recorded"
  ) {
    return null;
  }
  const url = nonEmptyString(payload["url"]);
  if (url === null) {
    return null;
  }
  const capturedAtMs =
    payload["capturedAtMs"] === undefined
      ? 0
      : finiteNumber(payload["capturedAtMs"]);
  if (capturedAtMs === null) {
    return null;
  }
  return { url, capturedAtMs };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
