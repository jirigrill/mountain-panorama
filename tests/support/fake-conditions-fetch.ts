import type { FetchFn } from "../../src/contracts.js";

/** One controllable `/api/conditions` request captured by the fake. */
export interface FakeConditionsCall {
  readonly url: string;
  readonly spotId: string | null;
  readonly signal: AbortSignal | null;
  resolve(payload: unknown): void;
  reject(error: Error): void;
  httpError(status?: number): void;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/**
 * Deterministic FetchFn double for conditions tests. Every request stays
 * pending until the test resolves it, rejects it, or returns an HTTP error.
 */
export function createFakeConditionsFetch(): {
  fetch: FetchFn;
  calls: FakeConditionsCall[];
} {
  const calls: FakeConditionsCall[] = [];
  const fetchFn: FetchFn = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = requestUrl(input);
      calls.push({
        url,
        spotId: new URL(url, "https://mountain-panorama.test").searchParams.get("spot"),
        signal: init?.signal instanceof AbortSignal ? init.signal : null,
        resolve(payload) {
          resolve(
            new Response(JSON.stringify(payload), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        },
        reject(error) {
          reject(error);
        },
        httpError(status = 500) {
          resolve(new Response("upstream error", { status }));
        },
      });
    });
  return { fetch: fetchFn, calls };
}

/** FetchFn double that always reports an unavailable upstream. */
export const unavailableFetch: FetchFn = () =>
  Promise.resolve(new Response(null, { status: 503 }));
