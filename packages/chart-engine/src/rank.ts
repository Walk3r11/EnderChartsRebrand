import { historyFromIndex } from "./history.js";
import {
  compareIds,
  dateTimestamp,
  indexDailyHistory,
  millisecondsPerDay,
  subjects,
} from "./shared.js";
import type {
  ChartCoverage,
  ChartKey,
  ChartResult,
  CoverageDimension,
  DailyResult,
  HistoricalEdition,
  MetricReason,
  MissingCoverage,
  MissingSignificance,
  ProvisionalCoveragePolicy,
  RankChartInput,
  RankedEntry,
  SignificanceReason,
  SubjectMetric,
} from "./types.js";

const rankLimit = { "ender-hot-100": 100, "ender-200": 200 } satisfies Record<
  ChartKey,
  number
>;
const comparisonDays = 7;
const blockingReasons = new Set<MetricReason>([
  "invalid-observation",
  "negative-delta",
  "stream-count-overflow",
]);

interface RankHistory {
  peak: number;
  days: number;
  numberOnes: number;
}

interface RecentGains {
  known: bigint;
  verifiedDays: number;
  score: bigint | null;
}

function authoritativeHistory(
  chart: ChartKey,
  date: string,
  editions: readonly HistoricalEdition[],
): HistoricalEdition[] {
  const previous = editions
    .filter((edition) => edition.chart === chart && edition.date < date)
    .filter(
      (edition) =>
        edition.status === "finalized" || edition.status === "corrected",
    )
    .sort((first, second) => compareIds(first.date, second.date));
  const seenDates = new Set<string>();

  for (const edition of previous) {
    dateTimestamp(edition.date);
    if (seenDates.has(edition.date)) {
      throw new Error("Expected one authoritative chart revision per date");
    }
    seenDates.add(edition.date);

    const ids = new Set<string>();
    const ranks = new Set<number>();
    for (const { subjectId, rank } of edition.entries) {
      if (
        !Number.isInteger(rank) ||
        rank < 1 ||
        rank > rankLimit[chart] ||
        ranks.has(rank) ||
        ids.has(subjectId)
      ) {
        throw new Error(
          "Authoritative edition contains an invalid or duplicate rank",
        );
      }
      ranks.add(rank);
      ids.add(subjectId);
    }
  }

  return previous;
}

function tallyHistory(
  editions: readonly HistoricalEdition[],
): Map<string, RankHistory> {
  const history = new Map<string, RankHistory>();
  for (const edition of editions) {
    for (const { subjectId, rank } of edition.entries) {
      const prior = history.get(subjectId);
      history.set(subjectId, {
        peak: Math.min(prior?.peak ?? rank, rank),
        days: (prior?.days ?? 0) + 1,
        numberOnes: (prior?.numberOnes ?? 0) + Number(rank === 1),
      });
    }
  }
  return history;
}

function precedingDailyResults(
  date: string,
  history: ReadonlyMap<string, DailyResult>,
): DailyResult[] {
  const dateMs = dateTimestamp(date);
  const previous: DailyResult[] = [];
  for (let offset = 1; offset <= comparisonDays; offset++) {
    const earlier = new Date(dateMs - offset * millisecondsPerDay)
      .toISOString()
      .slice(0, 10);
    const daily = history.get(earlier);
    if (daily) previous.push(daily);
  }
  return previous;
}

function comparableGains(
  chart: ChartKey,
  subject: SubjectMetric,
  previous: readonly DailyResult[],
): RecentGains {
  let known = 0n;
  let verifiedDays = 0;
  if (subject.scopeKey !== null) {
    for (const day of previous) {
      const metric = subjects(day, chart).get(subject.id);
      if (
        metric?.status !== "verified" ||
        metric.scopeKey !== subject.scopeKey ||
        metric.combined === null
      ) {
        continue;
      }
      known += metric.combined;
      verifiedDays++;
    }
  }
  return {
    known,
    verifiedDays,
    score: verifiedDays === comparisonDays ? known : null,
  };
}

