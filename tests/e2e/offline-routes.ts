import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Page, Route } from "@playwright/test";

const HLS_PLAYLIST = readFixtureText("./fixtures/hls/index.m3u8");
const HLS_SEGMENTS = new Map<string, Buffer>(
  [0, 1, 2, 3, 4, 5].map((index) => [
    `segment${String(index)}.m2ts`,
    readFixture(`./fixtures/hls/segment${String(index)}.m2ts`),
  ] as const),
);
const SILENT_MP3 = readFixture("./fixtures/audio/silent.mp3");
const CONDITIONS = new Map<string, string>([
  [
    "lysa-hora-rokytnice",
    readFixtureText("./fixtures/conditions/lysa-hora-rokytnice.json"),
  ],
  [
    "dvoracky-panorama",
    readFixtureText("./fixtures/conditions/dvoracky-panorama.json"),
  ],
]);
const MISSING_CONDITIONS = JSON.stringify({ fetchedAtMs: 1_765_443_600_000 });
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};
const CACHEABLE_CONDITIONS_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control":
    "public, max-age=600, stale-while-revalidate=60, stale-if-error=1800",
};

export interface OfflineRouteOptions {
  /** Fulfil every HLS manifest with 404 so the viewer walks into total outage. */
  failStreams?: boolean;
  /** Delay Conditions responses to observe an in-place Overlay refresh. */
  conditionsDelayMs?: number;
}

/**
 * Intercepts every browser request. Same-origin application assets stay on
 * the local vite preview server; Conditions, HLS media, and Soundtrack audio
 * are served from committed offline fixtures. Unknown external hosts get a
 * local 404 so the suite can never reach the live internet.
 */
export async function installOfflineRoutes(
  page: Page,
  options: OfflineRouteOptions = {},
): Promise<void> {
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === "OPTIONS" && !isLocalHost(url.hostname)) {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }

    if (isLocalHost(url.hostname)) {
      if (url.pathname === "/api/conditions") {
        await fulfilConditions(
          route,
          url.searchParams.get("spot"),
          options.conditionsDelayMs,
        );
        return;
      }
      if (
        url.pathname.startsWith("/api/audio/") &&
        url.pathname.endsWith(".mp3")
      ) {
        await route.fulfill({
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "accept-ranges": "bytes",
            "cache-control": "public, max-age=86400",
            "content-disposition": "inline",
            "content-type": "audio/mpeg",
          },
          body: SILENT_MP3,
        });
        return;
      }
      if (url.pathname === "/favicon.ico") {
        await route.fulfill({ status: 204 });
        return;
      }
      await route.continue();
      return;
    }

    if (url.pathname.endsWith(".m3u8")) {
      await route.fulfill({
        status: options.failStreams === true ? 404 : 200,
        headers: {
          ...CORS_HEADERS,
          "content-type": "application/vnd.apple.mpegurl",
        },
        body: options.failStreams === true ? "" : HLS_PLAYLIST,
      });
      return;
    }

    const segment = HLS_SEGMENTS.get(basename(url.pathname));
    await route.fulfill({
      status: segment === undefined ? 404 : 200,
      headers: { ...CORS_HEADERS, "content-type": "video/mp2t" },
      body: segment ?? "",
    });
  });
}

/**
 * Simulates Chromium autoplay denial for unmuted audio until the first real
 * pointer or keyboard gesture. The app must surface its hint pill and unlock
 * on that gesture, while muted video playback is unaffected.
 */
export async function blockAudioAutoplayUntilGesture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalPlay = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "play",
    )?.value as ((this: HTMLMediaElement) => Promise<void>) | undefined;
    let unlocked = false;
    const unlock = (): void => {
      unlocked = true;
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    HTMLMediaElement.prototype.play = function play(): Promise<void> {
      if (originalPlay === undefined) {
        return Promise.reject(new Error("HTMLMediaElement.play is missing"));
      }
      if (this instanceof HTMLAudioElement && !unlocked) {
        return Promise.reject(
          new DOMException("Autoplay blocked by test policy", "NotAllowedError"),
        );
      }
      return originalPlay.call(this);
    };
  });
}

async function fulfilConditions(
  route: Route,
  spotId: string | null,
  delayMs = 0,
): Promise<void> {
  if (delayMs > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }
  const fixture = spotId === null ? undefined : CONDITIONS.get(spotId);
  const body = fixture ?? MISSING_CONDITIONS;
  const hasMetrics = Object.keys(JSON.parse(body) as object).some(
    (key) => key !== "fetchedAtMs",
  );
  await route.fulfill({
    status: 200,
    headers: {
      ...(hasMetrics ? CACHEABLE_CONDITIONS_HEADERS : CORS_HEADERS),
      "content-type": "application/json; charset=utf-8",
    },
    body,
  });
}

function isLocalHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function readFixture(relativePath: string): Buffer {
  return readFileSync(new URL(relativePath, import.meta.url));
}

function readFixtureText(relativePath: string): string {
  return readFixture(relativePath).toString("utf8");
}
