import {
  createFixtureProvider,
  fixtureMetricVersion,
  type CollectionRequest,
  type RecordingPlatform,
} from "./index.js";
import { planCollectionRetry } from "./policy.js";

const dayMs = 86_400_000;
const minuteMs = 60_000;
const epoch = Date.UTC(2026, 0, 1);
const windowMs = 30 * minuteMs;
const requestQuota = 6;
const maxAttempts = 3;

const tracks = [
  [
    ["large", "SPOTIFY"],
    ["normal", "SOUNDCLOUD"],
  ],
  [["zero", "SPOTIFY"]],
  [["normal", "SOUNDCLOUD"]],
  [
    ["rate", "SPOTIFY"],
    ["transient", "SOUNDCLOUD"],
  ],
  [
    ["stale", "SPOTIFY"],
    ["missing", "SOUNDCLOUD"],
  ],
  [["hidden", "SOUNDCLOUD"]],
  [["denied", "SPOTIFY"]],
  [["unavailable", "SOUNDCLOUD"]],
  [["invalid", "SPOTIFY"]],
  [["regression", "SPOTIFY"]],
] as const satisfies readonly (readonly (readonly [
  string,
  RecordingPlatform,
])[])[];

const simulatedRecordings = tracks.flatMap((recordings, track) =>
  recordings.map(([scenario, platform]) => ({ scenario, platform, track })),
);

type Task = {
  index: number;
  dueAt: number;
  attempt: number;
};

function addCount<T extends string>(
  totals: Partial<Record<T, number>>,
  key: T,
): void {
  totals[key] = (totals[key] ?? 0) + 1;
}

function percentile(
  values: readonly number[],
  fraction: number,
): number | null {
  return (
    values.toSorted((left, right) => left - right)[
      Math.ceil(values.length * fraction) - 1
    ] ?? null
  );
}

