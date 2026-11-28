import { randomUUID } from "node:crypto";
import {
  ChartService,
  createPostgresChartStore,
} from "@endercharts/chart-service";
import type { DatabaseClient, Prisma } from "@endercharts/database";
import type {
  CollectionOutcome,
  StreamingProvider,
} from "@endercharts/streaming-providers";
import { ingestCollectionObservation } from "./collection-ingest.js";
import { planCollectionRetry } from "./collection-policy.js";
import { readyEvent } from "./collection-scheduler.js";

const leaseMs = 45_000;
const requestMs = 5_000;
const quotaWindowMs = 60_000;
const prepareAttempts = 3;
const queuedStatuses = ["scheduled", "queued", "retrying"];

export type CollectionMessage = { version: 1; jobId: string; attempt: number };
type ProcessorOptions = {
  db: DatabaseClient;
  fixture: boolean;
  provider?: StreamingProvider;
  clock: () => Date;
  signal?: AbortSignal;
};
type Claim = {
  id: string;
  kind: string;
  runId: string;
  chartKey: string | null;
  recordingId: string | null;
  authorizationId: string | null;
  providerKey: string | null;
  status: string;
  attemptCount: number;
  availableAt: Date;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  boundaryId: string;
  chartDate: string;
  windowOpensAt: Date;
  windowClosesAt: Date;
  scheduleEnabled: boolean;
};
type Grant = {
  externalId: string;
  platform: "SPOTIFY" | "SOUNDCLOUD";
  seriesKey: string;
};
type Close = {
  status: string;
  failureCode: string | null;
  observationId?: string | null;
  editionId?: string;
  metricVersion?: string;
  sourceVersion?: string;
  retryAt?: Date;
};

export function isCollectionMessage(data: unknown): data is CollectionMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    Object.keys(data).length === 3 &&
    "version" in data &&
    data.version === 1 &&
    "jobId" in data &&
    typeof data.jobId === "string" &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(data.jobId) &&
    "attempt" in data &&
    typeof data.attempt === "number" &&
    Number.isInteger(data.attempt) &&
    data.attempt >= 0 &&
    data.attempt < 100
  );
}

async function lockJob(tx: Prisma.TransactionClient, id: string) {
  const [job] = await tx.$queryRaw<Claim[]>`
    SELECT j.id, j.kind, j.run_id AS "runId", j.chart_key AS "chartKey", j.status,
      j.recording_id AS "recordingId", j.authorization_id AS "authorizationId",
      j.provider_key AS "providerKey", j.attempt_count AS "attemptCount",
      j.available_at AS "availableAt", j.lease_token AS "leaseToken", j.lease_expires_at AS "leaseExpiresAt",
      r.boundary_id AS "boundaryId", r.chart_date::text AS "chartDate",
      r.window_opens_at AS "windowOpensAt", r.window_closes_at AS "windowClosesAt",
      schedule.enabled AS "scheduleEnabled"
    FROM collection_jobs j JOIN collection_runs r ON r.id = j.run_id
    JOIN collection_schedules schedule ON schedule.id = r.schedule_id
    WHERE j.id = ${id}::uuid FOR UPDATE OF j
  `;
  return job;
}

async function readGrant(tx: Prisma.TransactionClient, job: Claim, now: Date) {
  const [grant] = await tx.$queryRaw<Grant[]>`
    SELECT p.external_id AS "externalId", upper(p.platform::text) AS platform, g.series_key AS "seriesKey"
    FROM source_authorization_versions g
    JOIN platform_recordings p ON p.id = g.recording_id AND p.archived_at IS NULL
    WHERE g.id = ${job.authorizationId}::uuid AND p.id = ${job.recordingId}::uuid
      AND g.source = 'manual' AND g.may_publish AND g.series_key = 'fixture.cumulative.v1'
      AND g.valid_from <= ${now.toISOString()}::timestamptz
      AND (g.valid_until IS NULL OR g.valid_until > ${now.toISOString()}::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM collection_source_revocations r WHERE r.authorization_id = g.id)
      AND EXISTS (
        SELECT 1 FROM track_recording_assignments a JOIN tracks t ON t.id = a.track_id
        WHERE a.recording_id = p.id AND a.is_primary AND t.archived_at IS NULL
          AND a.effective_from <= ${job.chartDate}::date
          AND (a.effective_until IS NULL OR a.effective_until > ${job.chartDate}::date)
      )
  `;
  return grant;
}

