import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AudioSink, AudioTrack, WebcamEntry } from "../src/contracts.js";
import {
  JpegJsDecoder,
  JsonWebcamCatalogStore,
  PlayerController,
  WebcamCycler,
} from "../src/index.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "..", "fixtures");
const DATA_FILE = path.resolve(import.meta.dirname, "..", "data", "webcams.json");

function createMemoryAudioSink(): AudioSink {
  let track: AudioTrack | null = null;
  let playing = false;
  return {
    play(nextTrack) {
      track = nextTrack;
      playing = true;
    },
    pause() {
      playing = false;
    },
    currentTrack() {
      return track;
    },
    isPlaying() {
      return playing;
    },
  };
}

describe("mountain-panorama v0 smoke checks", () => {
  it("loads the local webcam catalog without network", async () => {
    const store = new JsonWebcamCatalogStore(DATA_FILE);
    const entries = await store.load();
    expect(entries.length).toBe(3);
    expect(entries[0]?.id).toBe("snezka-peak");
  });

  it("decodes bright and dark JPEG fixtures via pure-JS jpeg-js", async () => {
    const decoder = new JpegJsDecoder();
    const brightBytes = await readFile(path.join(FIXTURES_DIR, "bright.jpg"));
    const darkBytes = await readFile(path.join(FIXTURES_DIR, "dark.jpg"));

    const bright = decoder.decode(brightBytes);
    const dark = decoder.decode(darkBytes);

    expect(bright.width).toBe(16);
    expect(bright.height).toBe(16);
    expect(dark.width).toBe(16);
    expect(dark.height).toBe(16);
    expect(bright.data[0]).toBeGreaterThan(200);
    expect(dark.data[0]).toBeLessThan(20);
  });

  it("cycles webcams forward and backward with wrap-around", () => {
    const feeds: WebcamEntry[] = [
      {
        id: "a",
        name: "Peak A",
        region: "CZ",
        elevationMeters: 1200,
        imageUrl: "https://example.invalid/a.jpg",
        sourceUrl: "https://example.invalid/a",
        lat: 50,
        lon: 15,
      },
      {
        id: "b",
        name: "Peak B",
        region: "CZ",
        elevationMeters: 1400,
        imageUrl: "https://example.invalid/b.jpg",
        sourceUrl: "https://example.invalid/b",
        lat: 50,
        lon: 16,
      },
    ];

    const cycler = new WebcamCycler(feeds);
    expect(cycler.current()?.id).toBe("a");
    expect(cycler.next()?.id).toBe("b");
    expect(cycler.next()?.id).toBe("a");
    expect(cycler.prev()?.id).toBe("b");
  });

  it("starts playback and fetches active frame using injected fetch", async () => {
    const store = new JsonWebcamCatalogStore(DATA_FILE);
    const feeds = await store.load();
    const brightBytes = await readFile(path.join(FIXTURES_DIR, "bright.jpg"));

    const controller = new PlayerController({
      feeds,
      tracks: [{ id: "t1", title: "Alpine Mist", durationSec: 180 }],
      audioSink: createMemoryAudioSink(),
      fetchLike: () =>
        Promise.resolve(
          new Response(brightBytes, {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
        ),
    });

    const state = controller.start();
    expect(state.activeWebcam?.id).toBe("snezka-peak");
    expect(state.audioPlaying).toBe(true);

    const frame = await controller.fetchActiveFrame();
    expect(frame).not.toBeNull();
    expect(frame?.byteLength).toBe(brightBytes.byteLength);
  });
});
