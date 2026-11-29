import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import process from "node:process";
import { after, before, test } from "node:test";
import { registerTrackingDay } from "@endercharts/chart-service";
import { openApiFixture, openDatabase } from "./fixture.mjs";

const route = "/api/v1/admin/collection";
const token = randomBytes(5).toString("hex");
const now = new Date();
const cutoff = new Date(Math.floor(now.valueOf() / 1000) * 1000 - 60_000);
const dateAt = (days) =>
  new Date(cutoff.valueOf() + days * 86_400_000).toISOString().slice(0, 10);
const dateValue = (date) => new Date(date + "T00:00:00.000Z");
let fixture;
let owner;
let regular;
let moderator;
let operator;
let supervisor;
let methodology;
let calendar;
let schedule;
let expired;
let current;
let recoverable;
let capped;
let queued;
let pending;
let stale;
let suspect;

async function api(method, path, { user, body, status = 200, headers } = {}) {
  const response = await fixture.request(method, route + path, {
    cookie: user?.cookie,
    body,
    headers,
  });
  assert.equal(response.statusCode, status, response.body);
  assert.match(response.headers["cache-control"], /private, no-store/);
  return response.json();
}

async function run(date, policy = methodology, selectedSchedule = schedule) {
  const day = await registerTrackingDay(owner, date, policy.id);
  return owner.collectionRun.create({
    data: {
      scheduleId: selectedSchedule.id,
      periodId: day.id,
      boundaryId: day.closingBoundaryId,
      chartDate: dateValue(date),
      windowOpensAt: day.closingAt,
      windowClosesAt: new Date(day.closingAt.valueOf() + 30 * 60_000),
      rosterCapturedAt: day.closingAt,
    },
  });
}

async function collectionJob(label, cycle, override = {}) {
  const recording = await owner.platformRecording.create({
    data: { platform: "SPOTIFY", externalId: "fixture" + token + label },
  });
  const track = await owner.track.create({
    data: {
      title: "Collection fixture " + label,
      slug: "collection-" + token + "-" + label,
    },
  });
  await owner.trackRecordingAssignment.create({
    data: {
      trackId: track.id,
      recordingId: recording.id,
      platform: "SPOTIFY",
      effectiveFrom: dateValue(dateAt(-5)),
      isPrimary: true,
    },
  });
  const authorization = await owner.sourceAuthorizationVersion.create({
    data: {
      recordingId: recording.id,
      source: "manual",
      seriesKey: "fixture-series",
      validFrom: dateValue(dateAt(-5)),
      approvedBy: "fixture",
      evidenceRef: "private-reference-" + token,
      mayPublish: true,
    },
  });
  return owner.collectionJob.create({
    data: {
      runId: cycle.id,
      kind: "collect",
      providerKey: "fixture",
      recordingId: recording.id,
      authorizationId: authorization.id,
      requestKey: "fixture:" + token + ":" + label,
      ...override,
    },
  });
}

before(async () => {
  const runtime = process.env.DATABASE_PHASE7_API_APP_TEST_URL;
  const migration = process.env.DATABASE_PHASE7_API_TEST_URL;
  if (!runtime || !migration)
    throw new Error("Configure both Phase 7 API fixture database URLs");
  assert.match(
    new URL(runtime).pathname,
    /^\/endercharts_fixture_collection_api_[a-z0-9_]+$/,
  );
  fixture = await openApiFixture(runtime, "phase7-collection", {
    fixtureOwnerUrl: migration,
  });
  owner = openDatabase(migration);
  [regular, moderator, operator, supervisor] = await Promise.all([
    fixture.provision(),
    fixture.provision({ role: "moderator" }),
    fixture.provision({ role: "administrator" }),
    fixture.provision({ role: "super_administrator" }),
  ]);
  calendar = await owner.chartCalendar.create({
    data: { key: "collect-" + token },
  });
  methodology = await owner.methodologyVersion.create({
    data: {
      calendarId: calendar.id,
      version: 1,
      timeZone: "UTC",
      cutoffLocalTime: new Date("1970-01-01T" + cutoff.toISOString().slice(11)),
      observationToleranceMinutes: 30,
      createdAt: dateValue(dateAt(-8)),
      approvedAt: dateValue(dateAt(-7)),
    },
  });
  schedule = await owner.collectionSchedule.create({
    data: {
      calendarId: calendar.id,
      methodologyVersionId: methodology.id,
      enabled: true,
    },
  });
  await owner.collectionProvider.update({
    where: { key: "fixture" },
    data: { status: "disabled", backoffUntil: null, maxAttempts: 4 },
  });
  [expired, current] = await Promise.all([run(dateAt(-2)), run(dateAt(-1))]);
  await run(dateAt(0));
  [recoverable, capped, queued, pending, stale, suspect] = await Promise.all([
    collectionJob("recoverable", current, {
      status: "failed",
      finishedAt: now,
      failureCode: "temporary_failure",
      attemptCount: 1,
    }),
    collectionJob("capped", current, {
      status: "failed",
      finishedAt: now,
      failureCode: "rate_limited",
      attemptCount: 4,
    }),
    collectionJob("queued", current, { status: "queued" }),
    collectionJob("pending", current, {
      availableAt: new Date(now.valueOf() + 10 * 60_000),
    }),
    collectionJob("expired", expired, {
      status: "failed",
      failureCode: "temporary_failure",
    }),
    collectionJob("suspect", current, {
      status: "failed",
      failureCode: "private_reference_probe",
    }),
  ]);
  await owner.collectionAttempt.create({
    data: {
      jobId: recoverable.id,
      number: 1,
      startedAt: cutoff,
      finishedAt: now,
      outcome: "temporary_failure",
    },
  });
});

