import type { DatabaseClient } from "@endercharts/database";
import type { CollectionMessage } from "./collection-processor.js";

export const collectionQueue = "collection-v1";
export const collectionJobName = "process";

type Delivery = (data: CollectionMessage) => Promise<void>;
type Pending = {
  id: string;
  kind: string;
  jobId: string | null;
  attemptCount: number;
};
const dispatchAttempts = 10;

/** Re-open aged deliveries from PostgreSQL after queue loss, including Redis restarts. */
export async function reconcileDeliveries(db: DatabaseClient, now: Date) {
  const instant = now.toISOString();
  const aged = new Date(now.valueOf() - 30_000).toISOString();
  await db.$executeRaw`
    WITH pending AS (
      SELECT o.id FROM collection_outbox o JOIN collection_jobs j ON j.id = o.job_id
      WHERE o.kind = 'job.ready' AND o.failed_at IS NULL AND o.dispatched_at <= ${aged}::timestamptz
        AND j.status IN ('scheduled','queued','retrying') AND j.available_at <= ${instant}::timestamptz
      ORDER BY o.dispatched_at LIMIT 32 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE collection_outbox o SET dispatched_at = NULL, attempt_count = 0, next_attempt_at = ${instant}::timestamptz
    FROM pending WHERE o.id = pending.id
  `;
}

export async function dispatchCollectionOutbox(
  db: DatabaseClient,
  now: Date,
  deliver: Delivery,
) {
  const instant = now.toISOString();
  const lease = new Date(now.valueOf() + 15_000);
  const events = await db.$queryRaw<Pending[]>`
    WITH ready AS (
      SELECT id FROM collection_outbox
      WHERE dispatched_at IS NULL AND failed_at IS NULL
        AND next_attempt_at <= ${instant}::timestamptz
      ORDER BY next_attempt_at, id LIMIT 12 FOR UPDATE SKIP LOCKED
    )
    UPDATE collection_outbox o SET attempt_count = o.attempt_count + 1, next_attempt_at = ${lease.toISOString()}::timestamptz
    FROM ready WHERE o.id = ready.id
    RETURNING o.id, o.kind, o.job_id AS "jobId", o.attempt_count AS "attemptCount"
  `;
  for (const event of events) {
    const pending = {
      id: event.id,
      attemptCount: event.attemptCount,
      nextAttemptAt: lease,
      dispatchedAt: null,
      failedAt: null,
    };
    const job =
      event.jobId && event.kind === "job.ready"
        ? await db.collectionJob.findUnique({
            where: { id: event.jobId },
            select: {
              id: true,
              status: true,
              availableAt: true,
              attemptCount: true,
            },
          })
        : null;
    const canDeliver =
      job && ["scheduled", "queued", "retrying"].includes(job.status);
    if (canDeliver && job.availableAt > now) {
      await db.collectionOutbox.updateMany({
        where: pending,
        data: { nextAttemptAt: job.availableAt },
      });
      continue;
    }
    try {
      if (event.kind === "job.ready" && !job)
        throw new Error("Missing durable job");
      if (canDeliver)
        await deliver({ version: 1, jobId: job.id, attempt: job.attemptCount });
      await db.$transaction(async (tx) => {
        // Mark the job first to keep lock ordering consistent with the processor.
        if (canDeliver)
          await tx.collectionJob.updateMany({
            where: {
              id: job.id,
              status: { in: ["scheduled", "retrying"] },
              attemptCount: job.attemptCount,
              availableAt: { lte: now },
            },
            data: { status: "queued", updatedAt: now },
          });
        await tx.collectionOutbox.updateMany({
          where: pending,
          data: { dispatchedAt: now, lastFailureCode: null },
        });
      });
    } catch {
      const failed = event.attemptCount >= dispatchAttempts;
      const delay = Math.min(
        60_000,
        500 * 2 ** Math.min(event.attemptCount, dispatchAttempts),
      );
      await db.$transaction(async (tx) => {
        if (canDeliver)
          await tx.$queryRaw`SELECT id FROM collection_jobs WHERE id = ${job.id}::uuid FOR UPDATE`;
        const changed = await tx.collectionOutbox.updateMany({
          where: pending,
          data: {
            failedAt: failed ? now : null,
            nextAttemptAt: new Date(now.valueOf() + delay),
            lastFailureCode:
              event.kind === "job.ready" && !job
                ? "invalid_job_reference"
                : "delivery_unavailable",
          },
        });
        if (changed.count && failed && canDeliver) {
          await tx.collectionJob.updateMany({
            where: {
              id: job.id,
              status: { in: ["scheduled", "queued", "retrying"] },
              attemptCount: job.attemptCount,
              availableAt: { lte: now },
            },
            data: {
              status: "failed",
              failureCode: "delivery_unavailable",
              finishedAt: now,
              updatedAt: now,
            },
          });
        }
      });
    }
  }
}

/** Public origins already revalidate. Persist bounded chart/date change receipts for operations. */
export async function dispatchPublicationOutbox(db: DatabaseClient, now: Date) {
  const instant = now.toISOString();
  const events = await db.$queryRaw<
    { publicationId: string; attemptCount: number }[]
  >`
    WITH pending AS (
      SELECT publication_id FROM chart_outbox
      WHERE dispatched_at IS NULL AND failed_at IS NULL AND next_attempt_at <= ${instant}::timestamptz
      ORDER BY next_attempt_at, publication_id LIMIT 16 FOR UPDATE SKIP LOCKED
    )
    UPDATE chart_outbox o SET attempt_count = o.attempt_count + 1,
      next_attempt_at = ${instant}::timestamptz + interval '15 seconds'
    FROM pending WHERE o.publication_id = pending.publication_id
    RETURNING o.publication_id AS "publicationId", o.attempt_count AS "attemptCount"
  `;
  for (const { publicationId, attemptCount } of events) {
    const where = {
      publicationId,
      attemptCount,
      dispatchedAt: null,
      failedAt: null,
    };
    try {
      await db.$transaction(async (tx) => {
        const [publication] = await tx.$queryRaw<
          { chartKey: string; chartDate: Date }[]
        >`
          SELECT c.key AS "chartKey", p.chart_date AS "chartDate"
          FROM chart_publications pub JOIN chart_definitions c ON c.id = pub.chart_definition_id
          JOIN tracking_periods p ON p.id = pub.period_id WHERE pub.id = ${publicationId}::uuid
        `;
        if (!publication) throw new Error("Missing durable publication");
        await tx.publicationRevalidation.upsert({
          where: { publicationId },
          create: {
            publicationId,
            chartKey: publication.chartKey,
            fromDate: publication.chartDate,
            processedAt: now,
          },
          update: {},
        });
        await tx.chartOutbox.updateMany({
          where,
          data: { dispatchedAt: now, lastFailureCode: null },
        });
      });
    } catch {
      await db.chartOutbox.updateMany({
        where,
        data: {
          failedAt: attemptCount >= dispatchAttempts ? now : null,
          nextAttemptAt: new Date(
            now.valueOf() +
              Math.min(
                60_000,
                1000 * 2 ** Math.min(attemptCount, dispatchAttempts),
              ),
          ),
          lastFailureCode: "publication_dispatch_unavailable",
        },
      });
    }
  }
}
