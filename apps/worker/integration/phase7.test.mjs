import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import {
  ChartService,
  createPostgresChartStore,
} from "@endercharts/chart-service";
import {
  appendObservation,
  createDatabase,
  selectObservation,
} from "@endercharts/database";
import { createFixtureProvider } from "@endercharts/streaming-providers";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  collectionJobName,
  collectionQueue,
  dispatchCollectionOutbox,
  dispatchPublicationOutbox,
  reconcileDeliveries,
} from "../dist/collection-outbox.js";
import {
  createCollectionProcessor,
  recoverInterruptedJobs,
} from "../dist/collection-processor.js";
import {
  localChartDate,
  prepareClosedRuns,
  readyEvent,
  scheduleRuns,
} from "../dist/collection-scheduler.js";
import { createCommandRedis } from "../dist/queue.js";

const dayMs = 86_400_000;
const minute = 60_000;
const start = new Date(Math.floor(Date.now() / dayMs) * dayMs - 5 * dayMs);
const source = "fixture.cumulative.v1";
const day = (offset) => new Date(start.valueOf() + offset * dayMs);
const date = (offset) => day(offset).toISOString().slice(0, 10);
const workerEnv = process.env.PHASE7_WORKER_TEST_URL;
const ownerEnv = process.env.PHASE7_OWNER_TEST_URL;
const queueEnv = process.env.QUEUE_REDIS_URL;
const queuePrefix = process.env.PHASE7_TEST_PREFIX;

function verifyConfiguration() {
  assert.ok(workerEnv && ownerEnv && queueEnv && queuePrefix);
  const worker = new URL(workerEnv);
  const owner = new URL(ownerEnv);
  const redis = new URL(queueEnv);
  assert.equal(worker.hostname, "127.0.0.1");
  assert.equal(worker.host, owner.host);
  assert.equal(worker.pathname, owner.pathname);
  assert.notEqual(worker.username, owner.username);
  assert.match(
    worker.pathname,
    /^\/endercharts_fixture_collection_[a-z0-9_]+$/,
  );
  assert.equal(redis.hostname, "127.0.0.1");
  assert.ok(redis.password);
  assert.match(
    queuePrefix,
    /^endercharts-phase7-(?:suite|test|ci)-[a-z0-9-]+$/,
  );
}

function connection(url) {
  return createDatabase({
    url,
    maxConnections: 8,
    connectionTimeoutMs: 3000,
    statementTimeoutMs: 6000,
  });
}

