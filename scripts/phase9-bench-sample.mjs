import { statfs } from "node:fs/promises";
import { createRequire } from "node:module";

const getPg = createRequire(
  new URL("../packages/database/package.json", import.meta.url),
);
const getRedis = createRequire(
  new URL("../apps/worker/package.json", import.meta.url),
);
const { Client } = getPg("pg");
const { Redis } = getRedis("ioredis");
const postgres = new URL(process.env.DIRECT_DATABASE_URL ?? "");
const queue = new URL(process.env.QUEUE_REDIS_URL ?? "");
if (
  !["local", "test"].includes(process.env.APP_ENV ?? "") ||
  process.env.ENDERCHARTS_FIXTURES !== "1" ||
  !["postgres:", "postgresql:"].includes(postgres.protocol) ||
  postgres.hostname !== "127.0.0.1" ||
  !/^\/endercharts_fixture_public_phase9_(small|medium|large)_[a-z0-9_]+$/.test(
    postgres.pathname,
  ) ||
  postgres.search ||
  !["redis:", "rediss:"].includes(queue.protocol) ||
  queue.hostname !== "127.0.0.1" ||
  !queue.password
) {
  throw new Error("Use isolated loopback benchmark connections");
}

async function httpMetrics(port) {
  if (!/^\d{4,5}$/.test(port ?? "") || Number(port) > 65535) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health/metrics`, {
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

const client = new Client({
  connectionString: postgres.href,
  connectionTimeoutMillis: 2000,
  statement_timeout: 3000,
});
const redis = new Redis(queue.href, {
  lazyConnect: true,
  connectTimeout: 2000,
  commandTimeout: 2000,
  maxRetriesPerRequest: 0,
});
redis.on("error", () => undefined);
try {
  await client.connect();
  const {
    rows: [database],
  } = await client.query(`
    SELECT pg_database_size(current_database())::float8 AS bytes,
           numbackends AS connections,
           current_setting('max_connections')::int AS "connectionLimit",
           deadlocks::float8, xact_commit::float8 AS commits,
           blks_hit::float8, blks_read::float8,
           (SELECT count(*)::int FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock') AS "lockWaiters",
           (SELECT coalesce(sum(pg_relation_size(indexrelid)), 0)::float8
             FROM pg_stat_user_indexes WHERE indexrelname LIKE '%_public_%_trgm_idx') AS "searchIndexBytes",
           (SELECT coalesce(sum(bytes), 0)::float8 FROM artwork_assets) AS "registeredArtworkBytes"
    FROM pg_stat_database WHERE datname = current_database()
  `);
  const [api, worker, memory, media] = await Promise.all([
    httpMetrics(process.env.API_PORT),
    httpMetrics(process.env.WORKER_HEALTH_PORT),
    redis
      .info("memory")
      .then((text) => Number(/^used_memory:(\d+)/m.exec(text)?.[1]) || null)
      .catch(() => null),
    process.env.ARTWORK_STORAGE_ROOT
      ? statfs(process.env.ARTWORK_STORAGE_ROOT).catch(() => null)
      : null,
  ]);
  console.log(
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        database,
        redisUsedBytes: memory,
        mediaFilesystemAvailableBytes: media
          ? media.bsize * media.bavail
          : null,
        api,
        worker,
      },
      null,
      2,
    ),
  );
} finally {
  await client.end();
  redis.disconnect();
}
