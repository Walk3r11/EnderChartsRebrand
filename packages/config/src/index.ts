type Environment = Readonly<Record<string, string | undefined>>;

export interface DatabaseConfig {
  url: string;
  maxConnections: number;
  connectionTimeoutMs: number;
  statementTimeoutMs: number;
}

interface QueueConfig {
  url: string;
  prefix: string;
}

function serviceEnvironment(env: Environment): string {
  const value =
    env.APP_ENV ?? (env.NODE_ENV === "production" ? "production" : "local");
  if (!["local", "test", "staging", "production"].includes(value)) {
    throw new Error("APP_ENV must be local, test, staging or production");
  }
  return value;
}

function urlValue(
  env: Environment,
  key: string,
  protocols: readonly string[],
  secureOnly: boolean,
): string {
  const raw = env[key];
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new Error(`${key} must be a valid service URL`);
  }
  if (
    !raw ||
    raw.trim() !== raw ||
    !protocols.includes(url.protocol) ||
    !url.hostname ||
    url.hash
  ) {
    throw new Error(`${key} must be a valid service URL`);
  }
  if (secureOnly) {
    const sslModes = url.searchParams.getAll("sslmode");
    const postgresTls =
      url.protocol !== "rediss:" &&
      sslModes.length === 1 &&
      sslModes[0] === "verify-full" &&
      !["ssl", "uselibpqcompat"].some((key) => url.searchParams.has(key));
    if (url.protocol !== "rediss:" && !postgresTls) {
      throw new Error(`${key} must enable verified TLS`);
    }
  }
  return raw;
}

function integer(
  env: Environment,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = env[key];
  if (raw === undefined) return fallback;
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error(
      `${key} must be an integer between ${minimum} and ${maximum}`,
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(
      `${key} must be an integer between ${minimum} and ${maximum}`,
    );
  }
  return value;
}

function databaseConfig(
  env: Environment,
  requiresTls: boolean,
  service: "api" | "worker" = "api",
): DatabaseConfig {
  const prefix = service === "worker" ? "WORKER_" : "";
  return {
    url: urlValue(
      env,
      prefix + "DATABASE_URL",
      ["postgres:", "postgresql:"],
      requiresTls,
    ),
    maxConnections: integer(env, prefix + "DATABASE_POOL_MAX", 5, 1, 100),
    connectionTimeoutMs: integer(
      env,
      prefix + "DATABASE_CONNECT_TIMEOUT_MS",
      2_000,
      100,
      60_000,
    ),
    statementTimeoutMs: integer(
      env,
      prefix + "DATABASE_STATEMENT_TIMEOUT_MS",
      3_000,
      100,
      120_000,
    ),
  };
}

function queueConfig(env: Environment, requiresTls: boolean): QueueConfig {
  const prefix = env.QUEUE_PREFIX ?? "endercharts-local";
  if (
    !/^[A-Za-z0-9_-]{1,64}$/.test(prefix) ||
    (requiresTls && env.QUEUE_PREFIX === undefined)
  ) {
    throw new Error(
      "QUEUE_PREFIX must be an explicit safe namespace outside local and test",
    );
  }
  return {
    url: urlValue(
      env,
      "QUEUE_REDIS_URL",
      requiresTls ? ["rediss:"] : ["redis:", "rediss:"],
      requiresTls,
    ),
    prefix,
  };
}

function listenHost(env: Environment): string {
  const host = env.HOST ?? "127.0.0.1";
  if (!/^(?:[A-Za-z0-9.-]+|::|::1)$/.test(host)) {
    throw new Error("HOST must be a hostname or bind address");
  }
  return host;
}

export function readApiConfig(env: Environment) {
  const appEnv = serviceEnvironment(env);
  return {
    host: listenHost(env),
    port: integer(env, "PORT", 3001, 1, 65_535),
    database: databaseConfig(
      env,
      appEnv === "production" || appEnv === "staging",
    ),
  };
}

export function readWorkerConfig(env: Environment) {
  const appEnv = serviceEnvironment(env);
  const requiresTls = appEnv === "production" || appEnv === "staging";
  const queue = queueConfig(env, requiresTls);
  const fixture = env.ENDERCHARTS_FIXTURES === "1";
  const database =
    env.WORKER_DATABASE_URL !== undefined
      ? databaseConfig(env, requiresTls, "worker")
      : null;
  if (database) {
    if (!env.QUEUE_PREFIX || !new URL(queue.url).password)
      throw new Error(
        "Collection requires authenticated Redis and an explicit queue namespace",
      );
    if (
      fixture &&
      (requiresTls ||
        !/^\/endercharts_fixture_[a-z0-9_]+$/.test(
          new URL(database.url).pathname,
        ))
    )
      throw new Error(
        "Fixture collection requires an isolated local fixture database",
      );
  }
  return {
    host: listenHost(env),
    port: integer(env, "WORKER_HEALTH_PORT", 3002, 1, 65_535),
    queue,
    collection: database ? { database, fixture } : null,
    concurrency: integer(env, "WORKER_CONCURRENCY", 2, 1, 50),
    shutdownTimeoutMs: integer(
      env,
      "WORKER_SHUTDOWN_TIMEOUT_MS",
      10_000,
      100,
      60_000,
    ),
  };
}
