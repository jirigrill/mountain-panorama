import { handleApiRequest } from "./api/conditions.js";
import { createConsoleLogger } from "./logger.js";

export { handleApiRequest } from "./api/conditions.js";
export type { ApiDeps } from "./api/conditions.js";

const log = createConsoleLogger("worker", { format: "json" });

/** Thin Cloudflare Worker entry point: zero secrets, standard global fetch. */
export default {
  fetch(request: Request): Promise<Response> {
    return handleApiRequest(request, { fetch, log });
  },
};
