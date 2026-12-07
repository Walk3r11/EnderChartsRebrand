import { createRequire } from "node:module";

const require = createRequire(
  new URL("../packages/database/package.json", import.meta.url),
);
const { Client } = require("pg");
const url = new URL(process.env.DIRECT_DATABASE_URL ?? "");
if (
  !["local", "test"].includes(process.env.APP_ENV ?? "") ||
  process.env.ENDERCHARTS_FIXTURES !== "1" ||
  !["postgresql:", "postgres:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  !/^\/endercharts_fixture_public_phase9_(small|medium|large)_[a-z0-9_]+$/.test(
    url.pathname,
  ) ||
  url.search
) {
  throw new Error("Use an isolated Phase 9 benchmark catalogue");
}

const db = new Client({
  connectionString: url.href,
  statement_timeout: 60_000,
});
const statements = {
  artistSearch: [
    `SELECT id, display_name FROM artists
     WHERE published_at <= transaction_timestamp() AND archived_at IS NULL AND display_name ILIKE $1
     ORDER BY id LIMIT 21`,
    ["%cerulean circuit 97%"],
  ],
  selectiveTrackSearch: [
    `SELECT id, title FROM tracks
     WHERE published_at <= transaction_timestamp() AND archived_at IS NULL AND title ILIKE $1
     ORDER BY id LIMIT 21`,
    ["%cerulean circuit 97%"],
  ],
  broadTrackSearch: [
    `SELECT id, title FROM tracks
     WHERE published_at <= transaction_timestamp() AND archived_at IS NULL AND title ILIKE $1
     ORDER BY id LIMIT 21 OFFSET 25`,
    ["%fictional%"],
  ],
  releaseSearch: [
    `SELECT r.id, r.title FROM releases r JOIN release_families f ON f.id = r.family_id
     WHERE r.published_at <= transaction_timestamp() AND r.archived_at IS NULL
       AND f.published_at <= transaction_timestamp() AND f.archived_at IS NULL AND r.title ILIKE $1
     ORDER BY r.id LIMIT 21`,
    ["%cerulean circuit 97%"],
  ],
  publicationArchive: [
    `SELECT t.chart_date, p.edition_id
     FROM chart_publication_heads h
     JOIN tracking_periods t ON t.id = h.period_id
     JOIN chart_publications p
       ON (p.chart_definition_id, p.period_id, p.edition_id)
        = (h.chart_definition_id, h.period_id, h.edition_id)
     WHERE h.chart_definition_id = (SELECT id FROM chart_definitions WHERE key = $1)
     ORDER BY t.chart_date DESC LIMIT 31`,
    ["ender-hot-100"],
  ],
};

await db.connect();
try {
  const {
    rows: [database],
  } = await db.query("SELECT current_database() AS name");
  if (database.name !== url.pathname.slice(1))
    throw new Error("Unexpected database");
  await db.query("BEGIN READ ONLY");
  const plans = {};
  for (const [name, [sql, parameters]] of Object.entries(statements)) {
    const result = await db.query(
      "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql,
      parameters,
    );
    plans[name] = result.rows[0]["QUERY PLAN"][0];
  }
  console.log(JSON.stringify({ plans }, null, 2));
} finally {
  await db.query("ROLLBACK");
  await db.end();
}
