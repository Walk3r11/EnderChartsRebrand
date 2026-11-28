import { registerTrackingDay } from "@endercharts/chart-service";
import type { DatabaseClient, Prisma } from "@endercharts/database";

const dayMs = 86_400_000;

export function localChartDate(instant: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    calendar: "iso8601",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

function shiftDay(day: string, offset: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * dayMs)
    .toISOString()
    .slice(0, 10);
}

async function ensureTrackingDays(db: DatabaseClient, now: Date) {
  const schedules = await db.$queryRaw<
    {
      calendarId: string;
      methodologyId: string;
      zone: string;
      start: Date;
      latest: string | null;
    }[]
  >`
    SELECT s.calendar_id AS "calendarId", m.id AS "methodologyId",
      m.time_zone AS zone, s.created_at AS start,
      (SELECT max(r.chart_date)::text FROM collection_runs r
       WHERE r.schedule_id = s.id) AS latest
    FROM collection_schedules s
    JOIN methodology_versions m ON m.id = s.methodology_version_id
    WHERE s.enabled AND m.approved_at IS NOT NULL AND s.created_at <= ${now.toISOString()}::timestamptz
    ORDER BY s.id LIMIT 8
  `;
  for (const schedule of schedules) {
    const target = localChartDate(now, schedule.zone);
    let day = schedule.latest
      ? shiftDay(schedule.latest, 1)
      : shiftDay(localChartDate(schedule.start, schedule.zone), -1);
    for (
      let count = 0;
      count < 8 && day <= target;
      count++, day = shiftDay(day, 1)
    ) {
      const existing = await db.trackingPeriod.findUnique({
        where: {
          calendarId_chartDate: {
            calendarId: schedule.calendarId,
            chartDate: new Date(day + "T00:00:00Z"),
          },
        },
        select: { id: true },
      });
      if (!existing) await registerTrackingDay(db, day, schedule.methodologyId);
    }
  }
}

export async function readyEvent(
  tx: Prisma.TransactionClient,
  jobId: string,
  at: Date,
) {
  await tx.collectionOutbox.upsert({
    where: { eventKey: "job:" + jobId },
    create: {
      eventKey: "job:" + jobId,
      jobId,
      kind: "job.ready",
      nextAttemptAt: at,
    },
    update: {
      attemptCount: 0,
      nextAttemptAt: at,
      dispatchedAt: null,
      failedAt: null,
      lastFailureCode: null,
    },
  });
}

