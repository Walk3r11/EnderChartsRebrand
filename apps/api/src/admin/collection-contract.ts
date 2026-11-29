import { applyDecorators } from "@nestjs/common";
import { ApiResponse, type SchemaObject } from "@nestjs/swagger";
import { z } from "zod";
import { date, dateTime, pageQuery, uuid } from "../context.js";

export const providerKey = z.enum(["spotify", "soundcloud", "fixture"]);
export const providerState = z.enum([
  "disabled",
  "paused",
  "enabled",
  "unconfigured",
]);
export const jobStatus = z.enum([
  "scheduled",
  "queued",
  "running",
  "retrying",
  "successful",
  "failed",
  "cancelled",
  "expired",
  "review",
]);
export const jobKind = z.enum(["collect", "prepare"]);
export const jobQuery = pageQuery.extend({
  status: jobStatus.optional(),
  provider: providerKey.optional(),
  date: date.optional(),
  kind: jobKind.optional(),
});

export const confirmation = z.strictObject({ confirmed: z.literal(true) });
export const retryRequest = confirmation
  .extend({
    jobIds: z.array(uuid).min(1).max(20),
  })
  .refine(({ jobIds }) => new Set(jobIds).size === jobIds.length);
export const collectionRequest = confirmation.extend({
  date,
  recordingId: uuid.optional(),
});

export const newSchedule = confirmation.extend({ methodologyVersionId: uuid });
export const sourceQuery = pageQuery.extend({ recordingId: uuid });
export const revokeSource = confirmation.extend({
  reason: z.string().trim().min(1).max(500),
});
export const enrollmentRequest = z.strictObject({
  url: z.string().trim().min(1).max(512),
});
export const enrollment = z.strictObject({
  id: uuid,
  platform: z.enum(["SPOTIFY", "SOUNDCLOUD"]),
  canonicalUrl: z.url(),
  status: z.enum(["scheduled", "active", "blocked", "review"]),
  nextDiscoveryAt: dateTime.nullable(),
  lastDiscoveredAt: dateTime.nullable(),
  issue: z.string().nullable(),
  artistId: uuid.nullable(),
});
export const enrollmentPage = z.strictObject({
  items: z.array(enrollment),
  nextOffset: z.number().int().nonnegative().nullable(),
});

const amount = z.number().int().nonnegative();
const instant = dateTime.nullable();
const chartKey = z.enum(["ender-hot-100", "ender-200"]);
const failureCodes = [
  "provider_paused",
  "schedule_paused",
  "delivery_unavailable",
  "rate_limited",
  "temporary_failure",
  "missing_recording",
  "unavailable_count",
  "hidden_count",
  "permission_denied",
  "stale_observation",
  "invalid_response",
  "authentication_failure",
  "interrupted",
  "generation_unavailable",
  "window_expired",
  "authorization_revoked",
  "provider_unavailable",
  "recording_ineligible",
  "counter_regression",
  "conflict",
  "attempt_limit",
  "authorization_missing",
  "collection_scope_changed",
  "collection_window_expired",
  "duplicate_observation",
  "existing_selection",
  "inactive_recording",
  "incompatible_series",
  "intake_quarantined",
  "intake_rejected",
  "invalid_authorization",
  "invalid_timestamp",
  "missing_selection",
  "negative_delta",
  "next_day_regression",
  "outside_window",
  "private_rights",
  "provider_disabled",
  "unknown_recording",
  "unregistered_date",
] as const;
export const safeFailureCodes = new Set<string>(failureCodes);
const failure = z.enum(failureCodes).nullable();
const attempt = z.strictObject({
  number: amount,
  startedAt: dateTime,
  finishedAt: instant,
  outcome: z.string().nullable(),
  retryAt: instant,
});
const job = z.strictObject({
  id: uuid,
  runId: uuid,
  chartDate: date,
  chartKey: chartKey.nullable(),
  kind: jobKind,
  provider: providerKey.nullable(),
  scope: z
    .strictObject({
      recordingId: uuid,
      trackId: uuid.nullable(),
      title: z.string().nullable(),
      platform: z.enum(["spotify", "soundcloud"]),
    })
    .nullable(),
  status: jobStatus,
  attemptCount: amount,
  windowClosesAt: dateTime,
  scheduledAt: dateTime,
  availableAt: dateTime,
  startedAt: instant,
  finishedAt: instant,
  durationMs: amount.nullable(),
  failureCode: failure,
  observationId: uuid.nullable(),
  observationSlotId: uuid.nullable(),
  metricVersion: z.string().nullable(),
  sourceVersion: z.string().nullable(),
  editionId: uuid.nullable(),
  actions: z.strictObject({ retry: z.boolean(), cancel: z.boolean() }),
});
const dispatch = z.strictObject({
  status: z.enum(["pending", "dispatched", "failed"]),
  attemptCount: amount,
  nextAttemptAt: dateTime,
  dispatchedAt: instant,
  failedAt: instant,
  lastFailureCode: z.literal("dispatch_failed").nullable(),
});
const chartCoverage = z.strictObject({
  expected: amount.nullable(),
  verified: amount.nullable(),
});
const cycle = z.strictObject({
  id: uuid,
  chartDate: date,
  windowOpensAt: dateTime,
  windowClosesAt: dateTime,
  completedAt: instant,
  expected: amount,
  successful: amount,
  pending: amount,
  failed: amount,
  missing: amount,
  stale: amount,
  chartCoverage: z.array(
    z.strictObject({
      chart: chartKey,
      editionId: uuid,
      state: z.enum(["draft", "incomplete", "provisional"]),
      recordings: chartCoverage,
      tracks: chartCoverage,
      releases: chartCoverage,
      blockingAnomalies: amount,
    }),
  ),
  platformCoverage: z.array(
    z.strictObject({
      platform: z.enum(["spotify", "soundcloud"]),
      expected: amount,
      successful: amount,
      missing: amount,
      stale: amount,
      coveragePercent: z.number().min(0).max(100),
    }),
  ),
  coveragePercent: z.number().min(0).max(100).nullable(),
});
const sourceAuthorization = z.strictObject({
  id: uuid,
  recordingId: uuid,
  source: z.enum(["spotify", "soundcloud", "manual"]),
  validFrom: dateTime,
  validUntil: instant,
  revokedAt: instant,
});
const scheduleOption = z.strictObject({
  id: uuid,
  calendar: z.string(),
  methodologyVersion: amount,
});
const provider = z.strictObject({
  key: providerKey,
  status: providerState,
  authorizationReady: z.boolean(),
  credentialsConfigured: z.boolean(),
  activeRecordings: amount,
  lastSuccessAt: instant,
  lastFailureCode: failure,
  requests24h: amount,
  rateLimits24h: amount,
  requestsPerMinute: amount,
  concurrency: amount,
  maxAttempts: amount,
  backoffUntil: instant,
});

