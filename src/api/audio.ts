import { SOUNDTRACK_TRACKS } from "../audio/tracks.js";
import type {
  AudioBucket,
  AudioByteRange,
  AudioObject,
  AudioObjectMeta,
  Logger,
} from "../contracts.js";

export interface AudioApiDeps {
  bucket?: AudioBucket;
  log?: Logger;
}

export interface R2ObjectMetadata {
  size: number;
  etag?: string;
  httpEtag?: string;
}

export interface R2ObjectBody extends R2ObjectMetadata {
  body: ReadableStream<Uint8Array>;
}

/** Minimal structural subset of the Cloudflare R2Bucket runtime binding. */
export interface R2BucketBinding {
  head(key: string): Promise<R2ObjectMetadata | null>;
  get(
    key: string,
    options?: { range?: AudioByteRange },
  ): Promise<R2ObjectBody | null>;
}

const AUDIO_PATH_PREFIX = "/api/audio/";
const ALLOWED_TRACK_IDS: ReadonlySet<string> = new Set(
  SOUNDTRACK_TRACKS.map((track) => track.id),
);
const CACHE_CONTROL = "public, max-age=86400";
const NO_STORE = "no-store";
const ALLOWED_METHODS = "GET, HEAD";
const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

type RangeParse =
  | { range: AudioByteRange; invalid?: undefined }
  | { range?: undefined; invalid: true };

interface RequestContext {
  method: string;
  path: string;
  trackId?: string;
  startedAtMs: number;
}

/** Adapt the Cloudflare R2 binding into the minimal offline-testable audio seam. */
export function bindAudioBucket(binding: R2BucketBinding): AudioBucket {
  return {
    async head(key) {
      const object = await binding.head(key);
      return object === null
        ? null
        : { size: object.size, etag: object.httpEtag ?? object.etag };
    },
    async get(key, range) {
      const object = await binding.get(
        key,
        range === undefined ? undefined : { range },
      );
      return object === null
        ? null
        : {
            size: object.size,
            etag: object.httpEtag ?? object.etag,
            body: object.body,
          };
    },
  };
}

/**
 * Same-origin streaming handler for allowlisted Soundtrack Tracks at
 * `/api/audio/<id>.mp3`. Validates methods, paths, and byte ranges before
 * querying the injected R2 seam and emits one structured `audio.response` log.
 */
export async function handleAudioRequest(
  request: Request,
  deps: AudioApiDeps,
): Promise<Response> {
  const startedAtMs = Date.now();
  const url = new URL(request.url);
  const path = `${url.pathname}${url.search}`;
  const method = request.method;
  const isHead = method === "HEAD";

  if (method !== "GET" && method !== "HEAD") {
    const response = errorResponse(
      405,
      "method_not_allowed",
      "Only GET and HEAD are supported",
      false,
      { Allow: ALLOWED_METHODS },
    );
    return warnResponse(deps, response, {
      method,
      path,
      startedAtMs,
      status: 405,
      error: "method_not_allowed",
    });
  }

  const trackId = resolveTrackId(url.pathname);
  if (trackId === null) {
    const response = errorResponse(
      404,
      "not_found",
      "Unknown Track",
      isHead,
    );
    return warnResponse(deps, response, {
      method,
      path,
      startedAtMs,
      status: 404,
      error: "not_found",
    });
  }

  if (deps.bucket === undefined) {
    const response = errorResponse(
      503,
      "bucket_unavailable",
      "Audio storage is unavailable",
      isHead,
    );
    return warnResponse(deps, response, {
      method,
      path,
      trackId,
      startedAtMs,
      status: 503,
      error: "bucket_unavailable",
    });
  }

  const context: RequestContext = { method, path, trackId, startedAtMs };
  const key = `${trackId}.mp3`;
  const rangeHeader = request.headers.get("range");
  if (method === "GET" && rangeHeader === null) {
    return serveFullObject(deps, deps.bucket, key, context);
  }
  return serveMetadataRequest(
    deps,
    deps.bucket,
    key,
    context,
    rangeHeader,
  );
}

function resolveTrackId(pathname: string): string | null {
  if (!pathname.startsWith(AUDIO_PATH_PREFIX)) {
    return null;
  }
  const filename = pathname.slice(AUDIO_PATH_PREFIX.length);
  if (!filename.endsWith(".mp3")) {
    return null;
  }
  const id = filename.slice(0, -4);
  return ALLOWED_TRACK_IDS.has(id) ? id : null;
}

async function serveFullObject(
  deps: AudioApiDeps,
  bucket: AudioBucket,
  key: string,
  context: RequestContext,
): Promise<Response> {
  let object: AudioObject | null;
  try {
    object = await bucket.get(key);
  } catch {
    return upstreamError(deps, context);
  }
  if (object === null) {
    return missingObject(deps, context);
  }

  const response = audioResponse({
    status: 200,
    body: object.body,
    contentLength: object.size,
    etag: etagOf(object),
  });
  logSuccess(deps, context, 200, object.size);
  return response;
}

