import { describe, expect, it } from "vitest";
import { planCollectionRetry } from "../src/collection-policy.js";

const now = new Date("2026-01-02T00:00:00.000Z");
const windowClosesAt = new Date("2026-01-02T00:30:00.000Z");
const policy = {
  now,
  windowClosesAt,
  attempt: 1,
  maxAttempts: 3,
  random: () => 0.5,
};

describe("collection retry timing", () => {
  it("adds bounded jitter and applies exponential delay", () => {
    for (const [attempt, delay] of [
      [1, 1125],
      [2, 2250],
    ] as const) {
      expect(
        planCollectionRetry({
          ...policy,
          attempt,
          outcome: { status: "temporary_failure" },
        }),
      ).toEqual({
        status: "retrying",
        availableAt: new Date(now.valueOf() + delay),
        failureCode: "temporary_failure",
      });
    }
  });

  it("waits for Retry-After when longer than the local delay", () => {
    expect(
      planCollectionRetry({
        ...policy,
        outcome: { status: "rate_limited", retryAfterMs: 12_000 },
      }),
    ).toEqual({
      status: "retrying",
      availableAt: new Date(now.valueOf() + 12_000),
      failureCode: "rate_limited",
    });
  });

  it("stops at attempt caps, permanent failures and the exclusive deadline", () => {
    expect(
      planCollectionRetry({
        ...policy,
        attempt: 3,
        outcome: { status: "temporary_failure" },
      }),
    ).toEqual({ status: "failed", failureCode: "temporary_failure" });
    expect(
      planCollectionRetry({
        ...policy,
        outcome: { status: "permission_denied" },
      }),
    ).toEqual({ status: "failed", failureCode: "permission_denied" });
    expect(
      planCollectionRetry({
        ...policy,
        now: windowClosesAt,
        outcome: { status: "temporary_failure" },
      }),
    ).toEqual({ status: "expired", failureCode: "window_expired" });
    expect(
      planCollectionRetry({
        ...policy,
        outcome: { status: "rate_limited", retryAfterMs: 30 * 60 * 1_000 },
      }),
    ).toEqual({ status: "expired", failureCode: "window_expired" });
  });
});
