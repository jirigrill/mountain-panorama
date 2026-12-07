import { defineConfig, devices } from "@playwright/test";

const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://127.0.0.1:${String(PREVIEW_PORT)}`;

/**
 * Chromium-only smoke suite. It always runs against a production `vite preview`
 * build so the real bundled application, hls.js adapter, audio decks, and DOM
 * renderers are exercised without touching the live network.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI === undefined ? undefined : 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: PREVIEW_URL,
    launchOptions: {
      // Force the autoplay-blocked path so the hint and gesture unlock are
      // covered deterministically on every machine.
      args: ["--autoplay-policy=user-gesture-required"],
    },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm preview --host 127.0.0.1 --port ${String(PREVIEW_PORT)} --strictPort`,
    url: PREVIEW_URL,
    // Always build and serve the current tree; a stale preview server must never
    // silently satisfy the smoke suite.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
