import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";

import { openApiFixture, openDatabase, ownerDatabaseUrl } from "./fixture.mjs";

const prefix = "/api/v1/admin/intake";
const chart = "/api/v1/admin/charts/ender-hot-100";
const header =
  "platform,externalId,chartDate,observedAt,effectiveAt,count,seriesKey,authorizationId,evidenceRef";
const authorizedOwnerUrl = process.env.DATABASE_PHASE4_CHART_TEST_URL;
const authorizedRuntimeUrl = process.env.DATABASE_PHASE4_CHART_APP_TEST_URL;

function nextDate(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

function observation(recording, chartDate, count, extra = {}) {
  return {
    chartDate,
    recordingId: recording.id,
    observedAt: `${nextDate(chartDate)}T00:05:00Z`,
    count,
    seriesKey: "fictional-canonical-counter",
    evidenceRef: "fictional-exact-reading",
    ...extra,
  };
}

function csvRow(recording, day, count, extra = {}) {
  const input = observation(recording, day, count, extra);
  return [
    extra.platform ?? recording.platform,
    extra.externalId ?? recording.externalId,
    input.chartDate,
    input.observedAt,
    input.effectiveAt ?? "",
    input.count,
    input.seriesKey,
    input.authorizationId ?? "",
    input.evidenceRef,
  ].join(",");
}

async function seed(database, fixture, operator, dates, platforms) {
  const suffix = randomUUID().slice(0, 8);
  const calendar = await database.chartDefinition.findUniqueOrThrow({
    where: { key: "ender-hot-100" },
  });
  const existing = await database.trackingPeriod.findFirst({
    where: { calendarId: calendar.calendarId, chartDate: new Date(dates[0]) },
    select: { methodologyVersionId: true },
  });
  const policy = existing
    ? { id: existing.methodologyVersionId }
    : await database.methodologyVersion.create({
        data: {
          calendarId: calendar.calendarId,
          version: randomInt(1_000, 100_000_000),
          timeZone: "UTC",
          cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
          observationToleranceMinutes: 30,
          createdAt: new Date("2025-01-01T00:00:00Z"),
          approvedAt: new Date("2025-01-01T00:00:00Z"),
        },
      });
  for (const date of dates) {
    const result = await fixture.request("POST", `${chart}/periods`, {
      cookie: operator.cookie,
      body: { date, methodologyId: policy.id },
    });
    assert.equal(result.statusCode, 201, result.body);
  }
  const track = await database.track.create({
    data: {
      slug: `fictional-intake-${suffix}`,
      title: `Fictional Intake ${suffix}`,
    },
  });
  const recordings = [];
  for (const platform of platforms) {
    const recording = await database.platformRecording.create({
      data: { platform, externalId: `fictional-${platform}-${suffix}` },
    });
    await database.trackRecordingAssignment.create({
      data: {
        trackId: track.id,
        recordingId: recording.id,
        platform,
        isPrimary: true,
        effectiveFrom: new Date(dates[0]),
      },
    });
    recordings.push(recording);
  }
  return recordings;
}

function sender(fixture, operator) {
  return async (method, path, expectedStatus, body, actor = operator) => {
    const response = await fixture.request(method, `${prefix}/${path}`, {
      cookie: actor?.cookie,
      body,
    });
    assert.equal(
      response.statusCode,
      expectedStatus,
      `${method} ${path}: ${response.body}`,
    );
    return response;
  };
}

test(
  "manual and CSV intake persist exact readings, report problems, and commit concurrently once",
  { timeout: 60_000, skip: !ownerDatabaseUrl },
  async (t) => {
    const fixture = await openApiFixture("intake");
    const owner = openDatabase(ownerDatabaseUrl);
    t.after(fixture.close);
    t.after(() => owner.$disconnect());
    const operator = await fixture.provision({ role: "administrator" });
    const other = await fixture.provision({ role: "administrator" });
    const ordinary = await fixture.provision({ role: "user" });
    const send = sender(fixture, operator);
    const days = [
      "2025-03-20",
      "2025-03-21",
      "2025-03-22",
      "2025-03-23",
      "2025-03-24",
    ];
    const [spotify, soundcloud] = await seed(owner, fixture, operator, days, [
      "SPOTIFY",
      "SOUNDCLOUD",
    ]);
    const first = observation(spotify, days[0], "9007199254741000");

    await send("GET", "options", 401, undefined, null);
    await send("POST", "preview", 403, first, ordinary);
    await send("POST", "imports/dry-run", 403, { csv: header }, ordinary);
    const template = await send("GET", "imports/template", 200);
    assert.match(template.headers["content-type"], /^text\/csv/);
    assert.match(template.headers["content-disposition"], /observations\.csv/);
    assert.equal(template.body.trim(), header);
    const options = (
      await send(
        "GET",
        `options?chartDate=${days[0]}&q=${spotify.externalId}`,
        200,
      )
    ).json();
    assert.equal(options.dataset, "fixture");
    assert.ok(options.dates.includes(days[0]));
    assert.deepEqual(
      options.recordings.map(({ id, platform }) => ({ id, platform })),
      [{ id: spotify.id, platform: "SPOTIFY" }],
    );

    const preview = (await send("POST", "preview", 200, first)).json();
    assert.equal(preview.status, "baseline");
    assert.equal(preview.cutoffAt, "2025-03-21T00:00:00.000Z");
    assert.equal(preview.dailyDelta, null);
    const confirmation = {
      ...first,
      previewKey: preview.previewKey,
      reason: "Confirm a synthetic initial reading.",
    };
    const result = (await send("POST", "confirm", 201, confirmation)).json();
    assert.equal(result.status, "selected");
    assert.ok(result.decisionId);
    const again = (await send("POST", "confirm", 201, confirmation)).json();
    assert.equal(again.id, result.id);
    assert.equal(again.replayed, true);
    await send("POST", "confirm", 409, {
      ...confirmation,
      reason: "Changed reason",
    });

    const low = observation(spotify, days[1], "9007199254740999");
    const regression = (await send("POST", "preview", 200, low)).json();
    assert.equal(regression.status, "regression");
    assert.equal(regression.dailyDelta, null);
    assert.deepEqual(regression.previous, {
      chartDate: days[0],
      count: first.count,
      seriesKey: first.seriesKey,
    });
    const isolated = (
      await send("POST", "confirm", 201, {
        ...low,
        previewKey: regression.previewKey,
        reason: "Preserve the fictional anomaly.",
      })
    ).json();
    assert.equal(isolated.status, "quarantined");
    assert.equal(isolated.decisionId, null);

    const early = csvRow(spotify, days[1], "9007199254741025");
    const later = csvRow(spotify, days[2], "9007199254741025");
    const csv = [header, later, early, early].join("\r\n");
    const dryRun = (await send("POST", "imports/dry-run", 201, { csv })).json();
    assert.equal(dryRun.status, "ready");
    assert.equal(dryRun.summary.valid, 2);
    assert.equal(dryRun.summary.duplicates, 1);
    assert.deepEqual(
      dryRun.rows.map((row) => row.dailyDelta),
      ["0", "25", null],
    );
    assert.equal(
      await owner.streamSnapshot.count({
        where: { sourceKey: { startsWith: `admin-csv:${dryRun.id}:` } },
      }),
      0,
    );
    const repeated = (
      await send("POST", "imports/dry-run", 201, { csv })
    ).json();
    assert.equal(repeated.id, dryRun.id);
    await send("GET", `imports/${dryRun.id}`, 404, undefined, other);
    await send(
      "POST",
      `imports/${dryRun.id}/commit`,
      404,
      { confirmed: true },
      other,
    );
    await send("POST", `imports/${dryRun.id}/commit`, 400, {
      confirmed: false,
    });
    const commits = (
      await Promise.all([
        send("POST", `imports/${dryRun.id}/commit`, 200, { confirmed: true }),
        send("POST", `imports/${dryRun.id}/commit`, 200, { confirmed: true }),
      ])
    ).map((response) => response.json());
    assert.deepEqual(commits.map(({ replayed }) => replayed).sort(), [
      false,
      true,
    ]);
    assert.ok(
      commits.every(
        ({ imported, duplicates }) => imported === 2 && duplicates === 1,
      ),
    );
    const stored = await owner.streamSnapshot.findMany({
      where: { sourceKey: { startsWith: `admin-csv:${dryRun.id}:` } },
      select: { count: true },
    });
    assert.deepEqual(stored, [
      { count: 9007199254741025n },
      { count: 9007199254741025n },
    ]);

    const invalidCsv = [
      header,
      csvRow(spotify, days[3], "9223372036854775808", { platform: "INVALID" }),
      csvRow(spotify, "2025-02-30", "1"),
      csvRow(spotify, days[2], "55"),
      csvRow(spotify, days[3], "1", { externalId: "fictional-unregistered" }),
    ].join("\n");
    const invalid = (
      await send("POST", "imports/dry-run", 201, { csv: invalidCsv })
    ).json();
    assert.equal(invalid.status, "invalid");
    for (const field of [
      "invalidCounts",
      "invalidDates",
      "invalidPlatforms",
      "conflicts",
      "unknownRecordings",
    ])
      assert.equal(invalid.summary[field], 1, field);
    await send("POST", `imports/${invalid.id}/commit`, 422, {
      confirmed: true,
    });

    const gap = observation(spotify, days[4], "9007199254741060");
    const gapPreview = (await send("POST", "preview", 200, gap)).json();
    assert.equal(gapPreview.status, "gap");
    assert.equal(gapPreview.dailyDelta, null);
    const staleCsv = [
      header,
      csvRow(soundcloud, days[0], "100"),
      csvRow(spotify, days[4], gap.count),
    ].join("\n");
    const stale = (
      await send("POST", "imports/dry-run", 201, { csv: staleCsv })
    ).json();
    assert.equal(stale.status, "ready");
    await send("POST", "confirm", 201, {
      ...gap,
      previewKey: gapPreview.previewKey,
      reason: "Record the verified cumulative value after the gap.",
    });
    await send("POST", `imports/${stale.id}/commit`, 409, { confirmed: true });
    assert.equal(
      await owner.streamSnapshot.count({
        where: { sourceKey: { startsWith: `admin-csv:${stale.id}:` } },
      }),
      0,
    );

    const replacement = { ...first, count: "9007199254741001", replace: true };
    const replacementPreview = (
      await send("POST", "preview", 200, replacement)
    ).json();
    assert.equal(replacementPreview.currentDecisionId, result.decisionId);
    assert.equal(replacementPreview.status, "baseline");
    const corrected = (
      await send("POST", "confirm", 201, {
        ...replacement,
        previewKey: replacementPreview.previewKey,
        reason: "Correct the synthetic baseline.",
      })
    ).json();
    assert.notEqual(corrected.decisionId, result.decisionId);
    const prior = await owner.snapshotDecision.findUnique({
      where: { id: result.decisionId },
    });
    const current = await owner.snapshotDecision.findUnique({
      where: { id: corrected.decisionId },
    });
    assert.equal(current.previousDecisionId, prior.id);
  },
);

test(
  "authorized-mode intake requires matching rights and never selects fixture evidence",
  { timeout: 45_000, skip: !authorizedOwnerUrl || !authorizedRuntimeUrl },
  async (t) => {
    const fixture = await openApiFixture(authorizedRuntimeUrl, "intake-rights");
    const owner = openDatabase(authorizedOwnerUrl);
    t.after(fixture.close);
    t.after(() => owner.$disconnect());
    const operator = await fixture.provision({ role: "administrator" });
    const send = sender(fixture, operator);
    const [day] = ["2025-04-23"];
    const [recording] = await seed(
      owner,
      fixture,
      operator,
      [day],
      ["SPOTIFY"],
    );
    const reading = observation(recording, day, "1000");
    const denied = (await send("POST", "preview", 200, reading)).json();
    assert.equal(denied.canConfirm, false);
    assert.equal(denied.warnings[0].code, "invalid_authorization");
    await send("POST", "confirm", 422, {
      ...reading,
      previewKey: denied.previewKey,
      reason: "Missing rights cannot be confirmed.",
    });
    const authorization = await owner.sourceAuthorizationVersion.create({
      data: {
        recordingId: recording.id,
        source: "manual",
        seriesKey: reading.seriesKey,
        validFrom: new Date("2025-04-01T00:00:00Z"),
        approvedBy: operator.id,
        evidenceRef: "fictional-authorized-scope-test",
        mayPublish: false,
      },
    });
    const allowed = { ...reading, authorizationId: authorization.id };
    const approved = (await send("POST", "preview", 200, allowed)).json();
    assert.equal(approved.canConfirm, true);
    assert.equal(approved.dailyDelta, null);
    assert.equal(approved.warnings[0].code, "private_rights");
    const receipt = (
      await send("POST", "confirm", 201, {
        ...allowed,
        previewKey: approved.previewKey,
        reason: "Confirm a scoped synthetic private reading.",
      })
    ).json();
    const saved = await owner.streamSnapshot.findUnique({
      where: { id: receipt.id },
    });
    assert.equal(saved.source, "manual");
    assert.equal(saved.authorizationId, authorization.id);
  },
);
