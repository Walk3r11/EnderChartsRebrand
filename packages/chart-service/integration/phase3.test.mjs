import assert from "node:assert/strict";
import test from "node:test";
import {
  ChartService,
  createPostgresChartStore,
  registerTrackingDay,
} from "@endercharts/chart-service";
import {
  appendObservation,
  createDatabase,
  selectObservation,
} from "@endercharts/database";
import { seedFictionalCatalog } from "../fixtures/scenario.mjs";

const databaseUrl = process.env.DATABASE_PHASE3_TEST_URL;
if (!databaseUrl)
  throw new Error(
    "Set DATABASE_PHASE3_TEST_URL to a fresh migrated fixture database.",
  );
const qaConnection = new URL(databaseUrl);
qaConnection.searchParams.set("options", "-c TimeZone=Europe/Sofia");
const databaseName = qaConnection.pathname.slice(1);
if (!/^endercharts_fixture_[a-zA-Z0-9_]+$/.test(databaseName)) {
  throw new Error("The Phase 3 suite requires a disposable fixture database.");
}

const hot = "ender-hot-100";
const albums = "ender-200";

function approval(requestKey, expectedEditionId = null) {
  return {
    actor: "fixture-reviewer",
    reason: "Verified synthetic QA evidence",
    requestKey,
    expectedEditionId,
  };
}

async function putDay(fixture, date, counts) {
  for (const [name, count] of Object.entries(counts)) {
    await fixture.put(
      fixture.recordings[name],
      date,
      count,
      `qa:${name}:${date}`,
    );
  }
}

async function readHeads(db, chart) {
  return await db.$queryRaw`
    SELECT to_char(p.chart_date, 'YYYY-MM-DD') AS date, h.edition_id AS id
    FROM chart_publication_heads h
    JOIN tracking_periods p ON p.id = h.period_id
    JOIN chart_definitions c ON c.id = h.chart_definition_id
    WHERE c.key = ${chart}
    ORDER BY p.chart_date
  `;
}

async function readAudit(db) {
  const [audit] = await db.$queryRaw`
    SELECT (SELECT count(*) FROM chart_publications) AS publications,
           (SELECT count(*) FROM chart_publication_requests) AS requests,
           (SELECT count(*) FROM chart_editions) AS editions,
           (SELECT count(*) FROM chart_outbox) AS outbox
  `;
  return audit;
}

function receiveDeferred() {
  return Promise.withResolvers();
}

function blockingStore(store, ready, gate) {
  return {
    transaction: (run) =>
      store.transaction((tx) =>
        run({
          ...tx,
          publishBatch: async (items, command) => {
            const record = await tx.publishBatch(items, command);
            ready.resolve(record);
            if (await gate.promise)
              throw new Error("Synthetic failure after database writes");
            return record;
          },
        }),
      ),
  };
}

