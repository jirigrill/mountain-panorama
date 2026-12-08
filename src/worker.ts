import { handleApiRequest } from "./api/conditions.js";

/**
 * Thin Cloudflare Worker entry point. All proxy logic lives in the pure
 * `handleApiRequest` function so it stays portable and testable offline.
 */
export default {
  fetch(request: Request): Promise<Response> {
    return handleApiRequest(request, { fetch });
  },
};
