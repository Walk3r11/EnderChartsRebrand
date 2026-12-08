import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

const origin = new URL(process.env.AUTH_PUBLIC_ORIGIN ?? "");
const database = new URL(process.env.DIRECT_DATABASE_URL ?? "");
const duration = Number(process.argv[2] ?? "120");
if (
  process.env.APP_ENV !== "local" ||
  process.env.ENDERCHARTS_FIXTURES !== "1" ||
  origin.origin !== process.env.AUTH_PUBLIC_ORIGIN ||
  origin.protocol !== "http:" ||
  origin.hostname !== "127.0.0.1" ||
  !origin.port ||
  !["postgres:", "postgresql:"].includes(database.protocol) ||
  database.hostname !== "127.0.0.1" ||
  database.search ||
  !/^\/endercharts_fixture_collection_phase10_history_[a-z0-9_]+$/.test(
    database.pathname,
  ) ||
  !Number.isInteger(duration) ||
  duration < 60 ||
  duration > 180
) {
  throw new Error("Use a local Phase 10 history fixture and 60–180 seconds.");
}

const require = createRequire(
  new URL("../packages/database/package.json", import.meta.url),
);
const { Client } = require("pg");
const db = new Client({
  connectionString: database.href,
  statement_timeout: 7_000,
});

async function request(path, options = {}) {
  return fetch(new URL(path, origin), {
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
    ...options,
  });
}

async function sample() {
  const {
    rows: [state],
  } = await db.query(`
    SELECT current_database() AS database,
      (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database()) AS connections,
      (SELECT count(*)::int FROM pg_locks WHERE database = (SELECT oid FROM pg_database WHERE datname=current_database())
        AND locktype='advisory' AND classid=0 AND objid=524530003 AND objsubid=1 AND NOT granted) AS lock_waiters,
      (SELECT count(*)::int FROM stream_snapshots) AS observations,
      (SELECT count(*)::int FROM chart_publication_heads) AS heads,
      (SELECT md5(string_agg(edition_id::text, ',' ORDER BY edition_id)) FROM chart_publication_heads) AS seal
  `);
  if (
    state.database !== database.pathname.slice(1) ||
    state.observations < 6000
  )
    throw new Error(
      "The measured database must contain extended fictional history.",
    );
  return state;
}

function summary(values) {
  const ordered = values.map(({ ms }) => ms).sort((a, b) => a - b);
  const percentile = (fraction) =>
    ordered.length
      ? Number(ordered[Math.ceil(ordered.length * fraction) - 1].toFixed(2))
      : null;
  const statuses = {};
  for (const { status } of values)
    statuses[status] = (statuses[status] ?? 0) + 1;
  return {
    requests: values.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    statuses,
    errors: values.filter(({ status }) => status !== 200).length,
  };
}