export const collectionResponses = {
  overview: z.strictObject({
    dataset: z.enum(["authorized", "fixture"]),
    current: cycle.nullable(),
    upcoming: cycle.nullable(),
    schedules: z.array(
      z.strictObject({
        id: uuid,
        enabled: z.boolean(),
        calendar: z.string(),
        methodologyVersion: amount,
      }),
    ),
    scheduleOptions: z.array(scheduleOption),
    providers: z.array(provider),
    metrics: z.strictObject({
      queueDepth: amount,
      oldestPendingAt: instant,
      schedulingLagMs: amount.nullable(),
      attempts24h: amount,
      retries24h: amount,
      successful24h: amount,
      failed24h: amount,
      collectionDurationMs: amount.nullable(),
      outboxPending: amount,
      outboxFailed: amount,
      outboxOldestAt: instant,
      candidateGenerationDurationMs: amount.nullable(),
      revalidationDelayMs: amount.nullable(),
    }),
    capabilities: z.strictObject({
      manage: z.boolean(),
      manageProviders: z.boolean(),
    }),
  }),
  jobs: z.strictObject({ items: z.array(job), nextOffset: amount.nullable() }),
  job: job.extend({
    attempts: z.array(attempt),
    dispatch: dispatch.nullable(),
  }),
  authorizations: z.strictObject({
    items: z.array(sourceAuthorization),
    nextOffset: amount.nullable(),
  }),
  revoked: z.strictObject({ id: uuid, revokedAt: dateTime }),
  jobIds: z.strictObject({ jobIds: z.array(uuid) }),
  cancelled: z.strictObject({ id: uuid, status: z.literal("cancelled") }),
  provider: z.strictObject({ key: providerKey, status: providerState }),
  schedule: z.strictObject({ id: uuid, enabled: z.boolean() }),
};

export type CollectionOverview = z.output<typeof collectionResponses.overview>;
export type CollectionJob = z.output<typeof job>;
export type CollectionJobQuery = z.output<typeof jobQuery>;
export type CollectionDispatch = z.output<typeof dispatch>;
export type CollectionAttempt = z.output<typeof attempt>;
export type CollectionFailure = z.output<typeof failure>;
export type CollectionAuthorization = z.output<typeof sourceAuthorization>;

export function ApiCollectionResponse(response: z.ZodType) {
  return applyDecorators(
    ApiResponse({
      status: 200,
      description: "Protected collection representation",
      headers: {
        "Cache-Control": {
          schema: { type: "string", example: "private, no-store" },
        },
      },
      schema: z.toJSONSchema(response, {
        target: "openapi-3.0",
        io: "input",
      }) as SchemaObject,
    }),
  );
}