async function closeAttempt(
  tx: Prisma.TransactionClient,
  job: Claim,
  now: Date,
  outcome: Close,
) {
  await tx.collectionJob.update({
    where: { id: job.id },
    data: {
      status: outcome.status,
      failureCode: outcome.failureCode,
      observationId: outcome.observationId ?? null,
      editionId: outcome.editionId ?? null,
      metricVersion: outcome.metricVersion ?? null,
      sourceVersion: outcome.sourceVersion ?? null,
      finishedAt: outcome.retryAt ? null : now,
      leaseToken: null,
      leaseExpiresAt: null,
      availableAt: outcome.retryAt ?? job.availableAt,
      updatedAt: now,
    },
  });
  if (job.leaseToken) {
    await tx.collectionAttempt.update({
      where: { jobId_number: { jobId: job.id, number: job.attemptCount } },
      data: {
        finishedAt: now,
        outcome: outcome.failureCode ?? outcome.status,
        retryAt: outcome.retryAt ?? null,
      },
    });
  }
  if (outcome.retryAt) await readyEvent(tx, job.id, outcome.retryAt);
  if (outcome.observationId && outcome.status === "successful") {
    await tx.collectionOutbox.upsert({
      where: { eventKey: "observation:" + job.id },
      create: {
        eventKey: "observation:" + job.id,
        kind: "observation.accepted",
        jobId: job.id,
        nextAttemptAt: now,
      },
      update: {},
    });
  }
}

async function defer(
  tx: Prisma.TransactionClient,
  job: Claim,
  time: Date,
  until: Date,
) {
  await tx.collectionJob.update({
    where: { id: job.id },
    data: { status: "retrying", availableAt: until, updatedAt: time },
  });
  await readyEvent(tx, job.id, until);
}

