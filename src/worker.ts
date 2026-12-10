import { handleApiRequest } from "./api/conditions.js";

export { handleApiRequest } from "./api/conditions.js";
export type { ApiDeps } from "./api/conditions.js";

/** Thin Cloudflare Worker entry point: zero secrets, standard global fetch. */
export default {
  fetch(request: Request): Promise<Response> {
    return handleApiRequest(request, { fetch });
  },
};
