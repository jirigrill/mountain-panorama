import { handleApiRequest } from "./api/conditions.js";
import {
  bindAudioBucket,
  handleAudioRequest,
  type R2BucketBinding,
} from "./api/audio.js";
import { createFeedHandler } from "./api/feed.js";
import { createConsoleLogger } from "./logger.js";

export { handleApiRequest } from "./api/conditions.js";
export type { ApiDeps } from "./api/conditions.js";
export { handleAudioRequest } from "./api/audio.js";
export type { AudioApiDeps } from "./api/audio.js";
export { createFeedHandler, handleFeedRequest } from "./api/feed.js";
export type { FeedApiDeps, FeedHandler } from "./api/feed.js";

export interface WorkerEnv {
  AUDIO_BUCKET?: R2BucketBinding;
}

const log = createConsoleLogger("worker", { format: "json" });
const handleRecordedFeed = createFeedHandler();

/** Thin Cloudflare Worker entry point: zero secrets, standard global fetch. */
export default {
  fetch(request: Request, env: WorkerEnv = {}): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/api/audio" || pathname.startsWith("/api/audio/")) {
      const bucket =
        env.AUDIO_BUCKET === undefined
          ? undefined
          : bindAudioBucket(env.AUDIO_BUCKET);
      return handleAudioRequest(request, { bucket, log });
    }
    if (pathname === "/api/feed" || pathname.startsWith("/api/feed/")) {
      return handleRecordedFeed(request, { fetch, log });
    }
    return handleApiRequest(request, { fetch, log });
  },
};