async function seed(db) {
  assert.equal(await db.track.count(), 0, "Use an empty Phase 7 fixture.");
  const { calendarId } = await db.chartDefinition.findUniqueOrThrow({
    where: { key: "ender-hot-100" },
  });
  return db.$transaction(
    async (tx) => {
      const methodology = await tx.methodologyVersion.create({
        data: {
          calendarId,
          version: 1,
          timeZone: "UTC",
          cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
          observationToleranceMinutes: 30,
          createdAt: day(-2),
          approvedAt: day(-2),
        },
      });
      await tx.collectionSchedule.create({
        data: {
          calendarId,
          methodologyVersionId: methodology.id,
          enabled: true,
          createdAt: day(1),
        },
      });
      await tx.collectionProvider.update({
        where: { key: "fixture" },
        data: {
          status: "enabled",
          requestsPerMinute: 2,
          concurrency: 2,
          maxAttempts: 4,
        },
      });
      const artist = await tx.artist.create({
        data: {
          slug: "fixture-copper-meter",
          displayName: "Copper Meter",
          publishedAt: day(-1),
        },
      });
      const family = await tx.releaseFamily.create({
        data: {
          slug: "fixture-dawn-readings",
          title: "Dawn Readings",
          publishedAt: day(-1),
        },
      });
      const release = await tx.release.create({
        data: {
          familyId: family.id,
          slug: "fixture-dawn-readings-ep",
          kind: "EP",
          title: "Dawn Readings",
          releaseDate: day(-1),
          publishedAt: day(-1),
          artistCredits: {
            create: { artistId: artist.id, position: 1, role: "primary" },
          },
        },
      });
      const groups = [
        [
          "First Dial",
          0,
          [
            ["SPOTIFY", "large-2"],
            ["SOUNDCLOUD", "normal-1"],
          ],
        ],
        ["Quiet Room", 0, [["SOUNDCLOUD", "zero-3"]]],
        ["Second Clock", 2, [["SPOTIFY", "rate-4"]]],
        ["Repeating Signal", 2, [["SPOTIFY", "transient-5"]]],
        ["Unheard Frequency", 2, [["SOUNDCLOUD", "hidden-9"]]],
        ["Time Slip", 2, [["SPOTIFY", "stale-11"]]],
        ["Silent Tape", 2, [["SOUNDCLOUD", "missing-7"]]],
        ["Withdrawn Light", 2, [["SPOTIFY", "normal-15"]]],
      ];
      const recordings = {};
      for (const [
        position,
        [title, enrollment, platforms],
      ] of groups.entries()) {
        const track = await tx.track.create({
          data: {
            slug: "fixture-collection-track-" + (position + 1),
            title,
            publishedAt: day(-1),
            artistCredits: {
              create: { artistId: artist.id, position: 1, role: "primary" },
            },
            releaseListings: {
              create: {
                releaseId: release.id,
                discNumber: 1,
                trackNumber: position + 1,
              },
            },
            releaseAttributions: {
              create: { familyId: family.id, effectiveFrom: day(enrollment) },
            },
          },
        });
        for (const [platform, suffix] of platforms) {
          const recording = await tx.platformRecording.create({
            data: { platform, externalId: "phase7-" + suffix },
          });
          await tx.trackRecordingAssignment.create({
            data: {
              trackId: track.id,
              recordingId: recording.id,
              platform,
              effectiveFrom: day(enrollment),
              isPrimary: true,
            },
          });
          const grant = await tx.sourceAuthorizationVersion.create({
            data: {
              recordingId: recording.id,
              source: "manual",
              seriesKey: source,
              validFrom: day(-2),
              approvedBy: "fixture-owner",
              evidenceRef: "fixture-synthetic-rights",
              mayPublish: true,
            },
          });
          recordings[suffix] = { id: recording.id, authorizationId: grant.id };
        }
      }
      return recordings;
    },
    { timeout: 15_000 },
  );
}

async function waitFor(check, message) {
  for (let count = 0; count < 150; count++) {
    if (await check()) return;
    await delay(25);
  }
  assert.fail(message);
}

