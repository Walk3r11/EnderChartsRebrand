import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  createFixtureCatalogueProvider,
  createFixtureProvider,
} from "@endercharts/streaming-providers";
import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  openApiFixture,
  openDatabase,
} from "../../api/integration/fixture.mjs";
import { discoverDueCatalogue } from "../dist/catalogue-discovery.js";
import {
  collectionJobName,
  collectionQueue,
  dispatchCollectionOutbox,
  reconcileDeliveries,
} from "../dist/collection-outbox.js";
import { createCollectionProcessor } from "../dist/collection-processor.js";
import {
  prepareClosedRuns,
  scheduleRuns,
} from "../dist/collection-scheduler.js";
import { createCommandRedis } from "../dist/queue.js";

const endpoint = "/api/v1/admin/collection/enrollments";
const targetUrls = [
  "https://open.spotify.com/artist/EnderPhase71Fixture000",
  "https://soundcloud.com/endercharts-fixture-nova",
];
const day = 86_400_000;
const minute = 60_000;

function configuration() {
  const keys = [
    "PHASE71_OWNER_TEST_URL",
    "PHASE71_API_TEST_URL",
    "PHASE71_WORKER_TEST_URL",
  ];
  const urls = keys.map((key) => {
    assert.ok(
      process.env[key],
      `Set ${key} for the isolated Phase 7.1 scenario.`,
    );
    return new URL(process.env[key]);
  });
  for (const url of urls) {
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.host, urls[0].host);
    assert.equal(url.pathname, urls[0].pathname);
    assert.match(
      url.pathname,
      /^\/endercharts_fixture_collection_phase71_[a-z0-9_]+$/,
    );
  }
  assert.equal(new Set(urls.map(({ username }) => username)).size, 3);
  assert.ok(process.env.QUEUE_REDIS_URL);
  const redis = new URL(process.env.QUEUE_REDIS_URL);
  assert.equal(redis.hostname, "127.0.0.1");
  assert.ok(redis.password);
  const releaseDate =
    process.env.PHASE71_FIXTURE_RELEASE_DATE ??
    new Date(Date.now() - 4 * day).toISOString().slice(0, 10);
  const releaseAt = Date.parse(`${releaseDate}T00:00:00Z`);
  assert.ok(Number.isFinite(releaseAt) && releaseAt + 3 * day < Date.now());
  return {
    ownerUrl: urls[0].href,
    apiUrl: urls[1].href,
    workerUrl: urls[2].href,
    redisUrl: redis.href,
    releaseDate,
    first: releaseAt - 3 * day,
  };
}

