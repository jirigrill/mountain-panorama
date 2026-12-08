/**
 * Shared coercion helpers for untrusted Conditions payloads.
 *
 * Both the ČHMÚ Open Data parser (Worker proxy) and the browser-side payload
 * normalizer depend on identical `unknown` handling, so parity fixes live here.
 */

/** Narrows an untrusted value to a non-null object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Coerces a numeric or numeric-string value, returning null when non-finite. */
export function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