/** Offline timing model for the approved UTC policy and the fixture adapter. */
export async function runSimulatedPilot() {
  let simulatedNow = epoch;
  const provider = createFixtureProvider({ now: () => new Date(simulatedNow) });
  const metrics = {
    attempts: 0,
    localQuotaDeferrals: 0,
    providerRateLimits: 0,
    scheduledRetries: 0,
    recoveredAfterRetry: 0,
    availableCounters: 0,
    readableAdjacentPairs: 0,
    zeroGains: 0,
    beyondSafeInteger: 0,
    regressionsForReview: 0,
    expiredWindows: 0,
  };
  const terminalOutcomes: Record<string, number> = {};
  const requestCounts: Partial<Record<RecordingPlatform, number>> = {};
  const eligibilityLag: number[] = [];
  const virtualLatencies: number[] = [];
  const daily = [];
  const previous = new Map<number, { count: bigint; day: number }>();

  for (let day = 0; day < 14; day++) {
    const date = new Date(epoch + day * dayMs).toISOString().slice(0, 10);
    const opening = epoch + (day + 1) * dayMs;
    const closing = opening + windowMs;
    simulatedNow = opening;
    let quotaWindow = opening;
    let used = 0;
    let succeeded = 0;
    const readyTracks = new Map<number, number>();
    const backlog: Task[] = simulatedRecordings.map((recording, index) => ({
      index,
      // Simulate a missed window with one otherwise viable recording.
      dueAt:
        day === 4 && recording.scenario === "large"
          ? closing
          : opening + index * 101,
      attempt: 1,
    }));

    while (backlog.length > 0) {
      backlog.sort(
        (left, right) => left.dueAt - right.dueAt || left.index - right.index,
      );
      const task = backlog.shift()!;
      const recording = simulatedRecordings[task.index]!;
      const requestAt = Math.max(task.dueAt, simulatedNow);
      if (requestAt >= closing) {
        metrics.expiredWindows++;
        addCount(terminalOutcomes, "window_expired");
        continue;
      }
      const window = Math.floor(requestAt / minuteMs) * minuteMs;
      if (window > quotaWindow) {
        quotaWindow = window;
        used = 0;
      }
      if (used >= requestQuota) {
        metrics.localQuotaDeferrals++;
        backlog.push({ ...task, dueAt: quotaWindow + minuteMs });
        continue;
      }
      used++;
      metrics.attempts++;
      addCount(requestCounts, recording.platform);
      const latency =
        80 + ((task.index * 17 + day * 31 + task.attempt * 41) % 220);
      virtualLatencies.push(latency);
      simulatedNow = requestAt + latency;
      if (task.attempt === 1) eligibilityLag.push(requestAt - opening);
      const recordingId = `00000000-0000-4000-8000-${String(task.index + 1).padStart(12, "0")}`;
      const request: CollectionRequest = {
        recordingId,
        platform: recording.platform,
        externalId: `phase7-${recording.scenario}-${task.index + 1}`,
        chartDate: date,
        authorizationId: "00000000-0000-4000-8000-999999999999",
        seriesKey: fixtureMetricVersion,
        windowOpensAt: new Date(opening),
        windowClosesAt: new Date(closing),
        deadlineAt: new Date(Math.min(closing, requestAt + 5_000)),
        attempt: task.attempt,
        signal: new AbortController().signal,
      };
      const outcome = await provider.collect(request);
      if (outcome.status === "success") {
        succeeded++;
        metrics.availableCounters++;
        if (task.attempt > 1) metrics.recoveredAfterRetry++;
        const count = BigInt(outcome.count);
        if (count > BigInt(Number.MAX_SAFE_INTEGER))
          metrics.beyondSafeInteger++;
        const prior = previous.get(task.index);
        if (prior?.day === day - 1 && count < prior.count) {
          metrics.regressionsForReview++;
          addCount(terminalOutcomes, "regression_for_review");
          continue;
        }
        if (prior?.day === day - 1) {
          metrics.readableAdjacentPairs++;
          if (count === prior.count) metrics.zeroGains++;
          readyTracks.set(
            recording.track,
            (readyTracks.get(recording.track) ?? 0) + 1,
          );
        }
        previous.set(task.index, { count, day });
        addCount(terminalOutcomes, "success");
        continue;
      }
      if (outcome.status === "rate_limited") metrics.providerRateLimits++;
      const retry = planCollectionRetry({
        outcome,
        now: new Date(simulatedNow),
        attempt: task.attempt,
        maxAttempts,
        windowClosesAt: new Date(closing),
        random: () => 0.5,
      });
      if (retry.status === "retrying") {
        metrics.scheduledRetries++;
        backlog.push({
          ...task,
          dueAt: retry.availableAt.valueOf(),
          attempt: task.attempt + 1,
        });
      } else {
        if (retry.status === "expired") metrics.expiredWindows++;
        addCount(terminalOutcomes, retry.failureCode);
      }
    }
    daily.push({
      chartDate: date,
      availableCounters: succeeded,
      tracksWithAdjacentReadings: tracks.filter(
        (recordings, index) => readyTracks.get(index) === recordings.length,
      ).length,
    });
  }

  return {
    evidence: "offline_fixture_simulation",
    timeZone: "UTC",
    days: daily.length,
    tracks: tracks.length,
    singlePlatformTracks: tracks.filter((recordings) => recordings.length === 1)
      .length,
    dualPlatformTracks: tracks.filter((recordings) => recordings.length === 2)
      .length,
    recordings: simulatedRecordings.length,
    expectedCounters: daily.length * simulatedRecordings.length,
    configuredVirtualRequestsPerMinute: requestQuota,
    requestCountsByRecordingPlatform: requestCounts,
    metrics,
    terminalOutcomes,
    virtualRequestLatencyMs: {
      p50: percentile(virtualLatencies, 0.5),
      p95: percentile(virtualLatencies, 0.95),
    },
    virtualFirstRequestLagMs: {
      p50: percentile(eligibilityLag, 0.5),
      p95: percentile(eligibilityLag, 0.95),
    },
    externalProviderRequests: 0,
    daily,
  };
}