after(async () => {
  await Promise.all([fixture?.close(), owner?.$disconnect()]);
});

test("collection reads are protected, bounded, cache-private and redacted", async () => {
  await api("GET", "", { status: 401 });
  await api("GET", "", { user: regular, status: 403 });
  const overview = await api("GET", "", { user: moderator });
  assert.equal(overview.current.chartDate, dateAt(-1));
  assert.equal(overview.current.expected, 5);
  assert.deepEqual(overview.current.platformCoverage, [
    {
      platform: "spotify",
      expected: 5,
      successful: 0,
      missing: 0,
      stale: 0,
      coveragePercent: 0,
    },
  ]);
  assert.deepEqual(overview.current.chartCoverage, []);

  assert.equal(overview.upcoming.chartDate, dateAt(0));
  assert.equal(
    overview.providers.find(({ key }) => key === "fixture").status,
    "disabled",
  );
  assert.equal(overview.metrics.attempts24h, 1);
  assert.deepEqual(overview.capabilities, {
    manage: false,
    manageProviders: false,
  });
  const filtered = await api(
    "GET",
    "/jobs?provider=fixture&status=failed&date=" + dateAt(-1) + "&limit=2",
    { user: moderator },
  );
  assert.equal(filtered.items.length, 2);
  assert.equal(filtered.nextOffset, 2);
  assert.equal(
    filtered.items.every(({ actions }) => !actions.retry && !actions.cancel),
    true,
  );
  const detail = await api("GET", "/jobs/" + recoverable.id, {
    user: moderator,
  });
  assert.equal(detail.scope.title, "Collection fixture recoverable");
  assert.equal(detail.attempts[0].outcome, "temporary_failure");
  assert.equal(detail.attemptCount, 1);
  assert.equal(detail.failureCode, "temporary_failure");
  assert.doesNotMatch(
    JSON.stringify(detail),
    /authorizationId|evidenceRef|externalId|requestKey|leaseToken/,
  );
  assert.equal(
    (await api("GET", "/jobs/" + suspect.id, { user: moderator })).failureCode,
    null,
  );
  await api("GET", "/jobs?limit=51", { user: moderator, status: 400 });
  await api("GET", "/jobs?date=2026-02-30", { user: moderator, status: 400 });
  await api("GET", "/jobs/" + randomUUID(), { user: moderator, status: 404 });
  const generated = (
    await fixture.request("GET", "/api/v1/openapi.json")
  ).json();
  assert.ok(
    generated.paths[route + "/jobs"].get.responses[200].content[
      "application/json"
    ],
  );
  assert.ok(generated.paths[route + "/jobs/retry"].post.requestBody);
  assert.ok(generated.paths[route + "/jobs"].get.security.length > 0);
});

