import { expect, test } from "@playwright/test";
import { installOfflineRoutes } from "./offline-routes";

test("transitions live to recorded and back to live with distinct Overlay badges", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await installOfflineRoutes(page);
  await page.goto("/");

  await expect(page.locator(".lower-third-name")).toHaveText(
    "Lysá hora (Rokytnice n. J.)",
  );
  await expect(page.locator(".live-badge")).toHaveText("LIVE");
  await expect(page.locator(".live-badge-dot")).toHaveCount(1);

  await expect(page.locator(".lower-third-name")).toHaveText(
    "Dvoračky Panorama",
    { timeout: 30_000 },
  );
  await expect(page.locator(".live-badge")).toHaveText("LIVE");
  await expect(page.locator(".live-badge-dot")).toHaveCount(1);

  await expect(page.locator(".lower-third-name")).toHaveText(
    "Sněžka – horní stanice",
    { timeout: 30_000 },
  );
  await expect(page.locator(".live-badge")).toHaveText("RECORDED");
  await expect(page.locator(".live-badge")).toHaveClass(/recorded/);
  await expect(page.locator(".live-badge-dot")).toHaveCount(0);

  const recordedVideo = page.locator("video.video-slot.active").first();
  await expect(recordedVideo).toHaveAttribute(
    "src",
    /holidayinfo\.test\/hol3_data\.php\?type=camvideo/,
  );
  await expect(recordedVideo).toHaveAttribute("muted", "");
  const media = await recordedVideo.evaluate((video: HTMLVideoElement) => ({
    muted: video.muted,
    loop: video.loop,
    playsInline: video.playsInline,
    paused: video.paused,
  }));
  expect(media).toEqual({
    muted: true,
    loop: true,
    playsInline: true,
    paused: false,
  });

  await expect(page.locator(".live-badge")).toHaveText("LIVE", {
    timeout: 30_000,
  });
  await expect(page.locator(".live-badge-dot")).toHaveCount(1);
  await expect(page.locator(".lower-third-name")).not.toHaveText(
    "Sněžka – horní stanice",
  );
  expect(pageErrors).toEqual([]);
});
