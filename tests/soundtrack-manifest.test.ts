import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SOUNDTRACK_TRACKS } from "../src/audio/tracks.js";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

describe("Soundtrack manifest", () => {
  it("lists unique, self-hosted MP3 Tracks with positive durations", () => {
    expect(SOUNDTRACK_TRACKS.length).toBeGreaterThan(1);
    expect(new Set(SOUNDTRACK_TRACKS.map((track) => track.id)).size).toBe(
      SOUNDTRACK_TRACKS.length,
    );

    for (const track of SOUNDTRACK_TRACKS) {
      expect(track.id).toMatch(/^[a-z0-9-]+$/);
      expect(track.title.length).toBeGreaterThan(0);
      expect(track.url).toMatch(/^\/audio\/[a-z0-9-]+\.mp3$/);
      expect(track.durationSec).toBeGreaterThan(0);
      expect(existsSync(resolve(repositoryRoot, "public", track.url.slice(1)))).toBe(true);
    }
  });

  it("documents every Track attribution under CC BY 4.0 in CREDITS.md", () => {
    const credits = readFileSync(resolve(repositoryRoot, "CREDITS.md"), "utf8");

    expect(credits).toContain("CC BY 4.0");
    expect(credits).toContain("https://creativecommons.org/licenses/by/4.0/");
    for (const track of SOUNDTRACK_TRACKS) {
      expect(credits).toContain(track.title);
      expect(credits).toContain(track.url);
    }
  });
});