function validatePolicy(policy: ProvisionalCoveragePolicy): void {
  const thresholds = [
    policy.recordingsBasisPoints,
    policy.tracksBasisPoints,
    policy.releasesBasisPoints,
  ];
  if (
    thresholds.some(
      (value) => !Number.isInteger(value) || value < 0 || value > 10_000,
    ) ||
    !Number.isSafeInteger(policy.priorRankAtMost) ||
    policy.priorRankAtMost < 0 ||
    typeof policy.sevenDayStreamsAtLeast !== "bigint" ||
    policy.sevenDayStreamsAtLeast < 0n
  ) {
    throw new Error("Invalid provisional coverage policy");
  }
}

function meets(dimension: CoverageDimension, basisPoints: number): boolean {
  return dimension.verified * 10_000 >= dimension.expected * basisPoints;
}

function identifySignificance(
  missing: MissingCoverage,
  priorRank: number | null,
  recent: RecentGains,
  policy: ProvisionalCoveragePolicy | undefined,
): MissingSignificance | null {
  const reasons: SignificanceReason[] = [];
  if (policy && priorRank !== null && priorRank <= policy.priorRankAtMost) {
    reasons.push("prior-rank");
  }
  if (
    policy &&
    recent.verifiedDays > 0 &&
    recent.known >= policy.sevenDayStreamsAtLeast
  ) {
    reasons.push("recent-gains");
  }
  if (recent.score === null) reasons.push("unknown-impact");
  if (reasons.length === 0) return null;
  return {
    subjectId: missing.id,
    reasons,
    previousRank: priorRank,
    knownSevenDayStreams: recent.verifiedDays > 0 ? recent.known : null,
    verifiedDays: recent.verifiedDays,
  };
}

function findBlockingAnomalies(
  chart: ChartKey,
  daily: DailyResult,
): MissingCoverage[] {
  const blocking = new Map<string, Set<MetricReason>>();
  const metrics = [
    ...daily.tracks.values(),
    ...[...daily.tracks.values()].flatMap((track) => track.recordings),
    ...(chart === "ender-200" ? daily.releases.values() : []),
  ];

  for (const { id, reasons } of metrics) {
    const reportable = reasons.filter((reason) => blockingReasons.has(reason));
    if (reportable.length === 0) continue;
    const recorded = blocking.get(id) ?? new Set<MetricReason>();
    for (const reason of reportable) recorded.add(reason);
    blocking.set(id, recorded);
  }

  return [...blocking.entries()]
    .sort(([a], [b]) => compareIds(a, b))
    .map(([id, reasons]) => ({ id, reasons: [...reasons].sort(compareIds) }));
}

function descending(first: bigint, second: bigint): number {
  if (first === second) return 0;
  return first > second ? -1 : 1;
}

function descendingScore(first: bigint | null, second: bigint | null): number {
  if (first === null) return second === null ? 0 : 1;
  if (second === null) return -1;
  return descending(first, second);
}

