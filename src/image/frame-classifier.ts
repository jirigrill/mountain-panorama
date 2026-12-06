import type { FrameClassification, ImageDecoder } from "../contracts.js";

export interface FrameClassifierOptions {
  /** Mean luminance (0-255) below which a frame is considered dark. Defaults to 35. */
  darkThreshold?: number;
}

export function classifyFrame(
  _bytes: Uint8Array,
  _decoder: ImageDecoder,
  _options?: FrameClassifierOptions,
): FrameClassification {
  throw new Error("classifyFrame is not implemented yet");
}
