import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SOUNDTRACK_TRACKS } from "../src/soundtrack/tracks.js";

const publicRoot = fileURLToPath(new URL("../public", import.meta.url));
const credits = readFileSync(new URL("../CREDITS.md", import.meta.url), "utf8");

describe("Soundtrack manifest", () => {
  it("wires a curated set of self-hosted Track assets into the manifest", () => {
    expect(SOUNDTRACK_TRACKS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(SOUNDTRACK_TRACKS.map((track) => track.id)).size).toBe(
      SOUNDTRACK_TRACKS.length,
    );
    expect(new Set(SOUNDTRACK_TRACKS.map((track) => track.url)).size).toBe(
      SOUNDTRACK_TRACKS.length,
    );

    for (const track of SOUNDTRACK_TRACKS) {
      expect(track.title.length).toBeGreaterThan(0);
      expect(track.url).toMatch(/^\/audio\/[a-z0-9-]+\.mp3$/);
      const filePath = `${publicRoot}${track.url}`;
      expect(statSync(filePath).size).toBeGreaterThan(0);
    }
  });

  it("records the required CC BY 4.0 attribution in CREDITS.md only", () => {
    expect(credits).toContain("Kevin MacLeod");
    expect(credits).toContain("CC BY 4.0");
    expect(credits).toContain("https://creativecommons.org/licenses/by/4.0/");
    for (const track of SOUNDTRACK_TRACKS) {
      expect(credits).toContain(`"${track.title}"`);
      expect(credits).toContain(track.url);
    }
  });
});
