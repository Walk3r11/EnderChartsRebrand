export const collectionApi = "/api/v1/admin/collection";

export const providers = {
  fixture: "Fixture provider",
  spotify: "Spotify",
  soundcloud: "SoundCloud",
} as const;

export const chartNames = {
  "ender-hot-100": "Ender Hot 100",
  "ender-200": "Ender 200",
} as const;

export const kinds = {
  collect: "Collect recording",
  prepare: "Prepare chart candidate",
} as const;

export const statuses = {
  scheduled: "Scheduled",
  queued: "Queued",
  running: "Running",
  retrying: "Retrying",
  successful: "Successful",
  failed: "Failed",
  cancelled: "Cancelled",
  expired: "Expired",
  review: "Needs review",
} as const;

export const providerStatuses = {
  enabled: "Enabled",
  disabled: "Disabled",
  paused: "Paused",
  unconfigured: "Unconfigured",
} as const;

const reasons: Record<string, string> = {
  rate_limited: "The provider limited requests.",
  temporary_failure: "The provider was temporarily unavailable.",
  missing_recording: "The provider could not find the recording.",
  unavailable_count: "The provider returned no cumulative count.",
  hidden_count: "The cumulative count is hidden.",
  permission_denied: "The source did not allow access to the recording.",
  stale_observation: "The observation was outside the collection window.",
  invalid_response: "The provider response failed validation.",
  authentication_failure: "The provider rejected authentication.",
  interrupted: "A worker stopped before finishing the attempt.",
  generation_unavailable: "Chart candidate generation failed.",
  window_expired: "The collection window closed.",
  authorization_revoked: "The recording’s source authorization was revoked.",
  authorization_missing:
    "The recording lacks an applicable source authorization.",
  provider_unavailable: "The recording’s provider is unavailable.",
  provider_disabled: "The provider is disabled.",
  recording_ineligible: "The recording is ineligible for this chart date.",
  counter_regression: "The cumulative count decreased. Review the evidence.",
  conflict: "Existing evidence conflicts with this observation.",
};

export function reasonLabel(reason: string | null | undefined) {
  return reason ? (reasons[reason] ?? "See the attempt details.") : null;
}

export function tone(
  status: string,
): "good" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "successful":
    case "enabled":
      return "good";
    case "failed":
      return "danger";
    case "review":
    case "paused":
    case "retrying":
    case "expired":
      return "warning";
    default:
      return "neutral";
  }
}

export type Cycle = {
  id: string;
  chartDate: string;
  windowOpensAt: string;
  windowClosesAt: string;
  completedAt: string | null;
  expected: number;
  successful: number;
  pending: number;
  failed: number;
  missing: number;
  stale: number;
  coveragePercent: number | null;
  platformCoverage?: {
    platform: "spotify" | "soundcloud";
    expected: number;
    successful: number;
    missing: number;
    stale: number;
    coveragePercent: number | null;
  }[];
  chartCoverage?: {
    chart: keyof typeof chartNames;
    editionId: string;
    state: string;
    recordings: Coverage;
    tracks: Coverage;
    releases: Coverage;
    blockingAnomalies: number;
  }[];
};

type Coverage = { verified: number | null; expected: number | null };

type ScheduleOption = {
  id: string;
  calendar: string;
  methodologyVersion: number;
};

export type Provider = {
  key: keyof typeof providers;
  status: keyof typeof providerStatuses;
  authorizationReady: boolean;
  credentialsConfigured: boolean;
  activeRecordings: number;
  lastSuccessAt: string | null;
  lastFailureCode: string | null;
  requests24h: number;
  rateLimits24h: number;
  requestsPerMinute: number;
  concurrency: number;
  maxAttempts: number;
  backoffUntil: string | null;
};

export type Metrics = {
  queueDepth: number;
  oldestPendingAt: string | null;
  schedulingLagMs: number | null;
  attempts24h: number;
  retries24h: number;
  successful24h: number;
  failed24h: number;
  collectionDurationMs: number | null;
  outboxPending: number;
  outboxFailed?: number;
  outboxOldestAt: string | null;
  candidateGenerationDurationMs: number | null;
  revalidationDelayMs: number | null;
};

export type Overview = {
  dataset: "authorized" | "fixture";
  current: Cycle | null;
  upcoming: Cycle | null;
  schedules: (ScheduleOption & { enabled: boolean })[];
  scheduleOptions: ScheduleOption[];
  providers: Provider[];
  metrics: Metrics;
  capabilities: { manage: boolean; manageProviders: boolean };
};

export type Job = {
  id: string;
  runId: string;
  chartDate: string;
  chartKey: keyof typeof chartNames | null;
  kind: keyof typeof kinds;
  provider: keyof typeof providers | null;
  scope: {
    recordingId: string;
    trackId: string | null;
    title: string | null;
    platform: "spotify" | "soundcloud";
  } | null;
  status: keyof typeof statuses;
  attemptCount: number;
  windowClosesAt: string;
  scheduledAt: string;
  availableAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  failureCode: string | null;
  observationId: string | null;
  observationSlotId?: string | null;
  editionId: string | null;
  metricVersion?: string | null;
  sourceVersion?: string | null;
  actions: { retry: boolean; cancel: boolean };
};

export type JobDetail = Job & {
  attempts: {
    number: number;
    startedAt: string;
    finishedAt: string | null;
    outcome: string | null;
    retryAt: string | null;
  }[];
  dispatch?: {
    status: "pending" | "dispatched" | "failed";
    attemptCount: number;
    nextAttemptAt: string;
    dispatchedAt: string | null;
    failedAt: string | null;
    lastFailureCode: string | null;
  } | null;
};

export type JobPage = { items: Job[]; nextOffset: number | null };

export type Action = {
  path: string;
  title: string;
  description: string;
  submit: string;
  success: string;
  body?: {
    date?: string;
    recordingId?: string;
    methodologyVersionId?: string;
    jobIds?: string[];
  };
};

export type Ask = (action: Action) => void;

export function retryAction(jobIds: string[]): Action {
  const target =
    jobIds.length === 1 ? "this job" : `these ${jobIds.length} jobs`;
  return {
    path: "/jobs/retry",
    title: "Confirm retry",
    description: `Return ${target} to the queue. Eligibility and remaining attempts are checked again on submission.`,
    submit: "Confirm retry",
    success:
      jobIds.length === 1
        ? "Job queued for retry."
        : `${jobIds.length} jobs queued for retry.`,
    body: { jobIds },
  };
}

export function scopeLabel(job: Job) {
  return (
    job.scope?.title ??
    (job.chartKey
      ? chartNames[job.chartKey]
      : job.scope
        ? "Platform recording"
        : "Collection run")
  );
}

export function duration(ms: number | null) {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}
