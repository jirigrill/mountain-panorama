import { expect, test, type TestInfo } from "@playwright/test";
import {
  capturePageErrors,
  installOfflineNetwork,
  loadConditionsFixture,
} from "./support/offline-network.js";

const FIRST_SPOT_NAME = "Lysá hora (Rokytnice n. J.)";
const SECOND_SPOT_NAME = "Dvoračky Panorama";
const OUTAGE_MESSAGE = "Připojování ke kamerám z hor…";
const AUTOPLAY_HINT = "Kliknutím povolíte hudbu na pozadí";

async function offlineConditions(): Promise<Record<string, Record<string, unknown>>> {
  const [first, second] = await Promise.all([
    loadConditionsFixture("lysa-hora-rokytnice"),
    loadConditionsFixture("dvoracky-panorama"),
  ]);
  return { "lysa-hora-rokytnice": first, "dvoracky-panorama": second };
}

function appOrigin(testInfo: TestInfo): string {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== "string") {
    throw new Error("Playwright baseURL must be configured");
  }
  return new URL(baseURL).origin;
}

test.describe("Mountain Panorama offline smoke", () => {
  test("boots without errors and renders the Czech Overlay with honest metric omission", async ({
    page,
  }, testInfo) => {
    const errors = capturePageErrors(page);
    const network = await installOfflineNetwork(page, {
      appOrigin: appOrigin(testInfo),
      conditions: await offlineConditions(),
    });

    await page.goto("/");

    await expect(page.locator(".overlay-name")).toHaveText(FIRST_SPOT_NAME);
    await expect(page.locator(".overlay-region")).toHaveText("KRKONOŠE");
    await expect(page.locator(".overlay-elevation")).toContainText("1 312 m n. m.");
    await expect(page.locator(".overlay-live-badge")).toHaveText("LIVE");

    await expect(
      page.locator('.overlay-metric[data-metric="temperature"] .overlay-metric-value'),
    ).toHaveText("+4,2 °C");
    await expect(page.locator('.overlay-metric[data-metric="wind"] .overlay-metric-value')).toHaveText(
      "3,4 m/s",
    );
    await expect(page.locator('.overlay-metric[data-metric="snow"]')).toHaveCount(0);
    await expect(page.locator('.overlay-metric[data-metric="weather"]')).toHaveCount(0);
    await expect(page.locator(".overlay-bar")).not.toContainText("--");

    await expect(page.locator("#stage video")).toHaveCount(1);
    await expect(page.locator("#stage video").first()).toHaveJSProperty("muted", true);

    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
    expect(network.externalRequests.length).toBeGreaterThan(0);
    expect(network.unexpectedRequests).toEqual([]);
  });

  test("switches Spots, tears down the outgoing video, and keeps video muted", async ({
    page,
  }, testInfo) => {
    const errors = capturePageErrors(page);
    const network = await installOfflineNetwork(page, {
      appOrigin: appOrigin(testInfo),
      conditions: await offlineConditions(),
    });

    await page.goto("/");
    await expect(page.locator(".overlay-name")).toHaveText(FIRST_SPOT_NAME);

    const outgoing = await page.locator("#stage video").first().elementHandle();
    expect(await outgoing.evaluate((video: HTMLVideoElement) => video.muted)).toBe(true);

    await expect(page.locator(".overlay-name")).toHaveText(SECOND_SPOT_NAME, { timeout: 30_000 });
    await expect(page.locator("#stage video")).toHaveCount(1);

    expect(await outgoing.evaluate((video) => video.isConnected)).toBe(false);
    expect(await outgoing.evaluate((video) => video.getAttribute("src"))).toBeNull();
    await expect(
      page.locator('.overlay-metric[data-metric="temperature"] .overlay-metric-value'),
    ).toHaveText("-1,5 °C");
    await expect(
      page.locator('.overlay-metric[data-metric="weather"] .overlay-metric-value'),
    ).toHaveText("Jasno");
    await expect(
      page.locator('.overlay-metric[data-metric="snow"]'),
    ).toHaveCount(0);
    await expect(page.locator(".overlay-bar")).not.toContainText("--");
    await expect(page.locator("#stage video").first()).toHaveJSProperty("muted", true);

    expect(errors).toEqual([]);
    expect(network.externalRequests.length).toBeGreaterThan(0);
    expect(network.unexpectedRequests).toEqual([]);
  });

  test("shows the Czech total-outage screen and hides the autoplay hint on the first gesture", async ({
    page,
  }, testInfo) => {
    const errors = capturePageErrors(page);
    const network = await installOfflineNetwork(page, {
      appOrigin: appOrigin(testInfo),
      hls: "fail",
      conditions: await offlineConditions(),
    });

    await page.goto("/");

    await expect(page.locator(".outage-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".outage-message")).toHaveText(OUTAGE_MESSAGE);
    await expect(page.locator("#stage video")).toHaveCount(0);
    await expect(page.locator(".autoplay-hint")).toHaveText(AUTOPLAY_HINT);

    await page.mouse.click(12, 12);

    await expect(page.locator(".autoplay-hint")).toHaveCount(0);
    await expect(page.locator(".outage-message")).toBeVisible();
    expect(network.externalRequests.length).toBeGreaterThan(0);
    expect(network.unexpectedRequests).toEqual([]);
    expect(errors).toEqual([]);
  });
});