await db.connect();
try {
  const before = await sample();
  const latest = await request("/api/v1/charts/ender-hot-100/latest");
  if (!latest.ok) throw new Error("Fixture publication unavailable.");
  const edition = await latest.json();
  const subject = edition.items?.[0]?.subject?.id;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(edition.date) ||
    !/^[a-f0-9-]{36}$/.test(subject ?? "")
  )
    throw new Error("Fixture must have ranked historical evidence.");
  const { ARTWORK_PREVIEW_EMAIL: email, ARTWORK_PREVIEW_PASSWORD: password } =
    process.env;
  if (
    !/^[\w.-]+@example\.test$/.test(email ?? "") ||
    (password?.length ?? 0) < 12
  )
    throw new Error("Provide an isolated fictional verification operator.");
  const login = await request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { Origin: origin.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = login.headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0])
    .join("; ");
  if (!login.ok || !cookie || (await login.json()).staffMfaRequired)
    throw new Error("Use a dedicated local performance operator.");

  const paths = [
    ["chart", "/api/v1/charts/ender-hot-100/latest"],
    ["album-chart", "/api/v1/charts/ender-200/latest"],
    ["archive", "/api/v1/charts/ender-hot-100/archive?limit=30"],
    ["stream-history", `/api/v1/tracks/${subject}/streaming-history?limit=30`],
    ["catalogue-search", "/api/v1/search?q=harbour&limit=20"],
    ["homepage", "/"],
    ["admin-jobs", "/api/v1/admin/collection/jobs"],
    ["dated-chart", `/api/v1/charts/ender-hot-100/${edition.date}`],
  ];
  const values = new Map(paths.map(([label]) => [label, []]));
  const generations = [];
  let maxConnections = before.connections;
  let maxLockWaiters = before.lock_waiters;

  async function visit(path, options) {
    const start = performance.now();
    let status;
    try {
      const response = await request(path, options);
      await response.arrayBuffer();
      status = response.status;
    } catch {
      status = 0;
    }
    return { status, ms: performance.now() - start };
  }

  async function generate(chart) {
    await db.query("BEGIN");
    const started = performance.now();
    const body = JSON.stringify({ date: edition.date });
    try {
      await db.query("SELECT pg_advisory_xact_lock(524530003::bigint)");
      const job = visit(`/api/v1/admin/charts/${chart}/generate`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: origin.origin,
          "Content-Type": "application/json",
        },
        body,
      });
      while (performance.now() - started < 650) {
        await setTimeout(50);
        const state = await sample();
        maxLockWaiters = Math.max(maxLockWaiters, state.lock_waiters);
        if (state.lock_waiters > 0) break;
      }
      await db.query("COMMIT");
      const result = await job;
      generations.push({
        ...result,
        status: result.status === 201 ? 200 : result.status,
      });
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }

  const running = new Set();
  let generation;
  let generationError;
  let skipped = 0;
  const start = performance.now();
  for (let second = 0; second < duration; second++) {
    await setTimeout(Math.max(0, start + second * 1000 - performance.now()));
    for (let offset = 0; offset < 4; offset++) {
      const [label, path] = paths[(second * 4 + offset) % paths.length];
      if (running.size >= 12) {
        skipped++;
        continue;
      }
      const task = visit(
        path,
        label === "admin-jobs" ? { headers: { Cookie: cookie } } : {},
      )
        .then((result) => values.get(label).push(result))
        .finally(() => running.delete(task));
      running.add(task);
    }
    if (second % 30 === 10) {
      await generation;
      if (generationError) throw generationError;
      const chart = second % 60 === 10 ? "ender-hot-100" : "ender-200";
      generation = generate(chart).catch((error) => {
        generationError = error;
      });
    } else if (second % 10 === 5) {
      await generation;
      if (generationError) throw generationError;
      const state = await sample();
      maxConnections = Math.max(maxConnections, state.connections);
      maxLockWaiters = Math.max(maxLockWaiters, state.lock_waiters);
    }
  }
  await Promise.all([...running, generation]);
  if (generationError) throw generationError;
  const elapsedSeconds = (performance.now() - start) / 1000;
  const after = await sample();
  const traffic = summary([...values.values()].flat());
  const work = summary(generations);
  const preserved =
    before.heads === after.heads &&
    before.seal === after.seal &&
    before.observations === after.observations;
  console.log(
    JSON.stringify(
      {
        duration,
        elapsedSeconds: Number(elapsedSeconds.toFixed(2)),
        throughput: Number((traffic.requests / elapsedSeconds).toFixed(2)),
        observations: before.observations,
        authoritativeEditions: before.heads,
        maxConnections,
        maxLockWaiters,
        skipped,
        preserved,
        traffic,
        generation: work,
        byRoute: Object.fromEntries(
          [...values].map(([label, results]) => [label, summary(results)]),
        ),
      },
      null,
      2,
    ),
  );
  if (traffic.errors || work.errors || skipped || !preserved || !maxLockWaiters)
    process.exitCode = 1;
} finally {
  await db.end();
}