/** PostgreSQL allocates each run and snapshots the effective recording roster once. */
export async function scheduleRuns(
  db: DatabaseClient,
  now: Date,
  fixture: boolean,
) {
  await ensureTrackingDays(db, now);
  return db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(524530007::bigint) AS locked
    `;
      if (!lock?.locked) return;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(524530003::bigint)`;
      const instant = now.toISOString();
      await tx.$executeRaw`
      INSERT INTO collection_runs
        (schedule_id, period_id, boundary_id, chart_date, window_opens_at, window_closes_at)
      SELECT s.id, p.id, b.id, p.chart_date, b.cutoff_at, b.window_end_at
      FROM collection_schedules s
      JOIN tracking_periods p ON p.calendar_id = s.calendar_id
        AND p.methodology_version_id = s.methodology_version_id
      JOIN methodology_versions m ON m.id = p.methodology_version_id AND m.approved_at IS NOT NULL
      JOIN tracking_boundaries b ON b.id = p.closing_boundary_id
      WHERE s.enabled AND s.created_at < b.window_end_at
        AND b.cutoff_at <= ${instant}::timestamptz + interval '26 hours'
        AND NOT EXISTS (SELECT 1 FROM collection_runs r WHERE r.period_id = p.id)
      ORDER BY b.cutoff_at LIMIT 8
      ON CONFLICT (period_id) DO NOTHING
    `;
      const opening = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM collection_runs r JOIN collection_schedules s ON s.id = r.schedule_id
      WHERE s.enabled AND r.roster_captured_at IS NULL AND r.window_opens_at <= ${instant}::timestamptz
      ORDER BY r.window_opens_at LIMIT 4 FOR UPDATE OF r
    `;
      for (const { id } of opening) {
        await tx.$executeRaw`
        WITH roster AS (
          SELECT DISTINCT ON (p.id) p.id, p.platform,
            grant_version.id AS authorization_id, r.window_opens_at,
            r.window_closes_at, r.id AS run_id
          FROM collection_runs r
          JOIN track_recording_assignments a ON a.is_primary AND a.effective_from <= r.chart_date
            AND (a.effective_until IS NULL OR r.chart_date < a.effective_until)
          JOIN tracks t ON t.id = a.track_id AND (t.archived_at IS NULL OR t.archived_at >= r.window_opens_at)
          JOIN platform_recordings p ON p.id = a.recording_id
            AND (p.archived_at IS NULL OR p.archived_at >= r.window_opens_at)
          LEFT JOIN LATERAL (
            SELECT g.id FROM source_authorization_versions g
            WHERE ${fixture} AND g.recording_id = p.id AND g.source = 'manual' AND g.may_publish AND g.series_key = 'fixture.cumulative.v1'
              AND g.valid_from <= ${instant}::timestamptz
              AND (g.valid_until IS NULL OR ${instant}::timestamptz < g.valid_until)
              AND NOT EXISTS (
                SELECT 1 FROM collection_source_revocations x WHERE x.authorization_id = g.id
              )
            ORDER BY g.valid_from DESC, g.id LIMIT 1
          ) grant_version ON true
          WHERE r.id = ${id}::uuid
          ORDER BY p.id
        ), planned AS (
          SELECT *, CASE WHEN ${fixture} THEN 'fixture' ELSE platform::text END AS provider,
            CASE WHEN ${instant}::timestamptz >= window_closes_at THEN 'collection_window_expired'
              WHEN NOT ${fixture} THEN 'provider_disabled'
              WHEN authorization_id IS NULL THEN 'authorization_missing' END AS failure
          FROM roster
        ), inserted AS (
          INSERT INTO collection_jobs
            (run_id, kind, provider_key, recording_id, authorization_id, status,
             request_key, available_at, scheduled_at, finished_at, failure_code, updated_at)
          SELECT run_id, 'collect', provider, id, authorization_id,
            CASE WHEN failure IS NULL THEN 'scheduled' WHEN failure = 'collection_window_expired'
              THEN 'expired' ELSE 'failed' END,
            'collect:' || run_id::text || ':' || id::text, window_opens_at, window_opens_at,
            CASE WHEN failure IS NOT NULL THEN ${instant}::timestamptz END, failure, ${instant}::timestamptz
          FROM planned
          ON CONFLICT (request_key) DO NOTHING
          RETURNING id, status, available_at
        )
        INSERT INTO collection_outbox (event_key, kind, job_id, next_attempt_at)
        SELECT 'job:' || id::text, 'job.ready', id, available_at FROM inserted WHERE status = 'scheduled'
      `;
        await tx.collectionRun.update({
          where: { id },
          data: { rosterCapturedAt: now },
        });
      }
    },
    { timeout: 15_000 },
  );
}

/** Closing a run and making its two draft jobs durable are one transaction. */
export async function prepareClosedRuns(db: DatabaseClient, now: Date) {
  const instant = now.toISOString();
  await db.$transaction(async (tx) => {
    const runs = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM collection_runs r
      WHERE r.roster_captured_at IS NOT NULL AND r.completed_at IS NULL
        AND r.window_closes_at <= ${instant}::timestamptz
        AND NOT EXISTS (SELECT 1 FROM collection_jobs j WHERE j.run_id = r.id AND j.kind = 'collect'
          AND j.status IN ('scheduled', 'queued', 'running', 'retrying'))
      ORDER BY r.window_closes_at LIMIT 8 FOR UPDATE OF r SKIP LOCKED
    `;
    for (const { id } of runs) {
      const definitions = await tx.$queryRaw<{ key: string }[]>`
        SELECT c.key FROM chart_definitions c
        JOIN tracking_periods p ON p.calendar_id = c.calendar_id
        JOIN collection_runs r ON r.period_id = p.id
        WHERE r.id = ${id}::uuid AND c.key IN ('ender-hot-100', 'ender-200') ORDER BY c.key
      `;
      for (const { key } of definitions) {
        const requestKey = "prepare:" + id + ":" + key;
        const job = await tx.collectionJob.upsert({
          where: { requestKey },
          create: {
            requestKey,
            runId: id,
            kind: "prepare",
            status: "scheduled",
            chartKey: key,
            scheduledAt: now,
            availableAt: now,
          },
          update: {},
          select: { id: true },
        });
        await readyEvent(tx, job.id, now);
      }
      await tx.collectionRun.update({
        where: { id },
        data: { completedAt: now },
      });
      await tx.collectionOutbox.create({
        data: {
          eventKey: "run:" + id,
          kind: "run.completed",
          runId: id,
          nextAttemptAt: now,
        },
      });
    }
  });
}