export function rankChart(input: RankChartInput): ChartResult {
  const { chart, daily, provisionalPolicy } = input;
  if (provisionalPolicy) validatePolicy(provisionalPolicy);
  const byDate = indexDailyHistory(daily.date, input.dailyHistory ?? []);
  byDate.set(daily.date, daily);

  const previous = authoritativeHistory(
    chart,
    daily.date,
    input.editions ?? [],
  );
  const latest = previous.at(-1);
  const priorRanks = new Map(
    latest?.entries.map(({ subjectId, rank }) => [subjectId, rank]),
  );
  const history = tallyHistory(previous);
  const recent = precedingDailyResults(daily.date, byDate);
  const metrics = subjects(daily, chart);
  const coverageDimension =
    chart === "ender-hot-100" ? daily.coverage.tracks : daily.coverage.releases;
  const significance: MissingSignificance[] = [];
  for (const missing of coverageDimension.missing) {
    const metric = metrics.get(missing.id);
    const comparable =
      metric === undefined
        ? { known: 0n, verifiedDays: 0, score: null }
        : comparableGains(chart, metric, recent);
    const result = identifySignificance(
      missing,
      priorRanks.get(missing.id) ?? null,
      comparable,
      provisionalPolicy,
    );
    if (result) significance.push(result);
  }

  const blockingAnomalies = findBlockingAnomalies(chart, daily);
  const { recordings, tracks, releases } = daily.coverage;
  const hasReleaseCoverage = chart === "ender-200";
  const coverage: ChartCoverage = {
    ...daily.coverage,
    significance,
    blockingAnomalies,
    provisionalThresholdsMet: provisionalPolicy
      ? meets(recordings, provisionalPolicy.recordingsBasisPoints) &&
        meets(tracks, provisionalPolicy.tracksBasisPoints) &&
        (!hasReleaseCoverage ||
          meets(releases, provisionalPolicy.releasesBasisPoints))
      : null,
  };
  const hasFullCoverage =
    meets(recordings, 10_000) &&
    meets(tracks, 10_000) &&
    (!hasReleaseCoverage || meets(releases, 10_000));
  let status: ChartResult["status"] = "incomplete";
  if (blockingAnomalies.length === 0) {
    if (hasFullCoverage) status = "finalizable";
    else if (coverage.provisionalThresholdsMet && significance.length === 0)
      status = "provisional";
  }

  const eligible = [...metrics.values()].flatMap((metric) => {
    if (
      metric.status !== "verified" ||
      metric.combined === null ||
      metric.combined <= 0n
    )
      return [];
    return [
      {
        metric,
        combined: metric.combined,
        priorRank: priorRanks.get(metric.id) ?? null,
        recent: comparableGains(chart, metric, recent),
      },
    ];
  });
  eligible.sort((first, second) => {
    const streams = descending(first.combined, second.combined);
    if (streams !== 0) return streams;

    const firstRank = first.priorRank ?? Number.POSITIVE_INFINITY;
    const secondRank = second.priorRank ?? Number.POSITIVE_INFINITY;
    if (firstRank !== secondRank) return firstRank < secondRank ? -1 : 1;

    return (
      descendingScore(first.recent.score, second.recent.score) ||
      compareIds(first.metric.id, second.metric.id)
    );
  });

  const entries: RankedEntry[] = eligible
    .slice(0, rankLimit[chart])
    .map((candidate, index) => {
      const rank = index + 1;
      const { metric, combined, priorRank } = candidate;
      const before = history.get(metric.id);
      const includesCurrent = status === "finalizable";
      const subjectHistory = historyFromIndex(
        {
          chart,
          subjectId: metric.id,
          throughDate: daily.date,
        },
        byDate,
      );

      return {
        subjectId: metric.id,
        rank,
        previousRank: priorRank,
        previousRankDate: priorRank === null ? null : (latest?.date ?? null),
        peakRank: includesCurrent
          ? Math.min(before?.peak ?? rank, rank)
          : (before?.peak ?? null),
        rankChange: priorRank === null ? null : priorRank - rank,
        daysOnChart: (before?.days ?? 0) + Number(includesCurrent),
        daysAtNumberOne:
          (before?.numberOnes ?? 0) + Number(includesCurrent && rank === 1),
        debut: before === undefined,
        reentry: before !== undefined && priorRank === null,
        sevenDayStreams: candidate.recent.score,
        spotify: metric.spotify,
        soundcloud: metric.soundcloud,
        combined,
        lifetime: metric.lifetime,
        lifetimeOverflow: metric.lifetimeOverflow,
        gained: subjectHistory.gained,
      };
    });

  return {
    chart,
    date: daily.date,
    status,
    previousEditionDate: latest?.date ?? null,
    coverage,
    entries,
  };
}
