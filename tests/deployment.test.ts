import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface WranglerConfig {
  name?: string;
  main?: string;
  compatibility_date?: string;
  assets?: {
    directory?: string;
    not_found_handling?: string;
    run_worker_first?: string[];
  };
  vars?: Record<string, string>;
  kv_namespaces?: unknown[];
  d1_databases?: unknown[];
  r2_buckets?: unknown[];
}

interface PackageJson {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readText(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function readJson(path: string): unknown {
  return JSON.parse(readText(path)) as unknown;
}

const wrangler = readJson("../wrangler.jsonc") as WranglerConfig;
const packageJson = readJson("../package.json") as PackageJson;
const readme = readText("../README.md");

describe("Cloudflare Workers with Static Assets configuration", () => {
  it("serves the built SPA and routes /api requests to the zero-secret Worker", () => {
    expect(wrangler).toMatchObject({
      name: "mountain-panorama",
      main: "src/worker.ts",
      assets: {
        directory: "./dist",
        not_found_handling: "single-page-application",
        run_worker_first: ["/api/*"],
      },
    });
    expect(wrangler.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(wrangler.vars).toBeUndefined();
    expect(wrangler.kv_namespaces).toBeUndefined();
    expect(wrangler.d1_databases).toBeUndefined();
    expect(wrangler.r2_buckets).toBeUndefined();
  });

  it("wires local development, production build, and manual deployment scripts", () => {
    expect(packageJson.scripts).toMatchObject({
      dev: "vite",
      build: "vite build",
      preview: "vite preview",
      deploy: "pnpm build && wrangler deploy",
      "test:e2e": "playwright test",
    });
    expect(packageJson.devDependencies?.wrangler).toBeDefined();
  });
});

describe("README maintenance documentation", () => {
  it("documents local development, verification, deployment, autoplay, and credits", () => {
    for (const command of [
      "pnpm dev",
      "pnpm verify",
      "pnpm test:e2e",
      "pnpm deploy",
    ]) {
      expect(readme).toContain(command);
    }
    expect(readme).toContain("Cloudflare");
    expect(readme).toContain("main");
    expect(readme.toLowerCase()).toContain("autoplay");
    expect(readme).toContain("CREDITS.md");
  });

  it("keeps kiosk launch flags and OS device management out of the documentation", () => {
    expect(readme).not.toContain("--autoplay-policy");
    expect(readme).not.toContain("--kiosk");
  });
});
