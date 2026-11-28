import { Prisma, type DatabaseClient } from "@endercharts/database";
import type {
  CollectionAttempt,
  CollectionDispatch,
  CollectionFailure,
  CollectionJob,
  CollectionJobQuery,
  CollectionOverview,
} from "./collection-contract.js";
import { safeFailureCodes } from "./collection-contract.js";

type QueryDb = Pick<DatabaseClient, "$queryRaw">;
type JobRecord = Omit<CollectionJob, "failureCode"> & {
  failureCode: string | null;
};
type OverviewRecord = Omit<
  CollectionOverview,
  "dataset" | "capabilities" | "providers"
> & {
  providers: (Omit<
    CollectionOverview["providers"][number],
    "lastFailureCode"
  > & {
    lastFailureCode: string | null;
  })[];
};

export const recoverableFailureCodes = [
  "delivery_unavailable",
  "temporary_failure",
  "rate_limited",
  "interrupted",
  "generation_unavailable",
];
const retryFailures = Prisma.join(recoverableFailureCodes);

// Shared by the UI affordances and both write paths. The worker independently
// checks eligibility and authority before opening a lease or accepting evidence.
export const fixtureCollectionEligible = Prisma.sql`
  job.kind = 'collect' AND job.provider_key = 'fixture'
  AND schedule.enabled AND provider.status = 'enabled'
  AND run.window_opens_at <= statement_timestamp()
  AND GREATEST(statement_timestamp(), provider.backoff_until) < run.window_closes_at
  AND job.attempt_count < provider.max_attempts
  AND EXISTS (
    SELECT 1 FROM source_authorization_versions rights
    WHERE rights.id = job.authorization_id
      AND rights.recording_id = job.recording_id
      AND rights.source = 'manual'
      AND rights.may_publish
      AND rights.valid_from <= statement_timestamp()
      AND (rights.valid_until IS NULL OR rights.valid_until > statement_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM collection_source_revocations revocation
        WHERE revocation.authorization_id = rights.id
      )
  )
`;
export const eligibleRetry = Prisma.sql`
  job.status = 'failed' AND job.failure_code IN (${retryFailures})
  AND ( ${fixtureCollectionEligible} OR (job.kind = 'prepare' AND job.attempt_count < 3) )
`;
export const eligibleCancel = Prisma.sql`
  job.status IN ('scheduled', 'queued', 'retrying')
`;

export function sanitizeFailure(code: string | null): CollectionFailure {
  return code !== null && safeFailureCodes.has(code)
    ? (code as CollectionFailure)
    : null;
}

export function settleJob(job: JobRecord): CollectionJob {
  return { ...job, failureCode: sanitizeFailure(job.failureCode) };
}

export async function collectionJobs(
  db: QueryDb,
  {
    enabled,
    id = null,
    status,
    provider,
    date,
    kind,
    offset = 0,
    limit = 20,
  }: CollectionJobQuery & { enabled: boolean; id?: string | null },
): Promise<CollectionJob[]> {
  const rows = await db.$queryRaw<{ result: JobRecord }[]>`
    SELECT jsonb_build_object(
      'id', job.id, 'runId', run.id, 'chartDate', to_char(run.chart_date, 'YYYY-MM-DD'),
      'chartKey', job.chart_key, 'kind', job.kind, 'provider', job.provider_key,
      'scope', CASE WHEN recording.id IS NULL THEN NULL ELSE jsonb_build_object(
        'recordingId', recording.id, 'trackId', scope."trackId", 'title', scope.title,
        'platform', recording.platform
      ) END,
      'status', job.status, 'attemptCount', job.attempt_count,
      'windowClosesAt', run.window_closes_at, 'scheduledAt', job.scheduled_at,
      'availableAt', job.available_at, 'startedAt', job.started_at, 'finishedAt', job.finished_at,
      'durationMs', floor(greatest(EXTRACT(epoch FROM (job.finished_at - job.started_at)) * 1000, 0))
        * CASE WHEN job.finished_at IS NULL OR job.started_at IS NULL THEN NULL ELSE 1 END,
      'failureCode', job.failure_code, 'observationId', job.observation_id, 'editionId', job.edition_id,
      'observationSlotId', snapshot.slot_id, 'metricVersion', job.metric_version, 'sourceVersion', job.source_version,
      'actions', jsonb_build_object(
        'retry', ${enabled} AND (${eligibleRetry}),
        'cancel', ${enabled} AND (${eligibleCancel})
      )
    ) AS result
    FROM collection_jobs job
    JOIN collection_runs run ON run.id = job.run_id
    JOIN collection_schedules schedule ON schedule.id = run.schedule_id
    LEFT JOIN collection_providers provider ON provider.key = job.provider_key
    LEFT JOIN platform_recordings recording ON recording.id = job.recording_id
    LEFT JOIN stream_snapshots snapshot ON snapshot.id = job.observation_id
    LEFT JOIN LATERAL (
      SELECT track.id AS "trackId", track.title
      FROM track_recording_assignments assignment JOIN tracks track ON track.id = assignment.track_id
      WHERE assignment.recording_id = job.recording_id AND assignment.is_primary
        AND run.chart_date <@ daterange(assignment.effective_from, assignment.effective_until, '[)')
      ORDER BY assignment.effective_from DESC, assignment.id LIMIT 1
    ) scope ON true
    WHERE (${id}::uuid IS NULL OR job.id = ${id}::uuid)
      AND (${status ?? null}::text IS NULL OR job.status = ${status ?? null})
      AND (${provider ?? null}::text IS NULL OR job.provider_key = ${provider ?? null})
      AND (${kind ?? null}::text IS NULL OR job.kind = ${kind ?? null})
      AND (${date ?? null}::date IS NULL OR run.chart_date = ${date ?? null}::date)
    ORDER BY job.scheduled_at DESC, job.id DESC
    LIMIT ${limit + 1} OFFSET ${offset}
  `;
  return rows.map(({ result }) => settleJob(result));
}

