import type { FetchLike, LivenessResult } from "../contracts.js";

export interface LivenessOptions {
  timeoutMs?: number;
  maxRedirects?: number;
}

export async function checkWebcamLiveness(
  _url: string,
  _fetchLike: FetchLike,
  _options?: LivenessOptions,
): Promise<LivenessResult> {
  throw new Error("checkWebcamLiveness is not implemented yet");
}
