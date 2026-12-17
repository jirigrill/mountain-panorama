const USAGE_HINT =
  "Example: LIVE_URL=https://<preview>.workers.dev pnpm test:live";

/**
 * Validates and normalizes the required `LIVE_URL` target for `pnpm test:live`.
 * Accepts any `http://` or `https://` URL and strips trailing slashes.
 */
export function parseLiveUrl(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    throw new Error(`LIVE_URL environment variable is required. ${USAGE_HINT}`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid LIVE_URL "${trimmed}": must be a valid http(s) URL. ${USAGE_HINT}`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid LIVE_URL "${trimmed}": protocol must be http: or https:. ${USAGE_HINT}`,
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}
