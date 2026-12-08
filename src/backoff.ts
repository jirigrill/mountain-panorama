/** Return the capped exponential-backoff step for a zero-based attempt. */
export function backoffFor(steps: readonly number[], attempt: number): number {
  const last = steps[steps.length - 1];
  return steps[Math.min(attempt, steps.length - 1)] ?? last ?? 0;
}
