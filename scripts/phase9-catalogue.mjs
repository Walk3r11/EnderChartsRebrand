import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(
  new URL("../packages/database/package.json", import.meta.url),
);
const { Client } = require("pg");
const stages = {
  small: { artists: 100, tracks: 1000, releases: 250 },
  medium: { artists: 1000, tracks: 10000, releases: 2500 },
  large: { artists: 10000, tracks: 100000, releases: 25000 },
};
const stage = process.argv[2];
const target = stages[stage];
const url = new URL(process.env.DIRECT_DATABASE_URL ?? "");
if (
  !target ||
  !["local", "test"].includes(process.env.APP_ENV ?? "") ||
  process.env.ENDERCHARTS_FIXTURES !== "1" ||
  !["postgresql:", "postgres:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  !new RegExp(`^/endercharts_fixture_public_phase9_${stage}_[a-z0-9_]+$`).test(
    url.pathname,
  ) ||
  url.search
) {
  throw new Error(
    "Use the matching empty Phase 9 loopback benchmark fixture database",
  );
}

const base = { artists: 21, tracks: 150, releases: 30 };
const db = new Client({
  connectionString: url.href,
  statement_timeout: 120_000,
});
await db.connect();
try {
  const {
    rows: [database],
  } = await db.query("SELECT current_database() AS name");
  if (database.name !== url.pathname.slice(1))
    throw new Error("Unexpected database");
  const existing = await db.query(
    "SELECT EXISTS (SELECT 1 FROM tracks) AS present",
  );
  if (existing.rows[0].present)
    throw new Error("The benchmark fixture must start empty");

  execFileSync(
    process.execPath,
    ["packages/chart-service/fixtures/admin-demo.mjs", "--public"],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: "inherit",
    },
  );

  await db.query("BEGIN");
  try {
    await db.query(`
      CREATE FUNCTION pg_temp.phase9_id(value text) RETURNS uuid
      LANGUAGE sql IMMUTABLE STRICT
      AS $$ SELECT overlay(overlay(md5(value) placing '4' from 13 for 1) placing 'a' from 17 for 1)::uuid $$
    `);
    await db.query(
      `
      INSERT INTO artists (id, slug, display_name, published_at)
      SELECT pg_temp.phase9_id('phase9-artist-' || n), 'phase9-artist-' || n,
             CASE WHEN n % 97 = 0 THEN 'Cerulean Circuit ' ELSE 'Fictional Ensemble ' END || n,
             TIMESTAMPTZ '2026-01-01T00:00:00Z'
      FROM generate_series(1, $1::integer) n
    `,
      [target.artists - base.artists],
    );
    await db.query(
      `
      INSERT INTO release_families (id, slug, title, published_at)
      SELECT pg_temp.phase9_id('phase9-family-' || n), 'phase9-family-' || n,
             CASE WHEN n % 97 = 0 THEN 'Cerulean Circuit ' ELSE 'Fictional Album ' END || n,
             TIMESTAMPTZ '2026-01-01T00:00:00Z'
      FROM generate_series(1, $1::integer) n
    `,
      [target.releases - base.releases],
    );
    await db.query(
      `
      INSERT INTO releases (id, family_id, slug, title, kind, release_date, published_at)
      SELECT pg_temp.phase9_id('phase9-release-' || n), f.id, 'phase9-release-' || n,
             f.title, (CASE WHEN n % 7 = 0 THEN 'single' WHEN n % 4 = 0 THEN 'ep' ELSE 'album' END)::release_kind,
             DATE '2026-01-01', f.published_at
      FROM generate_series(1, $1::integer) n
      JOIN release_families f ON f.slug = 'phase9-family-' || n
    `,
      [target.releases - base.releases],
    );
    await db.query(
      `
      INSERT INTO release_artist_credits (release_id, position, artist_id, role)
      SELECT pg_temp.phase9_id('phase9-release-' || n), 1,
             pg_temp.phase9_id('phase9-artist-' || (1 + (n - 1) % $2::integer)), 'primary'
      FROM generate_series(1, $1::integer) n
    `,
      [target.releases - base.releases, target.artists - base.artists],
    );
    await db.query(
      `
      INSERT INTO tracks (id, slug, title, isrc, published_at)
      SELECT pg_temp.phase9_id('phase9-track-' || n), 'phase9-track-' || n,
             CASE WHEN n % 97 = 0 THEN 'Cerulean Circuit ' ELSE 'Fictional Recording ' END || n,
             'ZZZZZ26' || lpad(n::text, 5, '0'), TIMESTAMPTZ '2026-01-01T00:00:00Z'
      FROM generate_series(1, $1::integer) n
    `,
      [target.tracks - base.tracks],
    );
    await db.query(
      `
      CREATE TEMP TABLE phase9_credits ON COMMIT DROP AS
      SELECT pg_temp.phase9_id('phase9-track-' || n) AS track_id, n,
             1 + (n - 1) % $2::integer AS release_number,
             1 + (n - 1) / $2::integer AS position
      FROM generate_series(1, $1::integer) n
    `,
      [target.tracks - base.tracks, target.releases - base.releases],
    );
    await db.query(
      `
      INSERT INTO track_artist_credits (track_id, position, artist_id, role)
      SELECT track_id, 1,
             pg_temp.phase9_id('phase9-artist-' || (1 + (release_number - 1) % $1::integer)), 'primary'
      FROM phase9_credits;
    `,
      [target.artists - base.artists],
    );
    await db.query(`
      INSERT INTO release_tracks (release_id, disc_number, track_number, track_id)
      SELECT pg_temp.phase9_id('phase9-release-' || release_number), 1, position, track_id
      FROM phase9_credits;
      INSERT INTO platform_recordings (id, platform, external_id)
      SELECT pg_temp.phase9_id('phase9-recording-' || n),
             (CASE WHEN n % 2 = 0 THEN 'spotify' ELSE 'soundcloud' END)::streaming_platform,
             'phase9-fixture-' || n
      FROM phase9_credits;
      INSERT INTO track_recording_assignments
        (track_id, recording_id, platform, effective_from, is_primary)
      SELECT credit.track_id, recording.id, recording.platform, DATE '2026-02-01', true
      FROM phase9_credits credit
      JOIN platform_recordings recording ON recording.id = pg_temp.phase9_id('phase9-recording-' || credit.n);
    `);
    const {
      rows: [counts],
    } = await db.query(`
      SELECT (SELECT count(*)::int FROM artists) AS artists,
             (SELECT count(*)::int FROM tracks) AS tracks,
             (SELECT count(*)::int FROM releases) AS releases
    `);
    if (Object.keys(target).some((key) => target[key] !== counts[key])) {
      throw new Error("Benchmark catalogue counts failed to reconcile");
    }
    await db.query("COMMIT");
    await db.query("ANALYZE");
    console.log(JSON.stringify({ stage, ...counts }));
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
} finally {
  await db.end();
}
