import { describe, expect, it } from "vitest";
import type {
  AudioBucket,
  AudioByteRange,
  Logger,
} from "../src/contracts.js";
import {
  bindAudioBucket,
  handleAudioRequest,
  type R2BucketBinding,
} from "../src/api/audio.js";

const BASE_URL = "https://panorama.test";
const TRACK_ID = "upbeat-corporate-294608";
const TRACK_PATH = `/api/audio/${TRACK_ID}.mp3`;
const TRACK_KEY = `${TRACK_ID}.mp3`;
const AUDIO_BYTES = Uint8Array.from({ length: 2048 }, (_, index) => index % 256);
const ETAG = "\"audio-etag-1\"";

interface LogEntry {
  level: "info" | "warn";
  event: string;
  details: Readonly<Record<string, unknown>> | undefined;
}

interface BucketCall {
  op: "head" | "get";
  key: string;
  range: AudioByteRange | undefined;
}

interface FakeObject {
  bytes: Uint8Array;
  etag?: string;
}

interface FakeBucketOptions {
  objects?: Readonly<Record<string, FakeObject>>;
  failHead?: boolean;
  failGet?: boolean;
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function createFakeBucket(options: FakeBucketOptions = {}): {
  bucket: AudioBucket;
  calls: BucketCall[];
} {
  const objects = options.objects ?? { [TRACK_KEY]: { bytes: AUDIO_BYTES, etag: ETAG } };
  const calls: BucketCall[] = [];
  const bucket: AudioBucket = {
    head(key) {
      calls.push({ op: "head", key, range: undefined });
      if (options.failHead === true) {
        return Promise.reject(new Error("R2 head failed"));
      }
      const object = objects[key];
      if (object === undefined) {
        return Promise.resolve(null);
      }
      return Promise.resolve({ size: object.bytes.length, etag: object.etag });
    },
    get(key, range) {
      calls.push({ op: "get", key, range });
      if (options.failGet === true) {
        return Promise.reject(new Error("R2 get failed"));
      }
      const object = objects[key];
      if (object === undefined) {
        return Promise.resolve(null);
      }
      const bytes =
        range === undefined
          ? object.bytes
          : object.bytes.slice(range.offset, range.offset + range.length);
      return Promise.resolve({
        size: object.bytes.length,
        etag: object.etag,
        body: streamOf(bytes),
      });
    },
  };
  return { bucket, calls };
}

function createTestLogger(): { log: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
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

function audioRequest(path = TRACK_PATH, init?: RequestInit): Request {
  return new Request(`${BASE_URL}${path}`, init);
}

async function bodyBytes(response: Response): Promise<number[]> {
  return Array.from(new Uint8Array(await response.arrayBuffer()));
}

describe("handleAudioRequest GET /api/audio/<id>.mp3", () => {
  it("serves a full allowlisted Track with audio and cache headers", async () => {
    const { bucket, calls } = createFakeBucket();
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(audioRequest(), { bucket, log });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("etag")).toBe(ETAG);
    expect(response.headers.get("content-length")).toBe(String(AUDIO_BYTES.length));
    expect(await bodyBytes(response)).toEqual(Array.from(AUDIO_BYTES));
    expect(calls).toEqual([{ op: "get", key: TRACK_KEY, range: undefined }]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "info",
      event: "audio.response",
      details: { method: "GET", status: 200 },
    });
  });

  it("serves a full allowlisted Track without an ETag when R2 metadata has none", async () => {
    const bytes = Uint8Array.from([1, 2, 3]);
    const { bucket } = createFakeBucket({ objects: { [TRACK_KEY]: { bytes } } });
    const { log } = createTestLogger();

    const response = await handleAudioRequest(audioRequest(), { bucket, log });

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBeNull();
    expect(response.headers.get("content-length")).toBe("3");
    expect(await bodyBytes(response)).toEqual([1, 2, 3]);
  });

  it("serves HEAD headers without a body and without downloading the object", async () => {
    const { bucket, calls } = createFakeBucket();
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(
      audioRequest(TRACK_PATH, { method: "HEAD" }),
      { bucket, log },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("etag")).toBe(ETAG);
    expect(response.headers.get("content-length")).toBe(String(AUDIO_BYTES.length));
    expect(await response.text()).toBe("");
    expect(calls).toEqual([{ op: "head", key: TRACK_KEY, range: undefined }]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "info",
      event: "audio.response",
      details: { method: "HEAD", status: 200 },
    });
  });
});