test(
  "Phase 3 PostgreSQL fixture integration",
  { timeout: 120_000 },
  async (t) => {
    const db = createDatabase({
      url: qaConnection.toString(),
      maxConnections: 10,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 10_000,
    });
    t.after(() => db.$disconnect());
    const [attached] =
      await db.$queryRaw`SELECT current_database()::text AS name`;
    assert.equal(attached.name, databaseName);
    const [session] =
      await db.$queryRaw`SELECT current_setting('TimeZone') AS timezone`;
    assert.equal(session.timezone, "Europe/Sofia");

    const dates = Array.from({ length: 11 }, (_, index) =>
      new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
    );
    const policy = {
      recordingsBasisPoints: 7_000,
      tracksBasisPoints: 6_600,
      releasesBasisPoints: 6_600,
      priorRankAtMost: 0,
      sevenDayStreamsAtLeast: "100000",
    };
    const fixture = await seedFictionalCatalog(db, {
      dates,
      provisionalPolicy: { [hot]: policy, [albums]: policy },
    });
    const [d0, d1, d2, d3, d4] = fixture.dates;
    assert.ok(d4, "The fixture must define five consecutive chart dates");
    const { tracks, families, recordings } = fixture;
    const store = createPostgresChartStore(db, "fixture");
    const charts = new ChartService(store);

    await t.test(
      "concurrent ingestion replays identical evidence and accepts one competing selection",
      async () => {
        await assert.rejects(
          new ChartService(createPostgresChartStore(db)).generate(hot, d0),
          /dataset/i,
        );

        const requests = await Promise.all(
          Array.from({ length: 4 }, () =>
            fixture.put(
              recordings.amberSpotify,
              d0,
              1_000n,
              "qa:baseline-same",
              { select: false },
            ),
          ),
        );
        assert.equal(
          new Set(requests.map(({ observationId }) => observationId)).size,
          1,
        );
        assert.equal(new Set(requests.map(({ slotId }) => slotId)).size, 1);
        const [same] = requests;
        await assert.rejects(
          fixture.put(recordings.amberSpotify, d0, 1_001n, "qa:baseline-same", {
            select: false,
          }),
        );

        const alternative = await fixture.put(
          recordings.amberSpotify,
          d0,
          1_000n,
          "qa:baseline-competing",
          { select: false },
        );
        assert.equal(alternative.slotId, same.slotId);
        assert.notEqual(alternative.observationId, same.observationId);
        const raced = await Promise.allSettled(
          [same, alternative].map((option) =>
            selectObservation(db, {
              slotId: option.slotId,
              observationId: option.observationId,
              expectedDecisionId: null,
              actor: "fixture-reviewer",
              reason: "Concurrent baseline review",
            }),
          ),
        );
        assert.equal(
          raced.filter(({ status }) => status === "fulfilled").length,
          1,
        );
        assert.equal(
          raced.filter(({ status }) => status === "rejected").length,
          1,
        );
        const [history] = await db.$queryRaw`
      SELECT (SELECT count(*) FROM stream_snapshots WHERE slot_id = ${same.slotId}::uuid) AS observations,
             (SELECT count(*) FROM snapshot_decisions WHERE slot_id = ${same.slotId}::uuid) AS decisions
    `;
        assert.deepEqual(history, { observations: 2n, decisions: 1n });
        await assert.rejects(db.$executeRaw`
      UPDATE stream_snapshots SET count = count + 1 WHERE id = ${same.observationId}::uuid
    `);
      },
    );

    await t.test(
      "baseline counts contribute no rank and duplicate generation and publication are durable",
      async () => {
        await putDay(fixture, d0, {
          amberSoundcloud: 500n,
          birchSpotify: 700n,
          cometSoundcloud: 400n,
        });
        for (const chart of [hot, albums]) {
          const baseline = await charts.generate(chart, d0);
          assert.equal(baseline.state, "finalizable");
          assert.deepEqual(baseline.entries, []);
          await charts.publish(
            chart,
            d0,
            baseline.id,
            approval(`qa:${chart}:baseline`),
          );
        }

        await putDay(fixture, d1, {
          amberSpotify: 1_130n,
          amberSoundcloud: 560n,
          birchSpotify: 850n,
          cometSoundcloud: 430n,
        });
        const runs = await Promise.all(
          Array.from({ length: 4 }, () => charts.generate(hot, d1)),
        );
        const [edition] = runs;
        assert.equal(new Set(runs.map(({ id }) => id)).size, 1);
        assert.equal(edition.state, "finalizable");
        assert.deepEqual(
          edition.entries.map(({ subjectId, combined, debut }) => [
            subjectId,
            combined,
            debut,
          ]),
          [
            [tracks.amber, 190n, true],
            [tracks.birch, 150n, true],
            [tracks.comet, 30n, true],
          ],
        );
        assert.deepEqual(edition.entries[0].lifetime, {
          spotify: 1_130n,
          soundcloud: 560n,
          combined: 1_690n,
        });

        const publish = approval("qa:hot:d1");
        const requests = await Promise.all(
          runs.map(({ id }) => charts.publish(hot, d1, id, publish)),
        );
        assert.ok(
          requests.every(
            ({ editions }) => editions[0].editionId === edition.id,
          ),
        );
        const [result] = requests;
        assert.equal(result.editions[0].state, "finalized");
        assert.equal((await readAudit(db)).publications, 3n);
        await assert.rejects(
          charts.publish(hot, d1, edition.id, {
            ...publish,
            reason: "Different input with the same request key",
          }),
          { code: "conflict" },
        );

        const release = await charts.generate(albums, d1);
        assert.deepEqual(
          release.entries.map(({ subjectId, combined }) => [
            subjectId,
            combined,
          ]),
          [
            [families.amber, 190n],
            [families.birch, 150n],
            [families.comet, 30n],
          ],
        );
        await charts.publish(albums, d1, release.id, approval("qa:albums:d1"));
      },
    );

    await t.test(
      "missing platform counts remain absent and prevent finalization until reviewed",
      async () => {
        await putDay(fixture, d2, {
          amberSpotify: 1_160n,
          birchSpotify: 1_010n,
          cometSoundcloud: 470n,
        });
        const draft = await charts.generate(hot, d2);
        assert.equal(draft.state, "incomplete");
        assert.equal(draft.coverage.provisionalThresholdsMet, true);
        assert.ok(
          draft.coverage.significance.some(
            ({ subjectId, reasons }) =>
              subjectId === tracks.amber && reasons.includes("unknown-impact"),
          ),
        );
        assert.equal(
          draft.entries.some(({ subjectId }) => subjectId === tracks.amber),
          false,
        );
        assert.ok(
          draft.coverage.tracks.missing.some(
            ({ id, reasons }) =>
              id === tracks.amber && reasons.includes("missing-current"),
          ),
        );
        await assert.rejects(
          charts.publish(hot, d2, draft.id, approval("qa:blocked-gap")),
          { code: "publication_blocked" },
        );
        assert.equal((await readHeads(db, hot)).at(-1).date, d1);

        await putDay(fixture, d2, { amberSoundcloud: 620n });
        await assert.rejects(
          charts.publish(hot, d2, draft.id, approval("qa:stale-gap")),
          { code: "conflict" },
        );
        for (const chart of [hot, albums]) {
          const edition = await charts.generate(chart, d2);
          assert.equal(edition.state, "finalizable");
          assert.deepEqual(
            edition.entries.map(({ rank, combined }) => [rank, combined]),
            [
              [1, 160n],
              [2, 90n],
              [3, 40n],
            ],
          );
          await charts.publish(
            chart,
            d2,
            edition.id,
            approval(`qa:${chart}:d2`),
          );
        }
      },
    );

    await t.test(
      "historical inputs preserve zero, rank movement, peak history, and re-entry",
      async () => {
        await putDay(fixture, d3, {
          amberSpotify: 1_160n,
          amberSoundcloud: 620n,
          birchSpotify: 1_110n,
          cometSoundcloud: 540n,
        });
        await putDay(fixture, d4, {
          amberSpotify: 1_260n,
          amberSoundcloud: 680n,
          birchSpotify: 1_220n,
          cometSoundcloud: 670n,
        });
        for (const day of [d3, d4]) {
          for (const chart of [hot, albums]) {
            const edition = await charts.generate(chart, day);
            assert.equal(edition.state, "finalizable");
            const amberId = chart === hot ? tracks.amber : families.amber;
            const amber = edition.entries.find(
              ({ subjectId }) => subjectId === amberId,
            );
            if (day === d3) {
              assert.equal(amber, undefined);
              assert.equal(edition.coverage.recordings.verified, 4);
            } else {
              assert.equal(amber.rank, 1);
              assert.equal(amber.previousRank, null);
              assert.equal(amber.peakRank, 1);
              assert.equal(amber.daysOnChart, 3);
              assert.equal(amber.daysAtNumberOne, 2);
              assert.equal(amber.reentry, true);
              assert.equal(amber.gained.combined, 440n);
            }
            await charts.publish(
              chart,
              day,
              edition.id,
              approval(`qa:${chart}:${day}`),
            );
          }
        }
      },
    );

    await t.test(
      "a failed correction rolls back all writes and readers see either entire chart revision history",
      async () => {
        const before = await readHeads(db, hot);
        const beforeAlbums = await readHeads(db, albums);
        const anchor = before.find(({ date }) => date === d1);
        const [, d1Period] = fixture.days;
        const [snapshot] = await db.$queryRaw`
      SELECT sp.id AS slot, d.id AS decision, d.observation_id AS observation
      FROM snapshot_slots sp
      JOIN snapshot_decisions d ON d.slot_id = sp.id
      WHERE sp.recording_id = ${recordings.amberSpotify}::uuid AND sp.boundary_id = ${d1Period.closingBoundaryId}::uuid
      ORDER BY d.sequence DESC LIMIT 1
    `;

        const replacement = await fixture.put(
          recordings.amberSpotify,
          d1,
          1_050n,
          "qa:correction",
          { expectedDecisionId: snapshot.decision },
        );
        assert.equal(replacement.slotId, snapshot.slot);
        assert.notEqual(replacement.observationId, snapshot.observation);
        const [original] =
          await db.$queryRaw`SELECT count FROM stream_snapshots WHERE id = ${snapshot.observation}::uuid`;
        assert.equal(original.count, 1_130n);

        const beforeAudit = await readAudit(db);
        for (const fail of [true, false]) {
          const ready = receiveDeferred();
          const gate = receiveDeferred();
          const orchestrator = new ChartService(
            blockingStore(store, ready, gate),
          );
          const request = approval("qa:historical-correction", anchor.id);
          const result = orchestrator.correct(hot, d1, request);
          // Propagate an early failure instead of hanging on the transaction barrier.
          try {
            const preview = await Promise.race([ready.promise, result]);
            assert.deepEqual(
              preview.editions.map(({ date }) => date),
              [d1, d2, d3, d4],
            );
            assert.ok(
              preview.editions.every(({ state }) => state === "corrected"),
            );
            assert.deepEqual(await readHeads(db, hot), before);
            assert.deepEqual(await readAudit(db), beforeAudit);
          } finally {
            gate.resolve(fail);
          }
          if (fail) {
            await assert.rejects(
              result,
              /Synthetic failure after database writes/,
            );
            assert.deepEqual(await readHeads(db, hot), before);
            assert.deepEqual(await readAudit(db), beforeAudit);
          } else {
            const committed = await result;
            const after = await readHeads(db, hot);
            assert.deepEqual(after, [
              before[0],
              ...committed.editions.map(({ date, editionId }) => ({
                date,
                id: editionId,
              })),
            ]);
            assert.deepEqual(await readHeads(db, albums), beforeAlbums);
            const audit = await readAudit(db);
            assert.equal(audit.publications - beforeAudit.publications, 4n);
            assert.equal(audit.requests - beforeAudit.requests, 1n);
            assert.equal(audit.outbox - beforeAudit.outbox, 4n);
            assert.deepEqual(await charts.correct(hot, d1, request), committed);
            await assert.rejects(
              charts.correct(
                hot,
                d1,
                approval("qa:stale-correction", anchor.id),
              ),
              { code: "conflict" },
            );
            const changed = await store.transaction((tx) =>
              tx.getEdition(after[1].id),
            );
            const originalEdition = await store.transaction((tx) =>
              tx.getEdition(anchor.id),
            );
            assert.equal(changed.entries[0].subjectId, tracks.birch);
            assert.equal(originalEdition.entries[0].subjectId, tracks.amber);
            const following = await store.transaction((tx) =>
              tx.getEdition(after[2].id),
            );
            assert.equal(following.entries[0].subjectId, tracks.amber);
            assert.equal(following.entries[0].combined, 170n);
            assert.equal(following.entries[0].rankChange, 1);
          }
        }
      },
    );

    await t.test(
      "a sufficient verified provisional chart stays private",
      async () => {
        for (let index = 5; index < fixture.dates.length; index++) {
          const elapsed = BigInt(index - 4);
          const data = {
            amberSpotify: 1_260n + 30n * elapsed,
            amberSoundcloud: 680n + 30n * elapsed,
            cometSoundcloud: 670n + 60n * elapsed,
          };
          if (index < fixture.dates.length - 1)
            data.birchSpotify = 1_220n + 50n * elapsed;
          await putDay(fixture, fixture.dates[index], data);
        }
        const pending = fixture.dates.at(-1);
        const beforeAudit = await readAudit(db);
        for (const chart of [hot, albums]) {
          const original = await readHeads(db, chart);
          const provisional = await charts.generate(chart, pending);
          assert.equal(provisional.state, "provisional");
          assert.equal(provisional.coverage.provisionalThresholdsMet, true);
          assert.deepEqual(provisional.coverage.significance, []);
          await assert.rejects(
            charts.publish(
              chart,
              pending,
              provisional.id,
              approval(`qa:${chart}:provisional`),
            ),
            { code: "publication_blocked" },
          );
          assert.deepEqual(await readHeads(db, chart), original);

          await assert.rejects(db.$executeRaw`
        INSERT INTO chart_publications
          (chart_definition_id, period_id, edition_id, status, request_key, actor, reason)
        SELECT chart_definition_id, period_id, id, 'finalized', ${`qa:${chart}:direct-provisional`},
               'fixture-reviewer', 'Synthetic fixture persistence guard check'
        FROM chart_editions
        WHERE id = ${provisional.id}::uuid
      `);
        }
        const afterAudit = await readAudit(db);
        assert.equal(afterAudit.publications, beforeAudit.publications);
        assert.equal(afterAudit.outbox, beforeAudit.outbox);
        assert.equal(afterAudit.requests, beforeAudit.requests);
      },
    );

    await t.test(
      "the observation ledger round-trips exact signed BIGINT limits",
      async () => {
        const largest = 9_223_372_036_854_775_807n;
        const inserted = await fixture.put(
          recordings.cometSoundcloud,
          d4,
          largest,
          "qa:bigint-exact",
          { select: false },
        );
        const [evidence] = await db.$queryRaw`
      SELECT count FROM stream_snapshots WHERE id = ${inserted.observationId}::uuid
    `;
        assert.equal(evidence.count, largest);
        await assert.rejects(
          fixture.put(
            recordings.cometSoundcloud,
            d4,
            largest + 1n,
            "qa:bigint-overflow",
            { select: false },
          ),
        );
        assert.equal(
          (await charts.generate(hot, d4)).entries[0].gained.combined,
          440n,
        );
      },
    );

    await t.test(
      "an empty future edition still cannot publish before cutoff",
      async () => {
        const future = new Date(Date.now() + 400 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const [policy] = await db.$queryRaw`
      SELECT methodology_version_id AS id FROM tracking_periods WHERE id = ${fixture.days[0].id}::uuid
    `;
        await registerTrackingDay(db, future, policy.id);
        await db.$executeRaw`
      UPDATE track_recording_assignments
      SET effective_until = ${future}::date
      WHERE effective_until IS NULL
    `;
        const futureDraft = await charts.generate(hot, future);
        assert.equal(futureDraft.state, "finalizable");
        assert.equal(futureDraft.coverage.tracks.expected, 0);
        assert.deepEqual(futureDraft.entries, []);
        await assert.rejects(
          charts.publish(
            hot,
            future,
            futureDraft.id,
            approval("qa:early-empty"),
          ),
          { code: "publication_blocked" },
        );
        assert.equal((await readHeads(db, hot)).at(-1).date, d4);
      },
    );
    await t.test(
      "authorized source evidence is scoped to recording, source and series",
      async () => {
        const day = fixture.days[4];
        const instant = new Date(day.closingAt.valueOf() + 60_000);
        const [grant] = await db.$queryRaw`
        INSERT INTO source_authorization_versions
          (recording_id, source, series_key, valid_from, approved_by, evidence_ref, may_publish)
        VALUES (${recordings.amberSpotify}::uuid, 'manual', 'synthetic-qa-manual',
          (${instant.toISOString()}::timestamptz - interval '1 day'),
          'fixture-reviewer', 'synthetic-grant', true)
        RETURNING id
      `;
        const input = {
          recordingId: recordings.amberSpotify,
          boundaryId: day.closingBoundaryId,
          source: "manual",
          sourceKey: "qa:manual-scope",
          count: 47n,
          seriesKey: "synthetic-qa-manual",
          observedAt: instant,
          effectiveAt: instant,
          timeBasis: "observed",
          validationStatus: "valid",
          actor: "fixture-reviewer",
          evidenceRef: "synthetic-counter",
          authorizationId: grant.id,
        };
        await assert.rejects(
          appendObservation(db, { ...input, authorizationId: null }),
        );
        await assert.rejects(
          appendObservation(db, {
            ...input,
            recordingId: recordings.birchSpotify,
          }),
        );
        await assert.rejects(
          appendObservation(db, { ...input, source: "spotify" }),
        );
        await assert.rejects(
          appendObservation(db, { ...input, seriesKey: "other-series" }),
        );
        const accepted = await appendObservation(db, input);
        const [saved] = await db.$queryRaw`
        SELECT source, count, authorization_id AS grant
        FROM stream_snapshots WHERE id = ${accepted.id}::uuid
      `;
        assert.deepEqual(saved, {
          source: "manual",
          count: 47n,
          grant: grant.id,
        });
      },
    );

    await t.test(
      "effective release attribution preserves historical catalog membership",
      async () => {
        const oldHead = (await readHeads(db, albums)).at(-1);
        await db.$transaction(async (tx) => {
          await tx.$executeRaw`
          INSERT INTO release_tracks (release_id, disc_number, track_number, track_id)
          SELECT id, 1, 2, ${tracks.amber}::uuid FROM releases WHERE family_id = ${families.birch}::uuid
        `;
          await tx.$executeRaw`
          UPDATE release_track_attributions SET effective_until = ${d4}::date
          WHERE track_id = ${tracks.amber}::uuid AND effective_until IS NULL
        `;
          await tx.$executeRaw`
          INSERT INTO release_track_attributions (track_id, family_id, effective_from)
          VALUES (${tracks.amber}::uuid, ${families.birch}::uuid, ${d4}::date)
        `;
        });
        const { days } = await store.transaction((tx) =>
          tx.loadTimeline(albums, d4),
        );
        assert.deepEqual(
          days
            .find(({ date }) => date === d3)
            .result.releases.get(families.amber).trackIds,
          [tracks.amber],
        );
        assert.deepEqual(
          new Set(
            days
              .find(({ date }) => date === d4)
              .result.releases.get(families.birch).trackIds,
          ),
          new Set([tracks.amber, tracks.birch]),
        );
        assert.deepEqual((await readHeads(db, albums)).at(-1), oldHead);
      },
    );
  },
);
