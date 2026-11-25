import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { checkDatabase, createDatabase } from "../dist/index.js";

const databaseUrl = process.env.DATABASE_TEST_URL;

if (!databaseUrl) {
  throw new Error(
    "Set DATABASE_TEST_URL to a migrated, disposable PostgreSQL 17 database.",
  );
}

test("connects to PostgreSQL with the generated client and reads the chart definitions", async () => {
  const db = createDatabase({
    url: databaseUrl,
    maxConnections: 1,
    connectionTimeoutMs: 3000,
    statementTimeoutMs: 3000,
  });

  try {
    assert.equal(await checkDatabase(db), true);
    assert.deepEqual(
      await db.chartDefinition.findMany({
        orderBy: { key: "asc" },
        select: { key: true, name: true, rankLimit: true },
      }),
      [
        { key: "ender-200", name: "Ender 200", rankLimit: 200 },
        { key: "ender-hot-100", name: "Ender Hot 100", rankLimit: 100 },
      ],
    );
  } finally {
    await db.$disconnect();
  }
});

const emptyDbUrl = process.env.DATABASE_UNMIGRATED_TEST_URL;

test(
  "reports an unmigrated database as unavailable",
  { skip: !emptyDbUrl },
  async () => {
    const db = createDatabase({
      url: emptyDbUrl,
      maxConnections: 1,
      connectionTimeoutMs: 3000,
      statementTimeoutMs: 3000,
    });

    try {
      assert.equal(await checkDatabase(db), false);
    } finally {
      await db.$disconnect();
    }
  },
);

test("enforces catalog identity, effective dates, and approved methodology in PostgreSQL", async () => {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 3000,
    query_timeout: 3000,
  });

  try {
    const connection = await pool.connect();

    async function rejectsStatement(sql, values, code) {
      await connection.query("SAVEPOINT expected_error");
      try {
        await assert.rejects(connection.query(sql, values), { code });
      } finally {
        await connection.query("ROLLBACK TO SAVEPOINT expected_error");
        await connection.query("RELEASE SAVEPOINT expected_error");
      }
    }

    try {
      await connection.query("BEGIN");
      const track = randomUUID();
      const otherTrack = randomUUID();
      const spotify = randomUUID();
      const otherSpotify = randomUUID();
      const soundCloud = randomUUID();
      const conflictingSpotify = randomUUID();
      const calendar = randomUUID();
      const methodology = randomUUID();
      const publicationDate = "2026-01-10";

      await connection.query(
        "INSERT INTO tracks (id, slug, title) VALUES ($1, $3, 'Fixture song'), ($2, $4, 'Other fixture')",
        [track, otherTrack, track, otherTrack],
      );
      await connection.query(
        `INSERT INTO platform_recordings (id, platform, external_id)
         VALUES ($1, 'spotify', $5), ($2, 'spotify', $6),
                ($3, 'soundcloud', $5), ($4, 'spotify', $7)`,
        [
          spotify,
          otherSpotify,
          soundCloud,
          conflictingSpotify,
          spotify,
          otherSpotify,
          conflictingSpotify,
        ],
      );
      await rejectsStatement(
        "INSERT INTO platform_recordings (platform, external_id) VALUES ('spotify', $1)",
        [spotify],
        "23505",
      );

      const assign = `INSERT INTO track_recording_assignments
        (track_id, recording_id, platform, effective_from, effective_until, is_primary)
        VALUES ($1, $2, $3, $4, $5, $6)`;
      await connection.query(assign, [
        track,
        spotify,
        "spotify",
        "2026-01-01",
        publicationDate,
        true,
      ]);
      await connection.query(assign, [
        track,
        otherSpotify,
        "spotify",
        publicationDate,
        null,
        true,
      ]);
      await connection.query(assign, [
        track,
        soundCloud,
        "soundcloud",
        publicationDate,
        null,
        true,
      ]);
      await connection.query(assign, [
        track,
        spotify,
        "spotify",
        publicationDate,
        null,
        false,
      ]);

      await rejectsStatement(
        assign,
        [otherTrack, spotify, "spotify", publicationDate, null, false],
        "23P01",
      );
      await rejectsStatement(
        assign,
        [track, spotify, "spotify", "2025-12-01", publicationDate, false],
        "23P01",
      );
      await rejectsStatement(
        assign,
        [track, conflictingSpotify, "soundcloud", publicationDate, null, false],
        "23503",
      );
      await rejectsStatement(
        assign,
        [track, spotify, "spotify", publicationDate, publicationDate, false],
        "23514",
      );
      await rejectsStatement(
        assign,
        [track, conflictingSpotify, "spotify", publicationDate, null, true],
        "23P01",
      );

      await connection.query(
        "INSERT INTO chart_calendars (id, key) VALUES ($1, $2)",
        [calendar, `fixture-${calendar}`],
      );
      await connection.query(
        `INSERT INTO methodology_versions
         (id, calendar_id, version, time_zone, cutoff_local_time, observation_tolerance_minutes)
         VALUES ($1, $2, 1, 'UTC', '00:00', 30)`,
        [methodology, calendar],
      );
      await connection.query(
        "UPDATE methodology_versions SET approved_at = now() WHERE id = $1",
        [methodology],
      );
      await rejectsStatement(
        "UPDATE methodology_versions SET cutoff_local_time = '01:00' WHERE id = $1",
        [methodology],
        "55000",
      );
      await rejectsStatement(
        "DELETE FROM methodology_versions WHERE id = $1",
        [methodology],
        "55000",
      );
    } finally {
      await connection.query("ROLLBACK");
      connection.release();
    }
  } finally {
    await pool.end();
  }
});

const runtimeDatabaseUrl = process.env.DATABASE_APP_TEST_URL;
const catalogWrites =
  process.env.DATABASE_APP_TEST_EXPECT_CATALOG_WRITES === "1";
test(
  "the API role can check readiness and has only its expected catalog grants",
  { skip: !runtimeDatabaseUrl },
  async () => {
    const app = createDatabase({
      url: runtimeDatabaseUrl,
      maxConnections: 1,
      connectionTimeoutMs: 3000,
      statementTimeoutMs: 3000,
    });
    try {
      assert.equal(await checkDatabase(app), true);
      const [permissions] = await app.$queryRaw`
      SELECT has_schema_privilege('public', 'CREATE') AS "create",
             has_table_privilege('public.tracks', 'INSERT') AS "insert",
             has_table_privilege('public.tracks', 'UPDATE') AS "update",
             has_table_privilege('public.tracks', 'DELETE') AS "delete",
             rolsuper AS superuser
      FROM pg_roles
      WHERE rolname = current_user
    `;
      assert.deepEqual(permissions, {
        create: false,
        insert: catalogWrites,
        update: catalogWrites,
        delete: false,
        superuser: false,
      });
    } finally {
      await app.$disconnect();
    }
  },
);