describe("handleAudioRequest Range support", () => {
  const rangeCases: ReadonlyArray<{
    header: string;
    offset: number;
    length: number;
    contentRange: string;
  }> = [
    {
      header: "bytes=0-1023",
      offset: 0,
      length: 1024,
      contentRange: "bytes 0-1023/2048",
    },
    {
      header: "bytes=512-",
      offset: 512,
      length: 1536,
      contentRange: "bytes 512-2047/2048",
    },
    {
      header: "bytes=-256",
      offset: 1792,
      length: 256,
      contentRange: "bytes 1792-2047/2048",
    },
  ];

  for (const testCase of rangeCases) {
    it(`returns 206 Partial Content for ${testCase.header}`, async () => {
      const { bucket, calls } = createFakeBucket();
      const { log, entries } = createTestLogger();

      const response = await handleAudioRequest(
        audioRequest(TRACK_PATH, { headers: { Range: testCase.header } }),
        { bucket, log },
      );

      expect(response.status).toBe(206);
      expect(response.headers.get("content-type")).toBe("audio/mpeg");
      expect(response.headers.get("content-disposition")).toBe("inline");
      expect(response.headers.get("accept-ranges")).toBe("bytes");
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=86400",
      );
      expect(response.headers.get("etag")).toBe(ETAG);
      expect(response.headers.get("content-range")).toBe(testCase.contentRange);
      expect(response.headers.get("content-length")).toBe(
        String(testCase.length),
      );
      expect(await bodyBytes(response)).toEqual(
        Array.from(
          AUDIO_BYTES.slice(
            testCase.offset,
            testCase.offset + testCase.length,
          ),
        ),
      );
      expect(calls).toEqual([
        { op: "head", key: TRACK_KEY, range: undefined },
        {
          op: "get",
          key: TRACK_KEY,
          range: { offset: testCase.offset, length: testCase.length },
        },
      ]);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        level: "info",
        event: "audio.response",
        details: { method: "GET", status: 206 },
      });
    });
  }

  it("clamps an oversized suffix range to the whole object", async () => {
    const { bucket } = createFakeBucket();
    const { log } = createTestLogger();

    const response = await handleAudioRequest(
      audioRequest(TRACK_PATH, { headers: { Range: "bytes=-99999" } }),
      { bucket, log },
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-2047/2048");
    expect(response.headers.get("content-length")).toBe("2048");
    expect(await bodyBytes(response)).toEqual(Array.from(AUDIO_BYTES));
  });

  it("supports HEAD with a valid Range without a body", async () => {
    const { bucket, calls } = createFakeBucket();
    const { log } = createTestLogger();

    const response = await handleAudioRequest(
      audioRequest(TRACK_PATH, {
        method: "HEAD",
        headers: { Range: "bytes=10-19" },
      }),
      { bucket, log },
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 10-19/2048");
    expect(response.headers.get("content-length")).toBe("10");
    expect(await response.text()).toBe("");
    expect(calls).toEqual([{ op: "head", key: TRACK_KEY, range: undefined }]);
  });

  it.each([
    "bytes=2048-",
    "bytes=2048-3000",
    "bytes=100-50",
    "bytes=-0",
    "bytes=-",
    "bytes=abc",
    "items=0-1",
  ])("returns 416 with Content-Range bytes */<size> for %s", async (range) => {
    const { bucket, calls } = createFakeBucket();
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(
      audioRequest(TRACK_PATH, { headers: { Range: range } }),
      { bucket, log },
    );

    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */2048");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual([{ op: "head", key: TRACK_KEY, range: undefined }]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "warn",
      event: "audio.response",
      details: { status: 416 },
    });
  });
});