export async function collectionAttempts(db: QueryDb, id: string) {
  const rows = await db.$queryRaw<{ result: CollectionAttempt }[]>`
    SELECT jsonb_build_object(
      'number', number, 'startedAt', started_at, 'finishedAt', finished_at,
      'outcome', outcome, 'retryAt', retry_at
    ) AS result FROM collection_attempts
    WHERE job_id = ${id}::uuid
    ORDER BY number DESC LIMIT 20
  `;
  return rows.map(({ result }) => ({
    ...result,
    outcome:
      result.outcome === "successful" || result.outcome === "success"
        ? result.outcome
        : sanitizeFailure(result.outcome),
  }));
}

export async function collectionDispatch(db: QueryDb, id: string) {
  const [row] = await db.$queryRaw<{ result: CollectionDispatch }[]>`
    SELECT jsonb_build_object(
      'status', CASE WHEN failed_at IS NOT NULL THEN 'failed'
        WHEN dispatched_at IS NOT NULL THEN 'dispatched' ELSE 'pending' END,
      'attemptCount', attempt_count, 'nextAttemptAt', next_attempt_at,
      'dispatchedAt', dispatched_at, 'failedAt', failed_at,
      'lastFailureCode', CASE WHEN last_failure_code IS NOT NULL THEN 'dispatch_failed' ELSE NULL END
    ) AS result FROM collection_outbox WHERE event_key = ${"job:" + id}
  `;
  return row?.result ?? null;
}