async function claimJob(options: ProcessorOptions, message: CollectionMessage) {
  const { db, fixture, clock } = options;
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(524530003::bigint)`;
    const job = await lockJob(tx, message.jobId);
    const now = clock();
    if (
      !job ||
      !queuedStatuses.includes(job.status) ||
      job.attemptCount !== message.attempt ||
      job.availableAt > now
    )
      return null;
    let grant: Grant | undefined;
    let maxAttempts = prepareAttempts;
    if (job.kind === "collect") {
      if (now >= job.windowClosesAt) {
        await closeAttempt(tx, job, now, {
          status: "expired",
          failureCode: "collection_window_expired",
        });
        return null;
      }
      if (now < job.windowOpensAt) return null;
      if (!job.scheduleEnabled) {
        await defer(
          tx,
          job,
          now,
          new Date(
            Math.min(job.windowClosesAt.valueOf(), now.valueOf() + 30_000),
          ),
        );
        return null;
      }
      if (!fixture || job.providerKey !== "fixture" || !options.provider) {
        await closeAttempt(tx, job, now, {
          status: "failed",
          failureCode: "provider_disabled",
        });
        return null;
      }
      grant = await readGrant(tx, job, now);
      if (!grant) {
        await closeAttempt(tx, job, now, {
          status: "failed",
          failureCode: "authorization_missing",
        });
        return null;
      }
      await tx.$queryRaw`SELECT key FROM collection_providers WHERE key = 'fixture' FOR UPDATE`;
      const provider = await tx.collectionProvider.findUniqueOrThrow({
        where: { key: "fixture" },
      });
      maxAttempts = provider.maxAttempts;
      if (
        provider.status !== "enabled" ||
        (provider.backoffUntil && provider.backoffUntil > now)
      ) {
        const resumeAt =
          provider.status !== "enabled"
            ? new Date(now.valueOf() + 30_000)
            : (provider.backoffUntil ?? now);
        await defer(
          tx,
          job,
          now,
          new Date(Math.min(job.windowClosesAt.valueOf(), resumeAt.valueOf())),
        );
        return null;
      }
      const since = new Date(now.valueOf() - quotaWindowMs);
      const [usage] = await tx.$queryRaw<
        { calls: number; oldest: Date | null; running: number }[]
      >`
        SELECT count(*)::int AS calls, min(a.started_at) AS oldest,
          (SELECT count(*)::int FROM collection_jobs
           WHERE provider_key = 'fixture' AND status = 'running'
             AND lease_expires_at > ${now.toISOString()}::timestamptz) AS running
        FROM collection_attempts a JOIN collection_jobs j ON j.id = a.job_id
        WHERE j.provider_key = 'fixture' AND a.started_at > ${since.toISOString()}::timestamptz
      `;
      if (
        usage &&
        (usage.calls >= provider.requestsPerMinute ||
          usage.running >= provider.concurrency)
      ) {
        const quotaAt =
          usage.calls >= provider.requestsPerMinute && usage.oldest
            ? usage.oldest.valueOf() + quotaWindowMs
            : now.valueOf() + 1_000;
        await defer(
          tx,
          job,
          now,
          new Date(Math.min(job.windowClosesAt.valueOf(), quotaAt)),
        );
        return null;
      }
    }
    if (job.attemptCount >= maxAttempts) {
      await closeAttempt(tx, job, now, {
        status: "failed",
        failureCode: "attempt_limit",
      });
      return null;
    }
    const leaseToken = randomUUID();
    const leaseExpiresAt = new Date(now.valueOf() + leaseMs);
    const number = job.attemptCount + 1;
    await tx.collectionJob.update({
      where: { id: job.id },
      data: {
        status: "running",
        attemptCount: number,
        startedAt: now,
        leaseToken,
        leaseExpiresAt,
        updatedAt: now,
      },
    });
    await tx.collectionAttempt.create({
      data: { jobId: job.id, number, startedAt: now },
    });
    return {
      ...job,
      grant,
      now,
      leaseToken,
      leaseExpiresAt,
      attemptCount: number,
    };
  });
}

function retryFor(
  job: Claim,
  now: Date,
  outcome: Exclude<CollectionOutcome, { status: "success" }>,
  limit: number,
): Close {
  const retry = planCollectionRetry({
    outcome,
    attempt: job.attemptCount,
    maxAttempts: limit,
    now,
    windowClosesAt: job.windowClosesAt,
  });
  if (retry.status === "retrying") {
    return {
      status: "retrying",
      failureCode: outcome.status,
      retryAt: retry.availableAt,
    };
  }
  return { status: retry.status, failureCode: retry.failureCode };
}

async function recordCollection(
  options: ProcessorOptions,
  lease: Claim,
  outcome: CollectionOutcome,
) {
  const { db, clock } = options;
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(524530003::bigint)`;
      const job = await lockJob(tx, lease.id);
      const now = clock();
      if (
        !job ||
        job.status !== "running" ||
        job.leaseToken !== lease.leaseToken ||
        !job.leaseExpiresAt ||
        job.leaseExpiresAt <= now
      )
        return;
      const grant = await readGrant(tx, job, now);
      await tx.$queryRaw`SELECT key FROM collection_providers WHERE key = 'fixture' FOR UPDATE`;
      const provider = await tx.collectionProvider.findUniqueOrThrow({
        where: { key: "fixture" },
      });
      if (now >= job.windowClosesAt) {
        await closeAttempt(tx, job, now, {
          status: "expired",
          failureCode: "collection_window_expired",
        });
        return;
      }
      if (!grant || !job.authorizationId || !job.recordingId) {
        await closeAttempt(tx, job, now, {
          status: "failed",
          failureCode: "authorization_missing",
        });
        return;
      }
      if (!job.scheduleEnabled || provider.status !== "enabled") {
        const retryAt = new Date(
          Math.min(job.windowClosesAt.valueOf(), now.valueOf() + 30_000),
        );
        const retrying =
          retryAt < job.windowClosesAt &&
          job.attemptCount < provider.maxAttempts;
        await closeAttempt(tx, job, now, {
          status: retrying ? "retrying" : "failed",
          failureCode: !job.scheduleEnabled
            ? "schedule_paused"
            : "provider_paused",
          ...(retrying ? { retryAt } : {}),
        });
        return;
      }
      if (outcome.status === "success") {
        const write = await ingestCollectionObservation(
          tx,
          {
            id: job.id,
            recordingId: job.recordingId,
            authorizationId: job.authorizationId,
            seriesKey: grant.seriesKey,
            boundaryId: job.boundaryId,
            chartDate: job.chartDate,
            windowOpensAt: job.windowOpensAt,
            windowClosesAt: job.windowClosesAt,
          },
          outcome,
        );
        await closeAttempt(tx, job, now, {
          ...write,
          failureCode: write.failureCode ?? null,
          metricVersion: outcome.metricVersion ?? null,
          sourceVersion: outcome.sourceVersion ?? null,
        });
        if (write.status === "successful")
          await tx.collectionProvider.update({
            where: { key: "fixture" },
            data: { lastSuccessAt: now, consecutiveAuthFailures: 0 },
          });
        return;
      }
      const retry = retryFor(job, now, outcome, provider.maxAttempts);
      if (outcome.status === "rate_limited") {
        const fallback =
          now.valueOf() +
          Math.max(1_000, Math.min(outcome.retryAfterMs ?? 5_000, 86_400_000));
        const backoffUntil = new Date(
          Math.max(
            provider.backoffUntil?.valueOf() ?? 0,
            retry.retryAt?.valueOf() ?? fallback,
          ),
        );
        await tx.collectionProvider.update({
          where: { key: "fixture" },
          data: { backoffUntil },
        });
      }
      if (
        [
          "authentication_failure",
          "permission_denied",
          "invalid_response",
        ].includes(outcome.status)
      ) {
        const failures = provider.consecutiveAuthFailures + 1;
        await tx.collectionProvider.update({
          where: { key: "fixture" },
          data: {
            consecutiveAuthFailures: failures,
            status: failures >= 3 ? "paused" : provider.status,
          },
        });
      }
      await closeAttempt(tx, job, now, retry);
    },
    { timeout: 10_000 },
  );
}

