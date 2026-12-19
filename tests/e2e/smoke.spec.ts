import { expect, test } from "@playwright/test";
import {
  blockAudioAutoplayUntilGesture,
  installOfflineRoutes,
} from "./offline-routes";

test("boots offline with the first Spot, Czech Overlay, and zero errors", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await installOfflineRoutes(page);
  await page.goto("/");

  await expect(page.locator(".lower-third")).toBeVisible();
  await expect(page.locator(".lower-third-name")).toHaveText(
    "Lysá hora (Rokytnice n. J.)",
  );
  await expect(page.locator(".lower-third-region")).toHaveText("Krkonoše");
  await expect(page.locator(".lower-third-elevation")).toContainText(
    "1 312 m n. m.",
  );
  await expect(page.locator(".live-badge")).toContainText("LIVE");

  await expect(
    page.locator(".lower-third-metric-label", { hasText: "Teplota" }),
  ).toBeVisible();
  await expect(page.locator(".lower-third-metric-value")).toContainText(["-3,5 °C"]);
  await expect(
    page.locator(".lower-third-metric-label", { hasText: "Počasí" }),
  ).toHaveCount(0);
  await expect(page.locator(".lower-third-metric-label", { hasText: "Sníh" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("--");

  await expect(page.locator("video").first()).toHaveAttribute("muted", "");
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("adds late Conditions in place without replaying the lower-third entrance", async ({ page }) => {
  await installOfflineRoutes(page, { conditionsDelayMs: 2_000 });
  await page.goto("/");

  const lowerThird = page.locator(".lower-third");
  await expect(lowerThird).toBeVisible();
  const lowerThirdHandle = await lowerThird.elementHandle();
  const progressHandle = await page
    .locator(".lower-third-progress-fill")
    .elementHandle();

  await expect(
    page.locator(".lower-third-metric-label", { hasText: "Teplota" }),
  ).toBeVisible({ timeout: 10_000 });

  expect(await lowerThirdHandle.evaluate((element) => element.isConnected)).toBe(
    true,
  );
  expect(await progressHandle.evaluate((element) => element.isConnected)).toBe(
    true,
  );
  await expect(page.locator(".lower-third-time")).toHaveText(/^\d{2}:\d{2}$/);
});

test("switching Spots removes the outgoing video and keeps every video muted", async ({ page }) => {
  await installOfflineRoutes(page);
  await page.goto("/");

  await expect(page.locator(".lower-third-name")).toHaveText(
    "Lysá hora (Rokytnice n. J.)",
  );
  await expect(page.locator("video")).toHaveCount(1);
  const outgoing = await page.locator("video").first().elementHandle();

  await expect(page.locator(".lower-third-name")).toHaveText("Dvoračky Panorama", {
    timeout: 30_000,
  });
  await expect(page.locator("video")).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator(".lower-third-metric")).toHaveCount(0);

  expect(
    await page.locator("video").first().evaluate((video: HTMLVideoElement) => video.muted),
  ).toBe(true);
  await expect(page.locator("video").first()).toHaveAttribute("muted", "");
  expect(await outgoing.evaluate((element) => element.isConnected)).toBe(false);
  expect(await outgoing.evaluate((element) => element.getAttribute("src"))).toBeNull();
});

test("shows the Czech outage screen and gesture-dismissed autoplay hint", async ({ page }) => {
  await blockAudioAutoplayUntilGesture(page);
  await installOfflineRoutes(page, { failStreams: true });
  await page.goto("/");

  const hint = page.locator(".soundtrack-hint");
  await expect(hint).toHaveText("Kliknutím povolíte hudbu na pozadí");
  await expect(page.locator(".outage-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".outage-message")).toHaveText(
    "Připojování ke kamerám z hor…",
  );

  await page.mouse.click(8, 8);
  await expect(hint).toHaveCount(0, { timeout: 2_000 });
});
