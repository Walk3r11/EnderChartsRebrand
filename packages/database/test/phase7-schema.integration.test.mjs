import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import test from "node:test";
import pg from "pg";

const variables = [
  "DATABASE_PHASE7_TEST_URL",
  "DATABASE_PHASE7_APP_TEST_URL",
  "DATABASE_PHASE7_WORKER_TEST_URL",
];
const [ownerUrl, apiUrl, workerUrl] = variables.map((name) => {
  const value = process.env[name];
  if (!value)
    throw new Error(`Set ${name} to a disposable Phase 7 fixture database.`);
  const url = new URL(value);
  assert.match(url.pathname, /^\/endercharts_fixture_[a-z0-9_]+$/);
  assert.ok(["127.0.0.1", "[::1]", "localhost"].includes(url.hostname));
  return url;
});
assert.equal(ownerUrl.host + ownerUrl.pathname, apiUrl.host + apiUrl.pathname);
assert.equal(
  ownerUrl.host + ownerUrl.pathname,
  workerUrl.host + workerUrl.pathname,
);
assert.equal(
  new Set([ownerUrl.username, apiUrl.username, workerUrl.username]).size,
  3,
);

async function withDatabase(url, run) {
  const client = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 3_000,
    query_timeout: 5_000,
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function expectRejected(client, sql, values, code) {
  await client.query("SAVEPOINT invalid_write");
  try {
    await assert.rejects(client.query(sql, values), { code });
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT invalid_write");
    await client.query("RELEASE SAVEPOINT invalid_write");
  }
}

async function seedCalendar(client) {
  const [
    calendar,
    methodology,
    opening,
    closing,
    period,
    recording,
    unrelated,
    authorization,
    schedule,
  ] = Array.from({ length: 9 }, randomUUID);
  await client.query("INSERT INTO chart_calendars (id, key) VALUES ($1, $2)", [
    calendar,
    "collection-" + calendar,
  ]);
  await client.query(
    `INSERT INTO methodology_versions
      (id, calendar_id, version, time_zone, cutoff_local_time, observation_tolerance_minutes, approved_at)
    VALUES ($1, $2, 1, 'UTC', '00:00:00', 30, now())`,
    [methodology, calendar],
  );
  await client.query(
    `INSERT INTO tracking_boundaries (id, calendar_id, boundary_date, cutoff_at, window_end_at)
     VALUES ($1, $3, '2026-01-01', '2026-01-01T00:00:00Z', '2026-01-01T00:30:00Z'),
            ($2, $3, '2026-01-02', '2026-01-02T00:00:00Z', '2026-01-02T00:30:00Z')`,
    [opening, closing, calendar],
  );
  await client.query(
    `INSERT INTO tracking_periods
      (id, calendar_id, methodology_version_id, chart_date, opening_boundary_id, closing_boundary_id)
     VALUES ($1, $2, $3, '2026-01-01', $4, $5)`,
    [period, calendar, methodology, opening, closing],
  );
  await client.query(
    `INSERT INTO platform_recordings (id, platform, external_id)
     VALUES ($1, 'spotify', $3), ($2, 'soundcloud', $4)`,
    [recording, unrelated, "provider-" + recording, "provider-" + unrelated],
  );
  await client.query(
    `INSERT INTO source_authorization_versions
      (id, recording_id, source, series_key, valid_from, approved_by, evidence_ref, may_publish)
     VALUES ($1, $2, 'manual', 'schema-test', '2025-12-01T00:00:00Z',
             'fixture-operator', 'fixture-evidence', true)`,
    [authorization, recording],
  );
  await client.query(
    "INSERT INTO collection_schedules (id, calendar_id, methodology_version_id, enabled) VALUES ($1, $2, $3, true)",
    [schedule, calendar, methodology],
  );
  return { schedule, period, closing, recording, unrelated, authorization };
}

test("worker permissions support durable work and deny access to publication and account writes", async () => {
  await withDatabase(workerUrl, async (worker) => {
    const providers = await worker.query(
      "SELECT key FROM collection_providers ORDER BY key",
    );
    assert.deepEqual(
      providers.rows.map(({ key }) => key),
      ["fixture", "soundcloud", "spotify"],
    );
    await worker.query(
      "UPDATE collection_providers SET rate_window_count = rate_window_count WHERE false",
    );
    await worker.query(
      "INSERT INTO chart_editions (chart_definition_id, period_id, revision, input_digest, state, coverage, metric_basis) SELECT chart_definition_id, period_id, revision, input_digest, state, coverage, metric_basis FROM chart_editions WHERE false",
    );
    for (const sql of [
      "SELECT reason FROM chart_publications LIMIT 0",
      "INSERT INTO chart_publications DEFAULT VALUES",
      "UPDATE chart_publication_heads SET edition_id = edition_id WHERE false",
      "INSERT INTO source_authorization_versions DEFAULT VALUES",
      "INSERT INTO collection_source_revocations DEFAULT VALUES",
      "UPDATE collection_schedules SET enabled = true WHERE false",
      "SELECT id FROM users LIMIT 0",
      "SELECT grant_endercharts_worker_runtime(current_user::regrole)",
    ]) {
      await assert.rejects(worker.query(sql), { code: "42501" });
    }
  });
  await withDatabase(apiUrl, async (api) => {
    await api.query("SELECT id FROM collection_jobs LIMIT 0");
    await api.query(
      "SELECT publication_id FROM publication_revalidations LIMIT 0",
    );
    await api.query(
      "UPDATE collection_schedules SET enabled = false WHERE false",
    );
    await assert.rejects(
      api.query(
        "UPDATE collection_providers SET rate_window_count = 999 WHERE false",
      ),
      { code: "42501" },
    );
  });
});

test("PostgreSQL pins each job to the approved calendar, recording, authorization and unique outbox intent", async () => {
  await withDatabase(ownerUrl, async (owner) => {
    await owner.query("BEGIN");
    try {
      const { schedule, period, closing, recording, unrelated, authorization } =
        await seedCalendar(owner);
      const insertRun = `INSERT INTO collection_runs
        (schedule_id, period_id, boundary_id, chart_date, window_opens_at, window_closes_at)
        VALUES ($1, $2, $3, '2026-01-01', '2026-01-02T00:00:00Z', $4)
        RETURNING id`;
      const runArgs = [schedule, period, closing, "2026-01-02T00:30:00Z"];
      await expectRejected(
        owner,
        insertRun,
        [...runArgs.slice(0, 3), "2026-01-02T00:31:00Z"],
        "23514",
      );
      const {
        rows: [{ id: run }],
      } = await owner.query(insertRun, runArgs);
      await expectRejected(owner, insertRun, runArgs, "23505");

      const insertJob = `INSERT INTO collection_jobs
        (run_id, kind, provider_key, recording_id, authorization_id, request_key)
        VALUES ($1, 'collect', 'fixture', $2, $3, $4) RETURNING id`;
      await expectRejected(
        owner,
        insertJob,
        [run, unrelated, authorization, "other-recording"],
        "23514",
      );
      await expectRejected(
        owner,
        insertJob,
        [run, unrelated, null, "missing-permission"],
        "23514",
      );
      const {
        rows: [{ id: job }],
      } = await owner.query(insertJob, [
        run,
        recording,
        authorization,
        "unique-job",
      ]);
      await expectRejected(
        owner,
        insertJob,
        [run, recording, authorization, "new-request-key"],
        "23505",
      );
      await expectRejected(
        owner,
        "UPDATE collection_jobs SET status = 'running' WHERE id = $1",
        [job],
        "23514",
      );
      const insertEvent =
        "INSERT INTO collection_outbox (event_key, kind, job_id) VALUES ('ready-fixture-job', 'job.ready', $1)";
      await owner.query(insertEvent, [job]);
      await expectRejected(owner, insertEvent, [job], "23505");
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

test("revocation blocks new observation evidence and decisions without changing previous decisions", async () => {
  await withDatabase(ownerUrl, async (owner) => {
    await owner.query("BEGIN");
    try {
      const { closing, recording, authorization } = await seedCalendar(owner);
      const {
        rows: [{ id: slot }],
      } = await owner.query(
        "INSERT INTO snapshot_slots (recording_id, boundary_id) VALUES ($1, $2) RETURNING id",
        [recording, closing],
      );
      const insertObservation = `INSERT INTO stream_snapshots
        (slot_id, source, source_key, count, series_key, observed_at, effective_at, time_basis,
         validation_status, actor, evidence_ref, authorization_id)
        VALUES ($1, 'manual', $2, '9007199254740993', 'schema-test', '2026-01-02T00:00:00Z',
                '2026-01-02T00:00:00Z', 'observed', 'valid', 'fixture-operator', 'fixture-evidence', $3)
        RETURNING id, count::text AS count`;
      const {
        rows: [observation],
      } = await owner.query(insertObservation, [
        slot,
        "initial-counter",
        authorization,
      ]);
      assert.equal(observation.count, "9007199254740993");
      const {
        rows: [{ id: decision }],
      } = await owner.query(
        `INSERT INTO snapshot_decisions (slot_id, sequence, observation_id, actor, reason)
         VALUES ($1, 1, $2, 'fixture-operator', 'Verified practice evidence') RETURNING id`,
        [slot, observation.id],
      );
      await owner.query(
        "INSERT INTO collection_source_revocations (authorization_id, actor_id, reason) VALUES ($1, 'fixture-operator', 'Fixture grant revoked')",
        [authorization],
      );
      await expectRejected(
        owner,
        insertObservation,
        [slot, "later-counter", authorization],
        "23514",
      );
      await expectRejected(
        owner,
        `INSERT INTO snapshot_decisions (slot_id, sequence, observation_id, previous_decision_id, actor, reason)
         VALUES ($1, 2, $2, $3, 'fixture-operator', 'Replay after revocation')`,
        [slot, observation.id, decision],
        "23514",
      );
      await expectRejected(
        owner,
        "DELETE FROM collection_source_revocations WHERE authorization_id = $1",
        [authorization],
        "55000",
      );
      const { rows } = await owner.query(
        "SELECT id FROM snapshot_decisions WHERE slot_id = $1",
        [slot],
      );
      assert.deepEqual(rows, [{ id: decision }]);
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

test("a concurrent source revocation wins before a waiting worker can append", async () => {
  await withDatabase(ownerUrl, async (owner) => {
    const { closing, recording, authorization } = await seedCalendar(owner);
    const {
      rows: [{ id: slot }],
    } = await owner.query(
      "INSERT INTO snapshot_slots (recording_id, boundary_id) VALUES ($1, $2) RETURNING id",
      [recording, closing],
    );
    await withDatabase(apiUrl, async (api) => {
      await api.query("BEGIN");
      try {
        await api.query(
          "INSERT INTO collection_source_revocations (authorization_id, actor_id, reason) VALUES ($1, 'fixture-operator', 'Concurrent fixture revocation')",
          [authorization],
        );
        await withDatabase(workerUrl, async (worker) => {
          const {
            rows: [{ pid }],
          } = await worker.query("SELECT pg_backend_pid() AS pid");
          const sourceKey = "worker-" + randomUUID();
          const append = worker
            .query(
              `INSERT INTO stream_snapshots
                (slot_id, source, source_key, count, series_key, observed_at, effective_at,
                 time_basis, validation_status, actor, evidence_ref, authorization_id)
               VALUES ($1, 'manual', $2, 0, 'schema-test', '2026-01-02T00:00:00Z',
                       '2026-01-02T00:00:00Z', 'observed', 'valid', 'fixture-worker',
                       'fictional-evidence', $3)`,
              [slot, sourceKey, authorization],
            )
            .then(
              () => "accepted",
              (error) => error.code,
            );
          let waiting = false;
          for (let attempt = 0; attempt < 40 && !waiting; attempt++) {
            const { rows } = await owner.query(
              "SELECT 1 FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND NOT granted",
              [pid],
            );
            waiting = rows.length === 1;
            if (!waiting)
              await new Promise((resolve) => setTimeout(resolve, 15));
          }
          await api.query("COMMIT");
          assert.equal(await append, "23514");
          assert.equal(
            waiting,
            true,
            "worker must wait on the chart input lock",
          );
          const { rows } = await owner.query(
            "SELECT id FROM stream_snapshots WHERE source_key = $1",
            [sourceKey],
          );
          assert.deepEqual(rows, []);
        });
      } finally {
        await api.query("ROLLBACK");
      }
    });
  });
});
