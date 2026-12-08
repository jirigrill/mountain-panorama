import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};

const HLS_CONTENT_TYPE = "application/vnd.apple.mpegurl";
const SEGMENT_CONTENT_TYPE = "video/mp2t";
const MP3_CONTENT_TYPE = "audio/mpeg";

export type HlsMode = "ok" | "fail";

export interface OfflineNetworkOptions {
  /** The Vite preview origin; only its own assets and fixtures are allowed. */
  readonly appOrigin: string;
  readonly hls?: HlsMode;
  /** Conditions payloads keyed by Spot id. */
  readonly conditions: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export interface OfflineNetwork {
  /** External URLs that were intentionally served from local HLS fixtures. */
  readonly externalRequests: readonly string[];
  /** External URLs that had no fixture and were aborted. */
  readonly unexpectedRequests: readonly string[];
}

interface OfflineFixtures {
  readonly manifest: Buffer;
  readonly segment: Buffer;
  readonly offlineManifest: Buffer;
  readonly silentTrack: Buffer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseConditions(raw: string, file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error(`Conditions fixture ${file} must contain a JSON object`);
  }
  return parsed;
}

async function loadFixtures(): Promise<OfflineFixtures> {
  const [manifest, segment, offlineManifest, silentTrack] = await Promise.all([
    readFile(join(FIXTURES, "hls", "index.m3u8")),
    readFile(join(FIXTURES, "hls", "segment0.bin")),
    readFile(join(FIXTURES, "hls", "offline.m3u8")),
    readFile(join(FIXTURES, "audio", "silent.mp3")),
  ]);
  return { manifest, segment, offlineManifest, silentTrack };
}

export async function loadConditionsFixture(spotId: string): Promise<Record<string, unknown>> {
  const file = join(FIXTURES, "conditions", `${spotId}.json`);
  return parseConditions(await readFile(file, "utf8"), file);
}

/**
 * Intercepts every browser request so the smoke suite never touches the live
 * network: Vite preview assets pass through, while HLS, Conditions, and audio
 * are served from the committed local fixtures.
 */
export async function installOfflineNetwork(
  page: Page,
  options: OfflineNetworkOptions,
): Promise<OfflineNetwork> {
  const fixtures = await loadFixtures();
  const externalRequests: string[] = [];
  const unexpectedRequests: string[] = [];
  const hlsMode = options.hls ?? "ok";

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());

    if (url.origin === options.appOrigin) {
      if (url.pathname === "/api/conditions") {
        const spotId = url.searchParams.get("spot") ?? "";
        // Unknown Spots get a valid Conditions payload with no readable
        // metrics, matching the proxy's graceful degradation without emitting
        // browser-level 404 noise into the console assertions.
        const payload = options.conditions[spotId] ?? {};
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...payload, fetchedAtMs: Date.now() }),
        });
        return;
      }
      if (url.pathname.startsWith("/audio/")) {
        await route.fulfill({
          status: 200,
          contentType: MP3_CONTENT_TYPE,
          body: fixtures.silentTrack,
        });
        return;
      }
      await route.continue();
      return;
    }

    externalRequests.push(url.href);

    if (url.pathname.endsWith(".m3u8")) {
      await route.fulfill({
        status: 200,
        contentType: HLS_CONTENT_TYPE,
        headers: CORS_HEADERS,
        body: hlsMode === "fail" ? fixtures.offlineManifest : fixtures.manifest,
      });
      return;
    }

    if (url.pathname.endsWith(".bin")) {
      await route.fulfill({
        status: 200,
        contentType: SEGMENT_CONTENT_TYPE,
        headers: CORS_HEADERS,
        body: fixtures.segment,
      });
      return;
    }

    unexpectedRequests.push(url.href);
    await route.abort("blockedbyclient");
  });

  return { externalRequests, unexpectedRequests };
}

export function capturePageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return errors;
}
