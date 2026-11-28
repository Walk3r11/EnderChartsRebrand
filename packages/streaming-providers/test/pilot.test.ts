import { expect, it } from "vitest";
import { runSimulatedPilot } from "../src/pilot.js";

it("simulates fourteen consecutive UTC days and preserves synthetic failure and precision evidence", async () => {
  const result = await runSimulatedPilot();
  expect(await runSimulatedPilot()).toEqual(result);
  expect(result.evidence).toBe("offline_fixture_simulation");
  expect(result.externalProviderRequests).toBe(0);
  expect(result.days).toBe(14);
  expect(result.daily.at(0)?.chartDate).toBe("2026-01-01");
  expect(result.daily.at(-1)?.chartDate).toBe("2026-01-14");
  expect(result.singlePlatformTracks).toBeGreaterThan(0);
  expect(result.dualPlatformTracks).toBeGreaterThan(0);
  expect(result.metrics.localQuotaDeferrals).toBeGreaterThan(0);
  expect(result.metrics.recoveredAfterRetry).toBeGreaterThan(0);
  expect(result.metrics.providerRateLimits).toBe(14);
  expect(result.metrics.expiredWindows).toBe(1);
  expect(result.metrics.zeroGains).toBeGreaterThan(0);
  expect(result.metrics.beyondSafeInteger).toBe(13);
  expect(result.metrics.regressionsForReview).toBeGreaterThan(0);
  expect(result.terminalOutcomes.hidden_count).toBe(14);
  expect(result.terminalOutcomes.unavailable_count).toBe(14);
  expect(result.terminalOutcomes.stale_observation).toBe(14);
  expect(
    Object.values(result.terminalOutcomes).reduce(
      (sum, count) => sum + count,
      0,
    ),
  ).toBe(result.expectedCounters);
});
