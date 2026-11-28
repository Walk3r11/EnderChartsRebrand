import type { CollectionFailure } from "./index.js";

type RetryPlan =
  | {
      status: "retrying";
      availableAt: Date;
      failureCode: CollectionFailure["status"];
    }
  | { status: "failed" | "expired"; failureCode: string };

export function planCollectionRetry({
  outcome,
  attempt,
  maxAttempts,
  now,
  windowClosesAt,
  random = Math.random,
}: {
  outcome: CollectionFailure;
  attempt: number;
  maxAttempts: number;
  now: Date;
  windowClosesAt: Date;
  random?: () => number;
}): RetryPlan {
  const failureCode = outcome.status;
  if (
    now.valueOf() >= windowClosesAt.valueOf() ||
    outcome.status === "expired"
  ) {
    return { status: "expired", failureCode: "window_expired" };
  }
  if (
    attempt >= maxAttempts ||
    (outcome.status !== "temporary_failure" &&
      outcome.status !== "rate_limited")
  ) {
    return { status: "failed", failureCode };
  }
  const base = Math.min(
    60_000,
    1_000 * 2 ** Math.min(Math.max(0, attempt - 1), 6),
  );
  const jitter = Math.min(1, Math.max(0, random()));
  const backoff = Math.ceil(base * (1 + jitter * 0.25));
  const serverDelay =
    outcome.status === "rate_limited" && Number.isFinite(outcome.retryAfterMs)
      ? Math.max(0, outcome.retryAfterMs ?? 0)
      : 0;
  const retryAt = now.valueOf() + Math.max(backoff, serverDelay);
  if (retryAt >= windowClosesAt.valueOf())
    return { status: "expired", failureCode: "window_expired" };
  return { status: "retrying", availableAt: new Date(retryAt), failureCode };
}
