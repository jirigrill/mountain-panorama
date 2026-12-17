import { defineConfig, devices } from "@playwright/test";
import { parseLiveUrl } from "./tests/live/live-url";

const LIVE_URL = parseLiveUrl(process.env.LIVE_URL);

export default defineConfig({
  testDir: "./tests/live",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: LIVE_URL,
    trace: "off",
    video: "off",
    screenshot: "off",
    launchOptions: {
      args: ["--autoplay-policy=user-gesture-required"],
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