async function serveMetadataRequest(
  deps: AudioApiDeps,
  bucket: AudioBucket,
  key: string,
  context: RequestContext,
  rangeHeader: string | null,
): Promise<Response> {
  let metadata: AudioObjectMeta | null;
  try {
    metadata = await bucket.head(key);
  } catch {
    return upstreamError(deps, context);
  }
  if (metadata === null) {
    return missingObject(deps, context);
  }

  let range: AudioByteRange | undefined;
  if (rangeHeader !== null) {
    const parsed = parseRangeHeader(rangeHeader, metadata.size);
    if (parsed.invalid === true) {
      const response = errorResponse(
        416,
        "range_not_satisfiable",
        "Requested byte range is not satisfiable",
        context.method === "HEAD",
        {
          "accept-ranges": "bytes",
          "content-range": `bytes */${String(metadata.size)}`,
        },
      );
      return warnResponse(deps, response, {
        ...context,
        status: 416,
        error: "range_not_satisfiable",
      });
    }
    range = parsed.range;
  }

  if (context.method === "HEAD") {
    const status = range === undefined ? 200 : 206;
    const contentLength = range === undefined ? metadata.size : range.length;
    const response = audioResponse({
      status,
      body: null,
      contentLength,
      etag: etagOf(metadata),
      contentRange:
        range === undefined
          ? undefined
          : formatContentRange(range, metadata.size),
    });
    logSuccess(deps, context, status, contentLength);
    return response;
  }

  if (range === undefined) {
    return serveFullObject(deps, bucket, key, context);
  }

  let object: AudioObject | null;
  try {
    object = await bucket.get(key, range);
  } catch {
    return upstreamError(deps, context);
  }
  if (object === null) {
    return missingObject(deps, context);
  }

  const response = audioResponse({
    status: 206,
    body: object.body,
    contentLength: range.length,
    etag: etagOf(object) ?? etagOf(metadata),
    contentRange: formatContentRange(range, metadata.size),
  });
  logSuccess(deps, context, 206, range.length);
  return response;
}

function parseRangeHeader(value: string, size: number): RangeParse {
  const match = RANGE_PATTERN.exec(value.trim());
  if (match === null) {
    return { invalid: true };
  }
  const startText = match[1] ?? "";
  const endText = match[2] ?? "";
  if (startText === "") {
    return parseSuffixRange(endText, size);
  }
  return parseStartRange(startText, endText, size);
}

function parseSuffixRange(endText: string, size: number): RangeParse {
  const suffix = Number(endText);
  if (endText === "" || !Number.isSafeInteger(suffix) || suffix <= 0) {
    return { invalid: true };
  }
  if (size <= 0) {
    return { invalid: true };
  }
  const length = Math.min(suffix, size);
  return { range: { offset: size - length, length } };
}

function parseStartRange(
  startText: string,
  endText: string,
  size: number,
): RangeParse {
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start >= size) {
    return { invalid: true };
  }
  if (endText === "") {
    return { range: { offset: start, length: size - start } };
  }
  const end = Number(endText);
  if (!Number.isSafeInteger(end) || end < start) {
    return { invalid: true };
  }
  const clampedEnd = Math.min(end, size - 1);
  return { range: { offset: start, length: clampedEnd - start + 1 } };
}

function formatContentRange(range: AudioByteRange, size: number): string {
  return `bytes ${String(range.offset)}-${String(range.offset + range.length - 1)}/${String(size)}`;
}

function etagOf(metadata: AudioObjectMeta): string | undefined {
  return metadata.httpEtag ?? metadata.etag;
}

function audioResponse(options: {
  status: number;
  body: ReadableStream<Uint8Array> | null;
  contentLength: number;
  etag?: string;
  contentRange?: string;
}): Response {
  const headers: Record<string, string> = {
    "content-type": "audio/mpeg",
    "content-disposition": "inline",
    "accept-ranges": "bytes",
    "content-length": String(options.contentLength),
    "cache-control": CACHE_CONTROL,
    "x-content-type-options": "nosniff",
  };
  if (options.etag !== undefined) {
    headers.etag = options.etag;
  }
  if (options.contentRange !== undefined) {
    headers["content-range"] = options.contentRange;
  }
  return new Response(options.body, { status: options.status, headers });
}

function errorResponse(
  status: number,
  error: string,
  message: string,
  head: boolean,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(head ? null : JSON.stringify({ error, message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": NO_STORE,
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function missingObject(
  deps: AudioApiDeps,
  context: RequestContext,
): Response {
  const response = errorResponse(
    404,
    "missing_object",
    "Track audio is missing from storage",
    context.method === "HEAD",
  );
  return warnResponse(deps, response, {
    ...context,
    status: 404,
    error: "missing_object",
  });
}

function upstreamError(
  deps: AudioApiDeps,
  context: RequestContext,
): Response {
  const response = errorResponse(
    503,
    "upstream_error",
    "Audio storage request failed",
    context.method === "HEAD",
  );
  return warnResponse(deps, response, {
    ...context,
    status: 503,
    error: "upstream_error",
  });
}

function logSuccess(
  deps: AudioApiDeps,
  context: RequestContext,
  status: number,
  bytes: number,
): void {
  const details: Record<string, unknown> = {
    method: context.method,
    path: context.path,
    status,
    durationMs: Date.now() - context.startedAtMs,
    bytes,
  };
  if (context.trackId !== undefined) {
    details.trackId = context.trackId;
  }
  deps.log?.info("audio.response", details);
}

function warnResponse(
  deps: AudioApiDeps,
  response: Response,
  fields: RequestContext & { status: number; error: string },
): Response {
  const details: Record<string, unknown> = {
    method: fields.method,
    path: fields.path,
    status: fields.status,
    error: fields.error,
    durationMs: Date.now() - fields.startedAtMs,
  };
  if (fields.trackId !== undefined) {
    details.trackId = fields.trackId;
  }
  deps.log?.warn("audio.response", details);
  return response;
}
