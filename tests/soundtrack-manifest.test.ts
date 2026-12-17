import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SOUNDTRACK_TRACKS } from "../src/audio/tracks.js";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

describe("Soundtrack manifest", () => {
  it("lists unique, kebab-case Tracks with /api/audio URLs and positive durations", () => {
    expect(SOUNDTRACK_TRACKS.length).toBeGreaterThan(1);
    expect(new Set(SOUNDTRACK_TRACKS.map((track) => track.id)).size).toBe(
      SOUNDTRACK_TRACKS.length,
    );

    for (const track of SOUNDTRACK_TRACKS) {
      expect(track.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(track.title.trim().length).toBeGreaterThan(0);
      expect(track.url).toBe(`/api/audio/${track.id}.mp3`);
      expect(Number.isInteger(track.durationSec)).toBe(true);
      expect(track.durationSec).toBeGreaterThan(0);
    }
  });

  it("does not redistribute raw audio files in the public repository", () => {
    expect(existsSync(resolve(repositoryRoot, "public", "audio"))).toBe(false);
  });

  it("documents Pixabay Content License hosting in CREDITS.md without per-Track attribution", () => {
    const credits = readFileSync(resolve(repositoryRoot, "CREDITS.md"), "utf8");

    expect(credits).toContain("Pixabay Content License");
    expect(credits).toContain("Cloudflare R2");
    expect(credits.toLowerCase()).toContain("no attribution");
    expect(credits).toContain("mountain-panorama-audio");
  });
});
