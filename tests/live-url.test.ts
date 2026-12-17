import { describe, expect, it } from "vitest";
import { parseLiveUrl } from "./live/live-url.js";

describe("parseLiveUrl", () => {
  it("throws a usage error when LIVE_URL is missing or blank", () => {
    expect(() => parseLiveUrl(undefined)).toThrow(/LIVE_URL/);
    expect(() => parseLiveUrl("")).toThrow(/LIVE_URL/);
    expect(() => parseLiveUrl("   ")).toThrow(/LIVE_URL/);
  });

  it("rejects malformed URLs and non-http(s) protocols", () => {
    expect(() => parseLiveUrl("not-a-url")).toThrow(/LIVE_URL/);
    expect(() => parseLiveUrl("ftp://example.com")).toThrow(/http/);
    expect(() => parseLiveUrl("file:///etc/hosts")).toThrow(/http/);
  });

  it("normalizes valid http and https URLs by trimming whitespace and trailing slashes", () => {
    expect(
      parseLiveUrl("  https://preview.mountain-panorama.workers.dev/  "),
    ).toBe("https://preview.mountain-panorama.workers.dev");
    expect(parseLiveUrl("http://127.0.0.1:8787///")).toBe(
      "http://127.0.0.1:8787",
    );
    expect(parseLiveUrl("https://example.com/subpath/")).toBe(
      "https://example.com/subpath",
    );
  });
});
