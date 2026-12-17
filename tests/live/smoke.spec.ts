import { expect, test } from "@playwright/test";

function parseOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function isThirdPartyNetworkConsoleError(
  text: string,
  appOrigin: string,
): boolean {
  const urls = text.match(/https?:\/\/[^\s'"]+/g) ?? [];
  if (urls.some((url) => parseOrigin(url) !== null && parseOrigin(url) !== appOrigin)) {
    return true;
  }
  return text.startsWith("Failed to load resource:");
}

test("boots live deployment with Overlay, muted VideoFeed, Soundtrack audio, and zero same-origin errors", async ({
  page,
  baseURL,
}) => {
  expect(baseURL).toBeDefined();
  const appOrigin = new URL(baseURL ?? "").origin;

  const sameOriginErrorResponses: string[] = [];
  const pageErrors: string[] = [];
  const sameOriginConsoleErrors: string[] = [];
  const audioSuccesses: string[] = [];

  page.on("response", (response) => {
    const responseOrigin = parseOrigin(response.url());
    if (responseOrigin !== appOrigin) {
      return;
    }

    const status = response.status();
    if (status >= 400) {
      sameOriginErrorResponses.push(`${String(status)} ${response.url()}`);
      return;
    }

    const pathname = new URL(response.url()).pathname;
    if (
      pathname.startsWith("/api/audio/") &&
      (status === 200 || status === 206)
    ) {
      audioSuccesses.push(`${String(status)} ${pathname}`);
    }
  });

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  page.on("console", (message) => {
    if (message.type() !== "error") {
      return;
    }
    const text = message.text();
    const locationUrl = message.location().url;
    const locationOrigin = locationUrl === "" ? null : parseOrigin(locationUrl);
    if (
      locationOrigin !== null &&
      locationOrigin !== appOrigin
    ) {
      return;
    }
    if (isThirdPartyNetworkConsoleError(text, appOrigin)) {
      return;
    }
    sameOriginConsoleErrors.push(text);
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Allow enough time for the viewer to skip any temporarily unavailable Spot VideoFeed.
  await expect(page.locator(".lower-third")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".lower-third-name")).toHaveText(/\S+/, {
    timeout: 45_000,
  });
  await expect(page.locator(".outage-screen")).toHaveCount(0);

  const video = page.locator("video.video-slot.active").first();
  await expect(video).toBeVisible({ timeout: 45_000 });
  await expect(video).toHaveAttribute("muted", "");
  expect(
    await video.evaluate((element: HTMLVideoElement) => element.muted),
  ).toBe(true);
  await expect
    .poll(
      () => video.evaluate((element: HTMLVideoElement) => element.readyState),
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(2);

  // Unlock Soundtrack autoplay if the browser gated unmuted audio.
  const autoplayHint = page.locator(".soundtrack-hint");
  if ((await autoplayHint.count()) > 0) {
    await page.mouse.click(8, 8);
    await expect(autoplayHint).toHaveCount(0, { timeout: 5_000 });
  }

  await expect
    .poll(() => audioSuccesses.length, {
      timeout: 15_000,
      message: "Expected at least one /api/audio/<id>.mp3 request to succeed",
    })
    .toBeGreaterThan(0);

  expect(sameOriginErrorResponses).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(sameOriginConsoleErrors).toEqual([]);
});