export async function collectionOverview(
  db: QueryDb,
  dataset: CollectionOverview["dataset"],
): Promise<Omit<CollectionOverview, "dataset" | "capabilities">> {
  const [overview] = await db.$queryRaw<OverviewRecord[]>`
    WITH focus AS (
      (SELECT 'current' AS label, run.* FROM collection_runs run
        WHERE window_opens_at <= statement_timestamp()
        ORDER BY window_opens_at DESC, id DESC LIMIT 1)
      UNION ALL
      (SELECT 'upcoming' AS label, run.* FROM collection_runs run
        WHERE window_opens_at > statement_timestamp()
        ORDER BY window_opens_at, id LIMIT 1)
    ), totals AS (
      SELECT focus.id,
        count(job.id)::int AS expected,
        count(*) FILTER (WHERE job.status = 'successful')::int AS successful,
        count(*) FILTER (WHERE job.status IN ('scheduled','queued','running','retrying'))::int AS pending,
        count(*) FILTER (WHERE job.status IN ('failed','cancelled','expired','review'))::int AS failed,
        count(*) FILTER (WHERE job.failure_code IN ('missing_recording','hidden_count','unavailable_count'))::int AS missing,
        count(*) FILTER (WHERE job.failure_code = 'stale_observation')::int AS stale
      FROM focus LEFT JOIN collection_jobs job ON job.run_id = focus.id AND job.kind = 'collect'
      GROUP BY focus.id
    ), platform_totals AS (
      SELECT focus.id, recording.platform, count(*)::int AS expected,
        count(*) FILTER (WHERE job.status = 'successful')::int AS successful,
        count(*) FILTER (WHERE job.failure_code IN ('missing_recording','hidden_count','unavailable_count'))::int AS missing,
        count(*) FILTER (WHERE job.failure_code = 'stale_observation')::int AS stale
      FROM focus JOIN collection_jobs job ON job.run_id = focus.id AND job.kind = 'collect'
      JOIN platform_recordings recording ON recording.id = job.recording_id
      GROUP BY focus.id, recording.platform
    ), cycles AS (
      SELECT focus.label, jsonb_build_object(
        'id', focus.id, 'chartDate', to_char(focus.chart_date, 'YYYY-MM-DD'),
        'windowOpensAt', focus.window_opens_at, 'windowClosesAt', focus.window_closes_at,
        'completedAt', focus.completed_at, 'expected', totals.expected, 'successful', totals.successful,
        'pending', totals.pending, 'failed', totals.failed, 'missing', totals.missing, 'stale', totals.stale,
        'platformCoverage', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'platform', platform, 'expected', expected, 'successful', successful,
            'missing', missing, 'stale', stale, 'coveragePercent', round(100.0 * successful / expected, 1)
          ) ORDER BY platform) FROM platform_totals WHERE id = focus.id
        ), '[]'::jsonb),
        'chartCoverage', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'chart', job.chart_key, 'editionId', edition.id, 'state', edition.state,
            'recordings', jsonb_build_object('expected', edition.coverage #> '{recordings,expected}',
              'verified', edition.coverage #> '{recordings,verified}'),
            'tracks', jsonb_build_object('expected', edition.coverage #> '{tracks,expected}',
              'verified', edition.coverage #> '{tracks,verified}'),
            'releases', jsonb_build_object('expected', edition.coverage #> '{releases,expected}',
              'verified', edition.coverage #> '{releases,verified}'),
            'blockingAnomalies', CASE WHEN jsonb_typeof(edition.coverage -> 'blockingAnomalies') = 'array'
              THEN jsonb_array_length(edition.coverage -> 'blockingAnomalies') ELSE 0 END
          ) ORDER BY job.chart_key) FROM collection_jobs job
          JOIN chart_editions edition ON edition.id = job.edition_id
          WHERE job.run_id = focus.id AND job.kind = 'prepare'
        ), '[]'::jsonb),
        'coveragePercent', round(100.0 * totals.successful / nullif(totals.expected, 0), 1)
      ) AS result FROM focus JOIN totals USING (id)
    ), attempt_metrics AS (
      SELECT job.provider_key,
        count(*)::int AS requests,
        count(*) FILTER (WHERE attempt.outcome = 'rate_limited')::int AS limited,
        count(*) FILTER (WHERE attempt.number > 1)::int AS retries
      FROM collection_attempts attempt JOIN collection_jobs job ON job.id = attempt.job_id
      WHERE attempt.started_at >= statement_timestamp() - interval '24 hours' AND job.kind = 'collect'
      GROUP BY job.provider_key
    ), provider_rows AS (
      SELECT provider.key, jsonb_build_object(
        'key', provider.key, 'status', provider.status,
        'authorizationReady', ${dataset} = 'fixture' AND provider.key = 'fixture' AND EXISTS (
          SELECT 1 FROM source_authorization_versions rights
          JOIN platform_recordings recording ON recording.id = rights.recording_id
          WHERE recording.archived_at IS NULL AND rights.source = 'manual'
            AND rights.may_publish
            AND rights.valid_from <= statement_timestamp()
            AND (rights.valid_until IS NULL OR rights.valid_until > statement_timestamp())
            AND NOT EXISTS (SELECT 1 FROM collection_source_revocations revocation
              WHERE revocation.authorization_id = rights.id)
        ),
        'credentialsConfigured', provider.key = 'fixture' AND ${dataset} = 'fixture',
        'activeRecordings', (SELECT count(DISTINCT job.recording_id)::int
          FROM collection_jobs job JOIN focus ON job.run_id = focus.id AND focus.label = 'current'
          WHERE job.provider_key = provider.key),
        'lastSuccessAt', provider.last_success_at,
        'lastFailureCode', (SELECT job.failure_code FROM collection_jobs job
          WHERE job.provider_key = provider.key AND job.failure_code IS NOT NULL
          ORDER BY job.updated_at DESC, job.id DESC LIMIT 1),
        'requests24h', COALESCE(attempt_metrics.requests, 0), 'rateLimits24h', COALESCE(attempt_metrics.limited, 0),
        'requestsPerMinute', provider.requests_per_minute, 'concurrency', provider.concurrency,
        'maxAttempts', provider.max_attempts, 'backoffUntil', provider.backoff_until
      ) AS result FROM collection_providers provider LEFT JOIN attempt_metrics ON attempt_metrics.provider_key = provider.key
    ), pending AS (
      SELECT count(*)::int AS depth, min(available_at) AS oldest,
        floor(GREATEST(EXTRACT(epoch FROM statement_timestamp() - min(available_at)) * 1000, 0))
          * CASE WHEN count(*) = 0 THEN NULL ELSE 1 END AS lag
      FROM collection_jobs
      WHERE status IN ('scheduled','queued','retrying') AND available_at <= statement_timestamp()
    ), finished AS (
      SELECT count(*) FILTER (WHERE kind = 'collect' AND status = 'successful')::int AS successful,
        count(*) FILTER (WHERE kind = 'collect' AND status IN ('failed','cancelled','expired','review'))::int AS failed,
        floor(avg(EXTRACT(epoch FROM finished_at - started_at) * 1000) FILTER (WHERE kind = 'collect')) AS "collectionMs",
        floor(avg(EXTRACT(epoch FROM finished_at - started_at) * 1000) FILTER (WHERE kind = 'prepare')) AS "candidateMs"
      FROM collection_jobs WHERE finished_at >= statement_timestamp() - interval '24 hours'
    ), outbox AS (
      SELECT count(*) FILTER (WHERE failed_at IS NULL)::int AS count,
        count(*) FILTER (WHERE failed_at IS NOT NULL)::int AS failed,
        min(created_at) FILTER (WHERE failed_at IS NULL) AS oldest FROM (
        SELECT created_at, failed_at FROM collection_outbox WHERE dispatched_at IS NULL
        UNION ALL
        SELECT created_at, failed_at FROM chart_outbox WHERE dispatched_at IS NULL
      ) outstanding
    )
    SELECT (SELECT result FROM cycles WHERE label = 'current') AS current,
      (SELECT result FROM cycles WHERE label = 'upcoming') AS upcoming,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', schedule.id, 'enabled', schedule.enabled,
        'calendar', calendar.key, 'methodologyVersion', methodology.version)
        ORDER BY calendar.key, methodology.version DESC) FROM (
          SELECT * FROM collection_schedules ORDER BY created_at DESC, id LIMIT 20
        ) schedule JOIN chart_calendars calendar ON calendar.id = schedule.calendar_id
        JOIN methodology_versions methodology ON methodology.id = schedule.methodology_version_id), '[]'::jsonb) AS schedules,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'calendar', option.calendar,
        'methodologyVersion', option.version) ORDER BY option.calendar) FROM (
          SELECT chosen.id, calendar.key AS calendar, chosen.version
          FROM chart_calendars calendar
          CROSS JOIN LATERAL (
            SELECT id, version FROM methodology_versions
            WHERE calendar_id = calendar.id AND approved_at <= statement_timestamp()
            ORDER BY version DESC, id LIMIT 1
          ) chosen
          WHERE NOT EXISTS (SELECT 1 FROM collection_schedules WHERE methodology_version_id = chosen.id)
          ORDER BY calendar.key LIMIT 20
        ) option), '[]'::jsonb) AS "scheduleOptions",
      COALESCE((SELECT jsonb_agg(result ORDER BY key) FROM provider_rows), '[]'::jsonb) AS providers,
      jsonb_build_object(
        'queueDepth', pending.depth, 'oldestPendingAt', pending.oldest, 'schedulingLagMs', pending.lag,
        'attempts24h', (SELECT COALESCE(sum(requests), 0) FROM attempt_metrics),
        'retries24h', (SELECT COALESCE(sum(retries), 0) FROM attempt_metrics),
        'successful24h', finished.successful, 'failed24h', finished.failed,
        'collectionDurationMs', finished."collectionMs",
        'outboxPending', outbox.count, 'outboxFailed', outbox.failed, 'outboxOldestAt', outbox.oldest,
        'candidateGenerationDurationMs', finished."candidateMs",
        'revalidationDelayMs', (SELECT floor(avg(EXTRACT(epoch FROM dispatched_at - created_at) * 1000))
          FROM chart_outbox WHERE dispatched_at >= statement_timestamp() - interval '24 hours')
      ) AS metrics
    FROM pending CROSS JOIN finished CROSS JOIN outbox
  `;
  if (!overview) throw new Error("Collection overview was unavailable.");
  return {
    ...overview,
    providers: overview.providers.map((provider) => ({
      ...provider,
      lastFailureCode: sanitizeFailure(provider.lastFailureCode),
    })),
  };
}