test(
  "collection workers preserve durable job state and exact chart inputs",
  { timeout: 90_000 },
  async (t) => {
    verifyConfiguration();
    const owner = connection(ownerEnv);
    const db = connection(workerEnv);
    const commands = createCommandRedis(queueEnv);
    const queue = new Queue(collectionQueue, {
      connection: commands,
      prefix: queuePrefix,
    });
    const workers = [];
    let now = day(1);
    const clock = () => now;
    const collect = createFixtureProvider({ now: clock });
    const processor = createCollectionProcessor({
      db,
      fixture: true,
      provider: collect,
      clock,
    });
    const chart = new ChartService(createPostgresChartStore(owner, "fixture"));
    const workerChart = new ChartService(
      createPostgresChartStore(db, "fixture"),
    );

    function addWorker(run = processor) {
      const redis = new Redis(queueEnv, { maxRetriesPerRequest: null });
      const worker = new Worker(collectionQueue, (job) => run(job.data), {
        connection: redis,
        prefix: queuePrefix,
        concurrency: 2,
      });
      worker.on("error", () => {});
      workers.push({ worker, redis });
      return worker.waitUntilReady();
    }

    t.after(async () => {
      await Promise.all(
        workers.map(async ({ worker, redis }) => {
          await worker.close(true);
          redis.disconnect();
        }),
      );
      await queue.obliterate({ force: true });
      await queue.close();
      commands.disconnect();
      await Promise.all([db.$disconnect(), owner.$disconnect()]);
    });
    await queue.waitUntilReady();
    const recordings = await seed(owner);
    const jobs = (offset, kind = "collect") =>
      db.collectionJob.findMany({
        where: { run: { chartDate: day(offset) }, kind },
        orderBy: { id: "asc" },
      });
    const deliver = (data) =>
      queue.add(collectionJobName, data, {
        jobId: `${data.jobId}-${data.attempt}`,
        removeOnComplete: true,
        removeOnFail: true,
      });
    const isTerminal = (job) =>
      ["successful", "failed", "cancelled", "expired", "review"].includes(
        job.status,
      );

    async function runDue(offset, kind = "collect") {
      await dispatchCollectionOutbox(db, clock(), deliver);
      await waitFor(async () => {
        const counts = await queue.getJobCounts("waiting", "active");
        return counts.waiting + counts.active === 0;
      }, "Actual BullMQ work should settle.");
      return jobs(offset, kind);
    }

    await t.test(
      "concurrent schedule and Redis transport failure preserve PostgreSQL intent",
      async () => {
        assert.equal(
          localChartDate(new Date("2026-03-29T00:30:00Z"), "America/New_York"),
          "2026-03-28",
        );
        await Promise.all([
          scheduleRuns(db, now, true),
          scheduleRuns(db, now, true),
        ]);
        assert.equal((await jobs(0)).length, 3);
        const offlineRedis = createCommandRedis(queueEnv);
        const offlineQueue = new Queue(collectionQueue, {
          connection: offlineRedis,
          prefix: queuePrefix,
        });
        await offlineQueue.waitUntilReady();
        offlineRedis.disconnect();
        try {
          await dispatchCollectionOutbox(db, now, (data) =>
            offlineQueue.add(collectionJobName, data),
          );
        } finally {
          await offlineQueue.close();
        }
        assert.equal(
          await db.collectionOutbox.count({
            where: { lastFailureCode: "delivery_unavailable" },
          }),
          3,
        );
        assert.ok((await jobs(0)).every((job) => job.status === "scheduled"));
        now = new Date(now.valueOf() + 2_000);
        await dispatchCollectionOutbox(db, now, deliver);
        assert.equal(await queue.getWaitingCount(), 3);
        // Remove one acknowledged delivery from this isolated namespace to model Redis loss.
        const [lost] = await queue.getWaiting(0, 0);
        await lost.remove();
        now = new Date(now.valueOf() + 31_000);
        await reconcileDeliveries(db, now);
        await dispatchCollectionOutbox(db, now, deliver);
        assert.equal(await queue.getWaitingCount(), 3);
      },
    );

    let checkedAcknowledgement = false;
    await t.test(
      "two workers share quota and duplicate or failed acknowledgements do not duplicate observations",
      async () => {
        const guarded = async (data) => {
          await processor(data);
          const result = await db.collectionJob.findUnique({
            where: { id: data.jobId },
            select: { status: true },
          });
          if (result?.status === "successful" && !checkedAcknowledgement) {
            checkedAcknowledgement = true;
            throw new Error(
              "Fixture interruption after commit and before acknowledgement",
            );
          }
        };
        await Promise.all([addWorker(guarded), addWorker(guarded)]);
        let first = await runDue(0);
        assert.equal(
          first.filter((job) => job.status === "successful").length,
          2,
        );
        assert.equal(
          first.filter((job) => job.status === "retrying").length,
          1,
        );
        const [successful] = first.filter((job) => job.status === "successful");
        await queue.add(
          collectionJobName,
          { version: 1, jobId: successful.id, attempt: 0 },
          { jobId: "duplicate-" + randomUUID() },
        );
        await runDue(0);
        assert.equal(await db.streamSnapshot.count(), 2);
        now = new Date(now.valueOf() + minute + 1);
        first = await runDue(0);
        assert.ok(first.every((job) => job.status === "successful"));
        assert.ok(checkedAcknowledgement);
        assert.equal(await db.streamSnapshot.count(), 3);
        assert.ok(
          (await db.streamSnapshot.findMany()).some(
            ({ count }) => count > BigInt(Number.MAX_SAFE_INTEGER),
          ),
        );
      },
    );

    await t.test(
      "interrupted leases retry, source permission is rechecked, and unsupported late counts expire",
      async () => {
        now = new Date(day(2).valueOf() + 1_000);
        await scheduleRuns(db, now, true);
        const [interrupted] = await jobs(1);
        const child = fork(new URL("./interrupt-child.mjs", import.meta.url), {
          stdio: ["ignore", "ignore", "ignore", "ipc"],
          env: {
            PHASE7_WORKER_TEST_URL: workerEnv,
            PHASE7_INTERRUPT_CLOCK: now.toISOString(),
            PHASE7_INTERRUPT_JOB: interrupted.id,
          },
        });
        const childExited = once(child, "exit");
        try {
          const [message] = await once(child, "message", {
            signal: AbortSignal.timeout(5_000),
          });
          assert.equal(message, "lease committed");
          const beforeCrash = await db.collectionJob.findUniqueOrThrow({
            where: { id: interrupted.id },
          });
          assert.equal(beforeCrash.status, "running");
          assert.equal(beforeCrash.observationId, null);
        } finally {
          if (child.exitCode === null && child.signalCode === null)
            child.kill("SIGKILL");
          await childExited;
        }
        now = new Date(now.valueOf() + 46_000);
        await recoverInterruptedJobs({ db, clock });
        const oldAttempt = await db.collectionAttempt.findUniqueOrThrow({
          where: { jobId_number: { jobId: interrupted.id, number: 1 } },
        });
        assert.equal(oldAttempt.outcome, "interrupted");
        for (let batch = 0; batch < 3; batch++) {
          await runDue(1);
          now = new Date(now.valueOf() + minute);
        }
        assert.ok((await jobs(1)).every((job) => job.status === "successful"));
        assert.equal(await db.streamSnapshot.count(), 6);

        now = new Date(day(3).valueOf() + 1_000);
        await scheduleRuns(db, now, true);
        assert.equal((await jobs(2)).length, 9);
        await owner.collectionSourceRevocation.create({
          data: {
            authorizationId: recordings["normal-15"].authorizationId,
            revokedAt: now,
            actorId: "fixture-owner",
            reason: "Fixture permission revoked before execution",
          },
        });
        const pausedJob = (await jobs(2)).find(
          (job) => job.recordingId === recordings["normal-1"].id,
        );
        const schedule = await owner.collectionSchedule.findFirstOrThrow();
        const whilePaused = createCollectionProcessor({
          db,
          fixture: true,
          clock,
          provider: {
            key: "fixture",
            async collect(request) {
              await owner.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(524530003::bigint)`;
                await tx.collectionSchedule.update({
                  where: { id: schedule.id },
                  data: { enabled: false },
                });
              });
              return collect.collect(request);
            },
          },
        });
        await whilePaused({ version: 1, jobId: pausedJob.id, attempt: 0 });
        const paused = await owner.collectionJob.findUniqueOrThrow({
          where: { id: pausedJob.id },
        });
        assert.equal(paused.status, "retrying");
        assert.equal(paused.failureCode, "schedule_paused");
        assert.equal(paused.observationId, null);
        await owner.collectionSchedule.update({
          where: { id: schedule.id },
          data: { enabled: true },
        });
        now = new Date(now.valueOf() + 30_001);
        for (let batch = 0; batch < 12; batch++) {
          const current = await runDue(2);
          if (current.every(isTerminal)) break;
          now = new Date(now.valueOf() + minute + 1);
        }
        const statuses = await jobs(2);
        assert.ok(statuses.every(isTerminal));
        for (const [suffix, failure] of [
          ["hidden-9", "hidden_count"],
          ["stale-11", "stale_observation"],
          ["missing-7", "missing_recording"],
          ["normal-15", "authorization_missing"],
        ]) {
          const result = statuses.find(
            (job) => job.recordingId === recordings[suffix].id,
          );
          assert.equal(result.failureCode, failure);
          assert.equal(result.observationId, null);
        }
        const rate = statuses.find(
          (job) => job.recordingId === recordings["rate-4"].id,
        );
        const attempts = await db.collectionAttempt.findMany({
          where: { jobId: rate.id },
          orderBy: { number: "asc" },
        });
        assert.equal(attempts[0].outcome, "rate_limited");
        assert.ok(
          attempts[0].retryAt.valueOf() - attempts[0].finishedAt.valueOf() >=
            2_000,
        );
        assert.equal(rate.status, "successful");
        const retry = statuses.find(
          (job) => job.recordingId === recordings["transient-5"].id,
        );
        assert.equal(retry.status, "successful");
        assert.equal(retry.attemptCount, 2);

        now = new Date(day(4).valueOf() + 30 * minute);
        await scheduleRuns(db, now, true);
        assert.ok((await jobs(3)).length > 0);
        assert.ok(
          (await jobs(3)).every(
            ({ status, observationId }) =>
              status === "expired" && observationId === null,
          ),
        );
      },
    );

    await t.test(
      "workers generate private candidates, operators publish and correct, and outbox records revisions",
      async () => {
        await prepareClosedRuns(db, now);
        const [poisoned] = await jobs(1, "prepare");
        await owner.collectionOutbox.update({
          where: { eventKey: "job:" + poisoned.id },
          // Give this injected retry priority over the other pending fixture events.
          data: { attemptCount: 9, nextAttemptAt: day(0) },
        });
        await dispatchCollectionOutbox(db, now, (data) =>
          data.jobId === poisoned.id
            ? Promise.reject(new Error("Fixture poison test"))
            : deliver(data),
        );
        const stopped = await owner.collectionJob.findUniqueOrThrow({
          where: { id: poisoned.id },
        });
        assert.equal(stopped.status, "failed");
        assert.equal(stopped.failureCode, "delivery_unavailable");
        assert.equal(stopped.attemptCount, 0);
        await owner.$transaction(async (tx) => {
          await tx.collectionJob.update({
            where: { id: poisoned.id },
            data: {
              status: "retrying",
              failureCode: null,
              finishedAt: null,
              availableAt: now,
            },
          });
          await readyEvent(tx, poisoned.id, now);
        });
        for (let batch = 0; batch < 4; batch++) await runDue(1, "prepare");
        const completed = await jobs(1, "prepare");
        assert.equal(completed.length, 2);
        assert.ok(
          completed.every(
            (job) => job.status === "successful" && job.editionId,
          ),
        );
        assert.equal(await owner.chartPublication.count(), 0);
        const [edition] = completed.filter(
          ({ chartKey }) => chartKey === "ender-hot-100",
        );
        const approval = {
          actor: "fixture-operator",
          reason: "Explicitly approved fixture edition",
          requestKey: "fixture-publish-hot",
          expectedEditionId: null,
        };
        await assert.rejects(() =>
          workerChart.publish(
            edition.chartKey,
            date(1),
            edition.editionId,
            approval,
          ),
        );
        const first = await chart.publish(
          edition.chartKey,
          date(1),
          edition.editionId,
          approval,
        );
        const incomplete = (await jobs(3, "prepare")).find(
          ({ chartKey }) => chartKey === edition.chartKey,
        );
        assert.ok(incomplete.editionId);
        const freshIncomplete = await chart.generate(
          incomplete.chartKey,
          date(3),
        );
        await assert.rejects(
          () =>
            chart.publish(incomplete.chartKey, date(3), freshIncomplete.id, {
              ...approval,
              requestKey: "fixture-block-incomplete",
            }),
          /does not pass the launch publication checks/i,
        );
        const original = await db.streamSnapshot.findUniqueOrThrow({
          where: {
            id: (await jobs(1)).find(
              (job) => job.recordingId === recordings["large-2"].id,
            ).observationId,
          },
          include: { slot: true },
        });
        const prior = await db.snapshotDecision.findFirstOrThrow({
          where: { slotId: original.slotId },
          orderBy: { sequence: "desc" },
        });
        const corrected = await appendObservation(owner, {
          recordingId: original.slot.recordingId,
          boundaryId: original.slot.boundaryId,
          source: "fixture",
          sourceKey: "phase7-reviewed-correction",
          seriesKey: source,
          count: original.count + 5n,
          observedAt: original.observedAt,
          effectiveAt: original.effectiveAt,
          timeBasis: "observed",
          validationStatus: "valid",
          actor: "fixture-operator",
          evidenceRef: "phase7-reviewed-fixture",
          authorizationId: null,
        });
        await selectObservation(owner, {
          slotId: original.slotId,
          observationId: corrected.id,
          expectedDecisionId: prior.id,
          actor: "fixture-operator",
          reason: "Explicit reviewed counter replacement",
        });
        const changed = await chart.correct(edition.chartKey, date(1), {
          actor: "fixture-operator",
          requestKey: "fixture-correct-hot",
          reason: "Explicitly reviewed correction",
          expectedEditionId: edition.editionId,
        });
        assert.notDeepEqual(first, changed);
        const publishedNow = new Date();
        await Promise.all([
          dispatchPublicationOutbox(db, publishedNow),
          dispatchPublicationOutbox(db, publishedNow),
        ]);
        assert.equal(await db.publicationRevalidation.count(), 2);
        assert.equal(
          await db.chartOutbox.count({ where: { dispatchedAt: null } }),
          0,
        );
      },
    );
  },
);