describe("handleAudioRequest validation and errors", () => {
  const invalidPaths = [
    "/api/audio/unknown-track.mp3",
    "/api/audio/upbeat-corporate-294608",
    "/api/audio/upbeat-corporate-294608.wav",
    `/api/audio/${TRACK_ID}.mp3/extra`,
    "/api/audio/",
    "/api/audio",
    "/api/audio/../upbeat-corporate-294608.mp3",
    "/api/audio/%2e%2e/upbeat-corporate-294608.mp3",
    "/api/audio/%75pbeat-corporate-294608.mp3",
    "/api/conditions?spot=lysa-hora-rokytnice",
  ];

  it.each(invalidPaths)(
    "returns 404 for %s without querying R2",
    async (path) => {
      const { bucket, calls } = createFakeBucket();
      const { log, entries } = createTestLogger();

      const response = await handleAudioRequest(audioRequest(path), {
        bucket,
        log,
      });

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(calls).toEqual([]);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        level: "warn",
        event: "audio.response",
        details: { status: 404 },
      });
    },
  );

  it.each(["POST", "PUT", "DELETE", "PATCH"])(
    "returns 405 with Allow GET, HEAD for %s",
    async (method) => {
      const { bucket, calls } = createFakeBucket();
      const { log, entries } = createTestLogger();

      const response = await handleAudioRequest(
        audioRequest(TRACK_PATH, { method }),
        { bucket, log },
      );

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(calls).toEqual([]);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        level: "warn",
        event: "audio.response",
        details: { status: 405 },
      });
    },
  );

  it("returns 404 no-store with a warning when an allowlisted object is missing in R2", async () => {
    const { bucket } = createFakeBucket({ objects: {} });
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(audioRequest(), { bucket, log });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "warn",
      event: "audio.response",
      details: { status: 404 },
    });
  });

  it("returns 404 no-store when the missing object is requested via Range or HEAD", async () => {
    const { bucket } = createFakeBucket({ objects: {} });
    const { log, entries } = createTestLogger();

    const ranged = await handleAudioRequest(
      audioRequest(TRACK_PATH, { headers: { Range: "bytes=0-1" } }),
      { bucket, log },
    );
    const headed = await handleAudioRequest(
      audioRequest(TRACK_PATH, { method: "HEAD" }),
      { bucket, log },
    );

    expect(ranged.status).toBe(404);
    expect(ranged.headers.get("cache-control")).toBe("no-store");
    expect(headed.status).toBe(404);
    expect(headed.headers.get("cache-control")).toBe("no-store");
    expect(await headed.text()).toBe("");
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.level === "warn")).toBe(true);
  });

  it("returns 503 no-store with a warning when the R2 binding is absent", async () => {
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(audioRequest(), { log });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "warn",
      event: "audio.response",
      details: { status: 503 },
    });
  });

  it("returns 503 no-store with a warning when R2 get throws", async () => {
    const { bucket } = createFakeBucket({ failGet: true });
    const { log, entries } = createTestLogger();

    const response = await handleAudioRequest(audioRequest(), { bucket, log });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "warn",
      event: "audio.response",
      details: { status: 503 },
    });
  });

  it("returns 503 no-store with a warning when R2 head throws for Range or HEAD", async () => {
    const { bucket } = createFakeBucket({ failHead: true });
    const { log, entries } = createTestLogger();

    const ranged = await handleAudioRequest(
      audioRequest(TRACK_PATH, { headers: { Range: "bytes=0-1" } }),
      { bucket, log },
    );
    const headed = await handleAudioRequest(
      audioRequest(TRACK_PATH, { method: "HEAD" }),
      { bucket, log },
    );

    expect(ranged.status).toBe(503);
    expect(ranged.headers.get("cache-control")).toBe("no-store");
    expect(headed.status).toBe(503);
    expect(headed.headers.get("cache-control")).toBe("no-store");
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.level === "warn")).toBe(true);
  });
});

describe("bindAudioBucket", () => {
  it("adapts a Cloudflare-style R2 binding to the audio seam", async () => {
    const calls: BucketCall[] = [];
    const binding: R2BucketBinding = {
      head(key) {
        calls.push({ op: "head", key, range: undefined });
        return Promise.resolve({
          size: 10,
          etag: "raw-etag",
          httpEtag: "\"http-etag\"",
        });
      },
      get(key, options) {
        calls.push({ op: "get", key, range: options?.range });
        return Promise.resolve({
          size: 10,
          etag: "raw-etag",
          httpEtag: "\"http-etag\"",
          body: streamOf(Uint8Array.from([4, 5, 6])),
        });
      },
    };

    const bucket = bindAudioBucket(binding);
    const head = await bucket.head("track.mp3");
    const get = await bucket.get("track.mp3", { offset: 4, length: 3 });

    expect(head).toEqual({ size: 10, etag: "\"http-etag\"" });
    expect(get?.size).toBe(10);
    expect(get?.etag).toBe("\"http-etag\"");
    expect(Array.from(new Uint8Array(await new Response(get?.body).arrayBuffer()))).toEqual([
      4, 5, 6,
    ]);
    expect(calls).toEqual([
      { op: "head", key: "track.mp3", range: undefined },
      { op: "get", key: "track.mp3", range: { offset: 4, length: 3 } },
    ]);
  });
});
