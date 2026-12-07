import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface WranglerConfig {
  readonly name: string;
  readonly main: string;
  readonly compatibility_date: string;
  readonly assets: {
    readonly directory: string;
    readonly binding: string;
    readonly not_found_handling: string;
    readonly run_worker_first: readonly string[];
  };
  readonly vars?: Readonly<Record<string, string>>;
}

interface PackageManifest {
  readonly scripts: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
}

function readText(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

/** Parses the comment-carrying wrangler JSONC file with the Node JSON parser. */
function readWranglerConfig(): WranglerConfig {
  const source = readText("../wrangler.jsonc").replace(/^\s*\/\/.*$/gm, "");
  return JSON.parse(source) as WranglerConfig;
}

const config = readWranglerConfig();
const manifest = JSON.parse(readText("../package.json")) as PackageManifest;
const readme = readText("../README.md");

describe("Cloudflare Workers deployment config", () => {
  it("serves the Vite build and audio assets from the same Worker project", () => {
    expect(config.name).toBe("mountain-panorama");
    expect(config.main).toBe("src/worker.ts");
    expect(config.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(config.assets.directory).toBe("./dist");
    expect(config.assets.binding).toBe("ASSETS");
    expect(config.assets.not_found_handling).toBe("single-page-application");
  });

  it("routes only /api/* through the Worker while static assets stay zero-secret", () => {
    expect(config.assets.run_worker_first).toEqual(["/api/*"]);
    expect(config.vars).toBeUndefined();
    expect(manifest.devDependencies["wrangler"]).toBeDefined();
  });

  it("builds the Vite app before deploying with wrangler", () => {
    expect(manifest.scripts["deploy"]).toBe("pnpm build && wrangler deploy");
  });
});

describe("README deployment documentation", () => {
  it("documents local development, verification, and deployment", () => {
    expect(readme).toContain("pnpm dev");
    expect(readme).toContain("pnpm verify");
    expect(readme).toContain("pnpm test:e2e");
    expect(readme).toContain("pnpm deploy");
    expect(readme).toContain("main");
    expect(readme).toContain("wrangler.jsonc");
  });

  it("explains zero-click audio via browser autoplay allowlisting, not launch scripts", () => {
    expect(readme).toMatch(/autoplay/i);
    expect(readme).toContain("CREDITS.md");
    expect(readme).not.toContain("--autoplay-policy");
    expect(readme).not.toMatch(/kiosk/i);
  });
});
