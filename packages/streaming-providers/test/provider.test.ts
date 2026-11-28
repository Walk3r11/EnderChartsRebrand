import { describe, expect, it } from "vitest";
import {
  createFixtureProvider,
  fixtureMetricVersion,
  fixtureSourceVersion,
  normalizeProviderCount,
  providerCapabilities,
  type CollectionRequest,
} from "../src/index.js";

const start = new Date("2026-01-02T00:00:00.000Z");
const close = new Date("2026-01-02T00:30:00.000Z");

function request(
  overrides: Partial<CollectionRequest> = {},
): CollectionRequest {
  return {
    recordingId: "9a32f060-a7f4-4dc6-b03c-3c2182fd5815",
    externalId: "phase7-normal-1",
    platform: "SPOTIFY",
    chartDate: "2026-01-01",
    authorizationId: "7da26ed7-b61a-4e48-99d4-d40748b96cb6",
    seriesKey: fixtureMetricVersion,
    windowOpensAt: start,
    windowClosesAt: close,
    deadlineAt: close,
    attempt: 1,
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("provider contract", () => {
  it("preserves canonical exact decimals including zero and int64 maximum", () => {
    for (const value of ["0", "9007199254740993", "9223372036854775807"]) {
      expect(normalizeProviderCount(value)).toBe(value);
    }
    for (const invalid of [
      null,
      0,
      9007199254740992,
      "-1",
      "1e2",
      "0.5",
      "01",
      "9223372036854775808",
    ]) {
      expect(() => normalizeProviderCount(invalid)).toThrow(RangeError);
    }
  });

  it("labels live sources disabled and rejects recordings outside the synthetic namespace", async () => {
    expect(providerCapabilities.spotify.mode).toBe("disabled");
    expect(providerCapabilities.soundcloud.mode).toBe("disabled");
    const provider = createFixtureProvider({ now: () => start });
    await expect(
      provider.collect(request({ externalId: "regular-track-1" })),
    ).resolves.toEqual({ status: "missing_recording" });
  });

  it("returns stable evidence, explicit times and full integer precision", async () => {
    const provider = createFixtureProvider({ now: () => start });
    const job = request({ externalId: "phase7-large-2" });
    const expected = {
      status: "success",
      count: "9007199254740995",
      observedAt: start,
      effectiveAt: start,
      metricVersion: fixtureMetricVersion,
      sourceVersion: fixtureSourceVersion,
      evidenceRef: `fixture:collection:${job.recordingId}:2026-01-01`,
    };
    await expect(provider.collect(job)).resolves.toEqual(expected);
    await expect(provider.collect({ ...job, attempt: 2 })).resolves.toEqual(
      expected,
    );
    const zero = createFixtureProvider({
      now: () => start,
      resolve: () => ({ status: "success", count: "0" }),
    });
    await expect(zero.collect(job)).resolves.toMatchObject({
      status: "success",
      count: "0",
    });
  });

  it.each([
    ["missing", "missing_recording"],
    ["unavailable", "unavailable_count"],
    ["hidden", "hidden_count"],
    ["denied", "permission_denied"],
    ["stale", "stale_observation"],
    ["invalid", "invalid_response"],
    ["auth", "authentication_failure"],
  ])("normalizes %s without a substituted count", async (fixture, status) => {
    const provider = createFixtureProvider({ now: () => start });
    await expect(
      provider.collect(request({ externalId: `phase7-${fixture}` })),
    ).resolves.toEqual({ status });
  });

  it("returns retry-after and follows rate and transient failures with an exact count", async () => {
    const provider = createFixtureProvider({ now: () => start });
    const rate = request({ externalId: "phase7-rate" });
    const transient = request({ externalId: "phase7-transient" });
    await expect(provider.collect(rate)).resolves.toEqual({
      status: "rate_limited",
      retryAfterMs: 2000,
    });
    await expect(provider.collect(transient)).resolves.toEqual({
      status: "temporary_failure",
    });
    await expect(
      provider.collect({ ...rate, attempt: 2 }),
    ).resolves.toMatchObject({ status: "success", count: "10000" });
    await expect(
      provider.collect({ ...transient, attempt: 2 }),
    ).resolves.toMatchObject({ status: "success", count: "10000" });
  });

  it("honors cancellation, request deadlines, half-open windows and stale effective times", async () => {
    const before = new Date(start.valueOf() - 1);
    const prior = createFixtureProvider({ now: () => before });
    await expect(prior.collect(request())).resolves.toEqual({
      status: "temporary_failure",
    });
    const last = new Date(close.valueOf() - 1);
    await expect(
      createFixtureProvider({ now: () => last }).collect(request()),
    ).resolves.toMatchObject({ status: "success" });
    await expect(
      createFixtureProvider({ now: () => close }).collect(request()),
    ).resolves.toEqual({ status: "expired" });
    await expect(
      createFixtureProvider({ now: () => start }).collect(
        request({ deadlineAt: start }),
      ),
    ).resolves.toEqual({ status: "expired" });
    await expect(
      createFixtureProvider({ now: () => start }).collect(
        request({ signal: AbortSignal.abort() }),
      ),
    ).resolves.toEqual({ status: "temporary_failure" });
    await expect(
      createFixtureProvider({
        now: () => start,
        resolve: () => ({
          status: "success",
          count: "20",
          effectiveAt: before,
        }),
      }).collect(request()),
    ).resolves.toEqual({ status: "stale_observation" });
  });
});