export function createCollectionProcessor(options: ProcessorOptions) {
  const service = new ChartService(
    createPostgresChartStore(
      options.db,
      options.fixture ? "fixture" : "authorized",
    ),
  );
  return async (message: CollectionMessage) => {
    if (options.signal?.aborted) return;
    const claim = await claimJob(options, message);
    if (!claim) return;
    if (claim.kind === "prepare") {
      let result: Close;
      try {
        if (
          claim.chartKey !== "ender-hot-100" &&
          claim.chartKey !== "ender-200"
        )
          throw new Error("Unknown chart");
        const edition = await service.generate(claim.chartKey, claim.chartDate);
        result = {
          status: "successful",
          failureCode: null,
          editionId: edition.id,
        };
      } catch {
        result = { status: "failed", failureCode: "generation_unavailable" };
        if (claim.attemptCount < prepareAttempts) {
          result.status = "retrying";
          result.retryAt = new Date(
            options.clock().valueOf() + 1000 * 2 ** claim.attemptCount,
          );
        }
      }
      await options.db.$transaction(async (tx) => {
        const job = await lockJob(tx, claim.id);
        const now = options.clock();
        if (
          job?.status === "running" &&
          job.leaseToken === claim.leaseToken &&
          job.leaseExpiresAt &&
          job.leaseExpiresAt > now
        )
          await closeAttempt(tx, job, now, result);
      });
      return;
    }
    const { grant } = claim;
    if (
      !grant ||
      !claim.recordingId ||
      !claim.authorizationId ||
      !options.provider
    )
      return;
    const deadlineMs = Math.max(
      1,
      Math.min(requestMs, claim.windowClosesAt.valueOf() - claim.now.valueOf()),
    );
    const deadline = AbortSignal.timeout(deadlineMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadline])
      : deadline;
    let outcome: CollectionOutcome;
    try {
      signal.throwIfAborted();
      outcome = await options.provider.collect({
        ...grant,
        recordingId: claim.recordingId,
        authorizationId: claim.authorizationId,
        chartDate: claim.chartDate,
        windowOpensAt: claim.windowOpensAt,
        windowClosesAt: claim.windowClosesAt,
        deadlineAt: new Date(claim.now.valueOf() + deadlineMs),
        attempt: claim.attemptCount,
        signal,
      });
      signal.throwIfAborted();
    } catch {
      outcome = { status: "temporary_failure" };
    }
    if (!options.signal?.aborted)
      await recordCollection(options, claim, outcome);
  };
}

export async function recoverInterruptedJobs(
  options: Pick<ProcessorOptions, "db" | "clock">,
) {
  const { db, clock } = options;
  await db.$transaction(async (tx) => {
    const now = clock();
    const instant = now.toISOString();
    const rows = await tx.$queryRaw<{ id: string; maxAttempts: number }[]>`
      SELECT j.id, coalesce(p.max_attempts, ${prepareAttempts}) AS "maxAttempts"
      FROM collection_jobs j JOIN collection_runs r ON r.id = j.run_id
      LEFT JOIN collection_providers p ON p.key = j.provider_key
      WHERE (j.status = 'running' AND j.lease_expires_at <= ${instant}::timestamptz)
         OR (j.kind = 'collect' AND j.status IN ('scheduled','queued','retrying')
           AND r.window_closes_at <= ${instant}::timestamptz)
      ORDER BY j.available_at, j.id LIMIT 32 FOR UPDATE OF j SKIP LOCKED
    `;
    for (const row of rows) {
      const job = await lockJob(tx, row.id);
      if (!job) continue;
      if (job.kind === "collect" && job.windowClosesAt <= now) {
        await closeAttempt(tx, job, now, {
          status: "expired",
          failureCode: "collection_window_expired",
        });
      } else if (job.attemptCount < row.maxAttempts) {
        await closeAttempt(tx, job, now, {
          status: "retrying",
          failureCode: "interrupted",
          retryAt: now,
        });
      } else {
        await closeAttempt(tx, job, now, {
          status: "failed",
          failureCode: "interrupted",
        });
      }
    }
  });
}