test("one enrollment, complete discovery, recurring collection, new album and two draft charts", async (t) => {
  const config = configuration();
  const owner = openDatabase(config.ownerUrl);
  const db = openDatabase(config.workerUrl);
  t.after(() => Promise.all([owner.$disconnect(), db.$disconnect()]));
  assert.equal(
    await owner.catalogueEnrollment.count(),
    0,
    "Use an empty Phase 7.1 fixture.",
  );
  assert.equal(
    await owner.platformRecording.count(),
    0,
    "Use an empty Phase 7.1 fixture.",
  );
  const roles = await db.$queryRaw`
    SELECT has_function_privilege(current_user,
      'public.approve_phase71_fixture_recording(uuid,uuid)', 'EXECUTE') AS fixture,
      has_any_column_privilege(current_user, 'public.source_authorization_versions', 'INSERT,UPDATE') AS auth,
      has_any_column_privilege(current_user, 'public.chart_publications', 'INSERT,UPDATE') AS publish,
      has_column_privilege(current_user, 'public.tracks', 'published_at', 'INSERT') AS catalogue_publish,
      has_function_privilege(current_user, 'public.record_fixture_artwork_reference(uuid,text,uuid,text,text,text)', 'EXECUTE') AS fixture_artwork,
      has_table_privilege(current_user, 'public.artwork_assets', 'SELECT,INSERT,UPDATE,DELETE') AS artwork_asset
  `;
  assert.deepEqual(roles, [
    {
      fixture: true,
      auth: false,
      publish: false,
      catalogue_publish: false,
      fixture_artwork: true,
      artwork_asset: false,
    },
  ]);
  await assert.rejects(
    () => db.$executeRaw`
    SELECT public.approve_phase71_fixture_recording(gen_random_uuid(), gen_random_uuid())
  `,
    /outside the approved Phase 7.1 fixture catalogue/,
  );

  await assert.rejects(
    () => db.$executeRaw`
    SELECT public.record_fixture_artwork_reference(gen_random_uuid(), 'artist', gen_random_uuid(),
      'fixture', 'photo', 'https://media.endercharts.invalid/phase71/private.webp')
  `,
    /outside the approved fixture catalogue/,
  );

  const api = await openApiFixture(config.apiUrl, "phase71", {
    fixtureOwnerUrl: config.ownerUrl,
  });
  t.after(() => api.close());
  const operator = await api.provision({
    role: "super_administrator",
    ...(process.env.PHASE71_OPERATOR_PASSWORD
      ? {
          email: "phase71-operator@example.test",
          password: process.env.PHASE71_OPERATOR_PASSWORD,
        }
      : {}),
  });
  for (const url of targetUrls) {
    const response = await api.request("POST", endpoint, {
      cookie: operator.cookie,
      body: { url },
    });
    assert.ok([200, 201].includes(response.statusCode), response.body);
    assert.equal(response.json().status, "scheduled");
  }
  const enrollmentList = await api.request("GET", endpoint, {
    cookie: operator.cookie,
  });
  assert.equal(enrollmentList.json().items.length, 2);

  const point = (offset, minutes = 0) =>
    new Date(config.first + offset * day + minutes * minute);
  let now = point(0);
  const clock = () => now;
  // Align the fixture's first due event with the replay clock after enrollment through the real API.
  await owner.catalogueEnrollment.updateMany({
    data: { nextDiscoveryAt: now },
  });
  const hot100 = await owner.chartDefinition.findUniqueOrThrow({
    where: { key: "ender-hot-100" },
  });
  const methodology = await owner.methodologyVersion.create({
    data: {
      calendarId: hot100.calendarId,
      version: 1,
      timeZone: "UTC",
      cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
      observationToleranceMinutes: 30,
      approvedAt: point(-1),
      createdAt: point(-1),
    },
  });
  await owner.collectionSchedule.create({
    data: {
      calendarId: hot100.calendarId,
      methodologyVersionId: methodology.id,
      enabled: true,
      createdAt: point(0, 31),
    },
  });
  await owner.collectionProvider.update({
    where: { key: "fixture" },
    data: { status: "enabled", requestsPerMinute: 60, concurrency: 1 },
  });

  const catalogue = createFixtureCatalogueProvider({
    newReleaseDate: config.releaseDate,
  });
  const signal = new globalThis.AbortController().signal;
  const discover = () =>
    discoverDueCatalogue(db, now, { provider: catalogue, signal, now: clock });
  await discover();
  assert.equal(
    await owner.artist.count(),
    1,
    "The two links resolve to one fictional artist.",
  );
  assert.equal(
    await owner.track.count(),
    5,
    "Matching ISRCs share canonical tracks.",
  );
  assert.equal(await owner.platformRecording.count(), 10);
  assert.equal(await owner.releaseFamily.count(), 3);
  assert.equal(await owner.artworkReference.count(), 20);
  assert.equal(await owner.artworkAsset.count(), 0);
  assert.equal(
    await owner.release.count({ where: { title: "After the Relay" } }),
    0,
  );

  const processor = createCollectionProcessor({
    db,
    fixture: true,
    provider: createFixtureProvider({ now: clock }),
    clock,
    signal,
  });
  const prefix = `endercharts-phase71-suite-${randomUUID()}`;
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const commands = createCommandRedis(config.redisUrl);
  const eventsConnection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });
  const events = new QueueEvents(collectionQueue, {
    connection: eventsConnection,
    prefix,
  });
  const queue = new Queue(collectionQueue, { connection: commands, prefix });
  const worker = new Worker(collectionQueue, (job) => processor(job.data), {
    connection,
    prefix,
    concurrency: 1,
  });
  const transportErrors = [];
  worker.on("error", (error) => transportErrors.push(error));
  worker.on("failed", (_job, error) => transportErrors.push(error));
  t.after(async () => {
    await worker.close();
    await queue.obliterate({ force: true });
    await Promise.all([queue.close(), events.close()]);
    eventsConnection.disconnect();
    connection.disconnect();
    commands.disconnect();
  });
  await worker.waitUntilReady();
  await queue.waitUntilReady();
  await events.waitUntilReady();

  async function deliver() {
    for (let tick = 0; tick < 6; tick++) {
      const deliveries = [];
      await reconcileDeliveries(db, now);
      await dispatchCollectionOutbox(db, now, async (message) => {
        const job = await queue.add(collectionJobName, message, {
          jobId: `${message.jobId}-${message.attempt}`,
        });
        deliveries.push(job);
      });
      // Check Redis acknowledgements for each outbox delivery before moving the clock.
      for (const job of deliveries) {
        await job.waitUntilFinished(events, 10_000);
        await job.remove();
      }
      if (transportErrors.length) throw transportErrors[0];
      const pending = await db.collectionJob.count({
        where: {
          availableAt: { lte: now },
          status: { in: ["scheduled", "queued", "running", "retrying"] },
        },
      });
      if (!pending) return;
      now = new Date(now.valueOf() + 31_000);
    }
    assert.fail("BullMQ fixture jobs did not settle.");
  }

  for (let boundary = 1; boundary <= 6; boundary++) {
    now = point(boundary, 3);
    await discover();
    await scheduleRuns(db, now, true);
    await deliver();
    now = point(boundary, 31);
    await prepareClosedRuns(db, now);
    await deliver();
  }
  const enrolled = await owner.catalogueEnrollment.findMany();
  assert.ok(
    enrolled.every((item) => item.status === "active" && item.nextDiscoveryAt),
  );
  assert.equal(await owner.track.count(), 7);
  assert.equal(await owner.platformRecording.count(), 14);
  assert.equal(await owner.sourceAuthorizationVersion.count(), 14);
  assert.equal(await owner.releaseFamily.count(), 4);
  assert.equal(
    await owner.artworkReference.count(),
    26,
    "Repeated discovery keeps one reference per source and slot.",
  );
  assert.equal(
    await owner.artworkAsset.count(),
    0,
    "Discovery references confer no display rights.",
  );
  const newRelease = await owner.releaseFamily.findFirstOrThrow({
    where: { title: "After the Relay" },
  });
  const finalDay = point(5);
  const successfulReadings = await owner.collectionJob.findMany({
    where: {
      run: { chartDate: finalDay },
      kind: "collect",
      status: "successful",
    },
    select: {
      sourceVersion: true,
      metricVersion: true,
      observation: true,
      recording: { select: { externalId: true } },
    },
  });
  assert.equal(successfulReadings.length, 14);
  assert.ok(
    successfulReadings.every(
      ({ observation, sourceVersion, metricVersion }) =>
        observation?.count != null &&
        sourceVersion &&
        metricVersion &&
        observation.evidenceRef,
    ),
  );
  const cloudline = successfulReadings.filter(({ recording }) =>
    ["phase7-normal-71001", "phase7-normal-71101"].includes(
      recording?.externalId,
    ),
  );
  assert.equal(cloudline.length, 2);
  const elapsed = BigInt((finalDay.valueOf() - Date.UTC(2026, 0, 1)) / day);
  for (const { recording, observation } of cloudline) {
    const perDay = recording.externalId.endsWith("71001") ? 2n : 1n;
    assert.equal(observation.count, 111n + elapsed * perDay);
  }
  // The later album cannot contribute a gain until it has adjacent observations.
  const beforeBaseline = await owner.chartEdition.findMany({
    where: { period: { chartDate: point(4) } },
    include: { entries: true },
  });
  assert.ok(beforeBaseline.length);
  assert.ok(
    beforeBaseline.every(({ entries }) =>
      entries.every((entry) => entry.releaseFamilyId !== newRelease.id),
    ),
  );
  const candidates = await owner.chartEdition.findMany({
    where: { period: { chartDate: finalDay } },
    include: { chartDefinition: true, entries: true },
  });
  const songs = candidates.find(
    (item) => item.chartDefinition.key === "ender-hot-100",
  );
  const albums = candidates.find(
    (item) => item.chartDefinition.key === "ender-200",
  );
  assert.equal(songs?.entries.length, 7);
  assert.ok(
    albums?.entries.some((entry) => entry.releaseFamilyId === newRelease.id),
  );
  assert.equal(
    await owner.chartPublication.count(),
    0,
    "The worker prepares candidates only.",
  );
  t.diagnostic(
    `Prepared ${songs.entries.length} Hot 100 tracks and ${albums.entries.length} Ender 200 releases for ${finalDay.toISOString().slice(0, 10)}.`,
  );
});