test("artist enrollment respects the dedicated fixture and is idempotent and audited", async () => {
  const path = "/enrollments";
  const url = "https://open.spotify.com/artist/EnderPhase71Fixture000";
  const soundcloud = "https://soundcloud.com/endercharts-fixture-nova";
  await api("GET", path, { status: 401 });
  await api("GET", path, { user: regular, status: 403 });
  await api("POST", path, { user: moderator, body: { url }, status: 403 });
  await api("POST", path, {
    user: operator,
    body: { url },
    headers: { origin: "http://127.0.0.1:3001" },
    status: 403,
  });
  await api("POST", path, {
    user: operator,
    body: { url, status: "active" },
    status: 400,
  });
  for (const unsupported of [
    "https://open.spotify.com/track/EnderPhase71Fixture000",
    "https://soundcloud.com/endercharts-fixture-nova/track",
    "https://soundcloud.com@127.0.0.1/profile",
    "https://soundcloud.com.evil.test/profile",
  ]) {
    await api("POST", path, {
      user: operator,
      body: { url: unsupported },
      status: 400,
    });
  }
  const [enrolled, repeated] = await Promise.all([
    api("POST", path, {
      user: operator,
      body: { url: url + "?si=discard-me" },
    }),
    api("POST", path, { user: operator, body: { url } }),
  ]);
  assert.deepEqual(repeated, enrolled);
  assert.equal(enrolled.platform, "SPOTIFY");
  assert.equal(enrolled.canonicalUrl, url);
  assert.equal(enrolled.status, "blocked");
  assert.equal(enrolled.artistId, null);
  assert.equal(enrolled.issue, "live_source_disabled");
  assert.equal(enrolled.nextDiscoveryAt, null);
  const second = await api("POST", path, {
    user: operator,
    body: { url: soundcloud },
  });
  assert.equal(second.platform, "SOUNDCLOUD");
  assert.equal(second.status, "blocked");
  const blocked = await api("POST", path, {
    user: operator,
    body: { url: "https://soundcloud.com/unapproved-" + token },
  });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.issue, "live_source_disabled");
  assert.equal(blocked.nextDiscoveryAt, null);
  assert.equal(
    await owner.adminAuditEvent.count({
      where: {
        actorId: operator.id,
        action: "collection.enrollment.create",
        entityId: enrolled.id,
      },
    }),
    1,
  );
  const page = await api("GET", path + "?limit=1", { user: moderator });
  assert.equal(page.items.length, 1);
  assert.equal(page.nextOffset, 1);
  const { items } = await api("GET", path, { user: moderator });
  assert.ok(items.some(({ id }) => id === enrolled.id));
  assert.doesNotMatch(
    JSON.stringify(items),
    /externalId|leaseToken|discard-me/,
  );
  const generated = (
    await fixture.request("GET", "/api/v1/openapi.json")
  ).json();
  assert.ok(generated.paths[route + path].get.security.length > 0);
  assert.ok(generated.paths[route + path].post.requestBody);
});

test("provider and schedule controls require role, confirmation and an exact origin", async () => {
  const body = { confirmed: true };
  await api("POST", "/providers/fixture/resume", {
    user: operator,
    body,
    status: 403,
  });
  await api("POST", "/providers/spotify/resume", {
    user: supervisor,
    body,
    status: 403,
  });
  await api("POST", "/providers/fixture/resume", {
    user: supervisor,
    body: {},
    status: 400,
  });
  await api("POST", "/providers/fixture/resume", {
    user: supervisor,
    body,
    status: 403,
    headers: { origin: "http://127.0.0.1:3001" },
  });
  const result = await api("POST", "/providers/fixture/resume", {
    user: supervisor,
    body,
  });
  assert.deepEqual(result, { key: "fixture", status: "enabled" });
  await api("POST", "/schedules/" + schedule.id + "/pause", {
    user: moderator,
    body,
    status: 403,
  });
  await api("POST", "/schedules/" + schedule.id + "/pause", {
    user: operator,
    body,
  });
  await api("POST", "/request", {
    user: operator,
    body: { date: dateAt(-1), confirmed: true },
    status: 409,
  });
  await api("POST", "/schedules/" + schedule.id + "/resume", {
    user: operator,
    body,
  });
  assert.equal(
    await owner.adminAuditEvent.count({
      where: { actorId: supervisor.id, action: "collection.provider.resume" },
    }),
    1,
  );
});

