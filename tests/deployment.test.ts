import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface WranglerConfig {
  name?: string;
  main?: string;
  compatibility_date?: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  previews?: {
    r2_buckets?: Array<{
      binding?: string;
      bucket_name?: string;
      remote?: boolean;
    }>;
  };
  cache?: {
    enabled?: boolean;
  };
  assets?: {
    directory?: string;
    not_found_handling?: string;
    run_worker_first?: string[];
  };
  vars?: Record<string, string>;
  kv_namespaces?: unknown[];
  d1_databases?: unknown[];
  r2_buckets?: Array<{
    binding?: string;
    bucket_name?: string;
    remote?: boolean;
  }>;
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
    expect(wrangler.workers_dev).toBe(true);
    expect(wrangler.preview_urls).toBe(true);
    expect(wrangler.cache).toEqual({ enabled: true });
    expect(wrangler.vars).toBeUndefined();
    expect(wrangler.kv_namespaces).toBeUndefined();
    expect(wrangler.d1_databases).toBeUndefined();
  });

  it("binds AUDIO_BUCKET to the shared remote R2 bucket for dev, previews, and production", () => {
    expect(wrangler.r2_buckets).toEqual([
      {
        binding: "AUDIO_BUCKET",
        bucket_name: "mountain-panorama-audio",
        remote: true,
      },
    ]);
    expect(wrangler.previews?.r2_buckets).toEqual([
      {
        binding: "AUDIO_BUCKET",
        bucket_name: "mountain-panorama-audio",
      },
    ]);
  });

  it("provides wrangler and a deploy script for manual deployment", () => {
    expect(packageJson.devDependencies?.wrangler).toBeDefined();
    expect(packageJson.scripts?.deploy).toBe("vite build && wrangler deploy");
  });
});

describe("README maintenance documentation", () => {
  it("documents local development, verification, deployment, autoplay, and credits", () => {
    for (const command of [
      "pnpm exec vite",
      "pnpm verify",
      "pnpm run deploy",
      "pnpm exec wrangler login",
      "pnpm exec wrangler versions upload",
      "pnpm exec wrangler dev",
    ]) {
      expect(readme).toContain(command);
    }
    expect(readme).toContain("Cloudflare");
    expect(readme).toContain("main");
    expect(readme.toLowerCase()).toContain("autoplay");
    expect(readme).toContain("CREDITS.md");
  });

  it("documents the R2 bucket setup and Track upload workflow", () => {
    expect(readme).toContain("mountain-panorama-audio");
    expect(readme).toContain("AUDIO_BUCKET");
    expect(readme).toContain("remote");
    expect(readme).toContain("Pixabay Content License");
    expect(readme).toContain("wrangler r2 object put");
    expect(readme).toContain("src/audio/tracks.ts");
    expect(readme).not.toContain("public/audio");
  });

  it("documents frontend debug mode, edge cache headers, and Worker observability", () => {
    expect(readme).toContain("?debug=1");
    expect(readme).toContain("panorama:debug");
    expect(readme).toContain("Cf-Cache-Status");
    expect(readme).toContain("api.response");
    expect(readme).toContain("stale-if-error=1800");
    expect(readme.toLowerCase()).toContain("preview url");
  });

  it("keeps kiosk launch flags and OS device management out of the documentation", () => {
    expect(readme).not.toContain("--autoplay-policy");
    expect(readme).not.toContain("--kiosk");
  });
});
