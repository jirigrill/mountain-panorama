import { expect, test } from "@playwright/test";
import { installOfflineRoutes, waitForText } from "./offline-routes";

test("transitions recorded to live and back to recorded with distinct Overlay badges", async ({
  page,
}) => {
  test.setTimeout(100_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await installOfflineRoutes(page);
  await page.goto("/");

  await waitForText(page, page.locator(".lower-third-name"), "Aš – vrch Háj");
  await waitForText(page, page.locator(".live-badge"), "RECORDED");
  expect(await page.locator(".live-badge").getAttribute("class")).toContain(
    "recorded",
  );
  expect(await page.locator(".live-badge-dot").count()).toBe(0);

  const recordedVideo = page.locator("video.video-slot.active").first();
  expect(await recordedVideo.getAttribute("src")).toMatch(
    /holidayinfo\.test\/hol3_data\.php\?type=camvideo&ext=mp4&camid=2171/,
  );
  expect(await recordedVideo.getAttribute("muted")).toBe("");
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

  await waitForText(page, page.locator(".lower-third-name"), "Plešivec", 35_000);
  expect(await page.locator(".live-badge").textContent()).toBe("RECORDED");
  expect(
    await page.locator("video.video-slot.active").first().getAttribute("src"),
  ).toMatch(
    /holidayinfo\.test\/hol3_data\.php\?type=camvideo&ext=mp4&camid=2129/,
  );

  await waitForText(page, page.locator(".live-badge"), "LIVE", 35_000);
  expect(await page.locator(".live-badge").getAttribute("class")).not.toContain(
    "recorded",
  );
  expect(await page.locator(".live-badge-dot").count()).toBe(1);
  expect(await page.locator(".lower-third-name").textContent()).not.toBe(
    "Plešivec",
  );

  await waitForText(page, page.locator(".live-badge"), "RECORDED", 35_000);
  expect(await page.locator(".live-badge").getAttribute("class")).toContain(
    "recorded",
  );
  expect(await page.locator(".live-badge-dot").count()).toBe(0);
  expect(await page.locator(".lower-third-name").textContent()).not.toBe(
    "Plešivec",
  );
  expect(pageErrors).toEqual([]);
});