test("job controls enforce retry timing, existing scheduling scope and durable dispatch", async () => {
  const body = { confirmed: true };
  const recover = { ...body, jobIds: [recoverable.id] };
  await api("POST", "/jobs/retry", {
    user: moderator,
    body: recover,
    status: 403,
  });
  await api("POST", "/jobs/retry", {
    user: operator,
    body: { ...body, jobIds: [recoverable.id, recoverable.id] },
    status: 400,
  });
  await api("POST", "/jobs/retry", {
    user: operator,
    body: { ...body, jobIds: [recoverable.id, capped.id] },
    status: 409,
  });
  assert.equal(
    (
      await owner.collectionJob.findUniqueOrThrow({
        where: { id: recoverable.id },
      })
    ).status,
    "failed",
  );
  await api("POST", "/jobs/retry", {
    user: operator,
    body: { ...body, jobIds: [stale.id] },
    status: 409,
  });
  const backoffUntil = new Date(now.valueOf() + 4 * 60_000);
  await owner.collectionProvider.update({
    where: { key: "fixture" },
    data: { backoffUntil },
  });
  assert.deepEqual(
    await api("POST", "/jobs/retry", { user: operator, body: recover }),
    { jobIds: [recoverable.id] },
  );
  const retried = await owner.collectionJob.findUniqueOrThrow({
    where: { id: recoverable.id },
  });
  assert.equal(retried.status, "retrying");
  assert.equal(retried.attemptCount, 1);
  assert.deepEqual(retried.availableAt, backoffUntil);
  const event = await owner.collectionOutbox.findUniqueOrThrow({
    where: { eventKey: "job:" + recoverable.id },
  });
  assert.deepEqual(event.nextAttemptAt, backoffUntil);
  assert.equal(event.dispatchedAt, null);
  const retriedDetail = await api("GET", "/jobs/" + recoverable.id, {
    user: operator,
  });
  assert.equal(retriedDetail.dispatch.status, "pending");
  assert.equal(retriedDetail.dispatch.attemptCount, 0);
  assert.equal(retriedDetail.attempts[0].outcome, "temporary_failure");

  await api("POST", "/request", {
    user: operator,
    body: { ...body, date: dateAt(0) },
    status: 409,
  });
  const wake = await api("POST", "/request", {
    user: operator,
    body: { ...body, date: dateAt(-1), recordingId: pending.recordingId },
  });
  assert.deepEqual(wake.jobIds, [pending.id]);
  assert.deepEqual(
    (await owner.collectionJob.findUniqueOrThrow({ where: { id: pending.id } }))
      .availableAt,
    backoffUntil,
  );
  assert.deepEqual(
    await api("POST", "/jobs/" + queued.id + "/cancel", {
      user: operator,
      body,
    }),
    {
      id: queued.id,
      status: "cancelled",
    },
  );
  await api("POST", "/jobs/" + queued.id + "/cancel", {
    user: operator,
    body,
    status: 409,
  });
});

test("source revocation is audited and the latest approved methodology can replace a schedule", async () => {
  const query = "/authorizations?recordingId=" + pending.recordingId;
  await api("GET", query, { user: operator, status: 403 });
  const { items } = await api("GET", query, { user: supervisor });
  assert.deepEqual(
    items.map(({ id }) => id),
    [pending.authorizationId],
  );
  assert.doesNotMatch(
    JSON.stringify(items),
    /private-reference|evidenceRef|approvedBy|seriesKey/,
  );
  const body = { confirmed: true, reason: "Fictional consent withdrawn" };
  await api("POST", "/authorizations/" + pending.authorizationId + "/revoke", {
    user: operator,
    body,
    status: 403,
  });
  const revoked = await api(
    "POST",
    "/authorizations/" + pending.authorizationId + "/revoke",
    { user: supervisor, body },
  );
  assert.equal(revoked.id, pending.authorizationId);
  assert.ok(revoked.revokedAt);
  await api("POST", "/request", {
    user: operator,
    body: {
      confirmed: true,
      date: dateAt(-1),
      recordingId: pending.recordingId,
    },
    status: 409,
  });
  const successor = await owner.methodologyVersion.create({
    data: {
      calendarId: calendar.id,
      version: 2,
      timeZone: "UTC",
      cutoffLocalTime: methodology.cutoffLocalTime,
      observationToleranceMinutes: 30,
      createdAt: cutoff,
      approvedAt: now,
    },
  });
  const create = { methodologyVersionId: successor.id, confirmed: true };
  const overview = await api("GET", "", { user: supervisor });
  assert.ok(overview.scheduleOptions.some(({ id }) => id === successor.id));
  await api("POST", "/schedules", {
    user: operator,
    body: create,
    status: 403,
  });
  const created = await api("POST", "/schedules", {
    user: supervisor,
    body: create,
  });
  assert.equal(created.enabled, true);
  assert.equal(
    (
      await owner.collectionSchedule.findUniqueOrThrow({
        where: { id: schedule.id },
      })
    ).enabled,
    false,
  );
  assert.equal(
    await owner.adminAuditEvent.count({
      where: {
        actorId: supervisor.id,
        action: "collection.authorization.revoke",
        entityId: pending.authorizationId,
      },
    }),
    1,
  );
});
