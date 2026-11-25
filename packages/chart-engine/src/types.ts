export type Platform = "spotify" | "soundcloud";
export type ChartKey = "ender-hot-100" | "ender-200";

export interface Observation {
  id: string;
  count: bigint;
  series: string;
}

export interface RecordingInput {
  id: string;
  platform: Platform;
  baseline: boolean;
  previous: Observation | null;
  current: Observation | null;
}

export interface TrackInput {
  id: string;
  releaseFamilyId: string | null;
  recordings: readonly RecordingInput[];
}

export interface DailyInput {
  date: string;
  tracks: readonly TrackInput[];
  unresolvedReleaseAssignments?: readonly {
    trackId: string;
    familyId: string;
  }[];
}

export type MetricStatus =
  "verified" | "baseline" | "incomplete" | "inapplicable" | "anomaly";

export type MetricReason =
  | "baseline-transition"
  | "no-enrolled-recordings"
  | "missing-current"
  | "missing-previous"
  | "incompatible-series"
  | "invalid-observation"
  | "negative-delta"
  | "stream-count-overflow"
  | "unresolved-release-attribution";

export interface StreamCounts {
  spotify: bigint | null;
  soundcloud: bigint | null;
  combined: bigint | null;
}

export interface RecordingMetric {
  id: string;
  platform: Platform;
  status: MetricStatus;
  expected: boolean;
  streams: bigint | null;
  lifetime: bigint | null;
  series: string | null;
  signedDelta: bigint | null;
  previousObservationId: string | null;
  currentObservationId: string | null;
  reasons: readonly MetricReason[];
}

export interface SubjectMetric extends StreamCounts {
  id: string;
  status: MetricStatus;
  scopeKey: string | null;
  lifetime: StreamCounts;
  lifetimeOverflow: readonly (keyof StreamCounts)[];
  reasons: readonly MetricReason[];
  recordings: readonly RecordingMetric[];
}

export interface TrackMetric extends SubjectMetric {
  releaseFamilyId: string | null;
}

export interface ReleaseMetric extends SubjectMetric {
  trackIds: readonly string[];
}

export interface MissingCoverage {
  id: string;
  reasons: readonly MetricReason[];
}

export interface CoverageDimension {
  expected: number;
  verified: number;
  missing: readonly MissingCoverage[];
}

export interface DailyCoverage {
  recordings: CoverageDimension;
  tracks: CoverageDimension;
  releases: CoverageDimension;
}

export interface DailyResult {
  date: string;
  tracks: ReadonlyMap<string, TrackMetric>;
  releases: ReadonlyMap<string, ReleaseMetric>;
  coverage: DailyCoverage;
}

export interface HistoricalEdition {
  chart: ChartKey;
  date: string;
  status: "finalized" | "corrected" | "provisional" | "incomplete";
  entries: readonly { subjectId: string; rank: number }[];
}

export interface ProvisionalCoveragePolicy {
  recordingsBasisPoints: number;
  tracksBasisPoints: number;
  releasesBasisPoints: number;
  priorRankAtMost: number;
  sevenDayStreamsAtLeast: bigint;
}

export interface RankChartInput {
  chart: ChartKey;
  daily: DailyResult;
  dailyHistory?: readonly DailyResult[];
  editions?: readonly HistoricalEdition[];
  provisionalPolicy?: ProvisionalCoveragePolicy;
}

export type SignificanceReason =
  "prior-rank" | "recent-gains" | "unknown-impact";

export interface MissingSignificance {
  subjectId: string;
  reasons: readonly SignificanceReason[];
  previousRank: number | null;
  knownSevenDayStreams: bigint | null;
  verifiedDays: number;
}

export interface ChartCoverage extends DailyCoverage {
  significance: readonly MissingSignificance[];
  blockingAnomalies: readonly MissingCoverage[];
  provisionalThresholdsMet: boolean | null;
}

export interface RankedEntry extends StreamCounts {
  subjectId: string;
  rank: number;
  previousRank: number | null;
  previousRankDate: string | null;
  peakRank: number | null;
  rankChange: number | null;
  daysOnChart: number;
  daysAtNumberOne: number;
  debut: boolean;
  reentry: boolean;
  sevenDayStreams: bigint | null;
  lifetime: StreamCounts;
  lifetimeOverflow: readonly (keyof StreamCounts)[];
  gained: StreamCounts;
}

export interface ChartResult {
  chart: ChartKey;
  date: string;
  status: "finalizable" | "provisional" | "incomplete";
  previousEditionDate: string | null;
  coverage: ChartCoverage;
  entries: readonly RankedEntry[];
}

export interface HistoryInput {
  chart: ChartKey;
  subjectId: string;
  throughDate: string;
  dailyHistory: readonly DailyResult[];
}

export interface SubjectHistory {
  chart: ChartKey;
  subjectId: string;
  throughDate: string;
  lifetimeDate: string | null;
  lifetime: StreamCounts;
  lifetimeOverflow: readonly (keyof StreamCounts)[];
  gained: StreamCounts;
  coverage: {
    firstDate: string | null;
    lastDate: string | null;
    calendarDays: number;
    availableDays: number;
    spotifyVerifiedDays: number;
    soundcloudVerifiedDays: number;
    combinedVerifiedDays: number;
  };
}
