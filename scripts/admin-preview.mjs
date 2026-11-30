import { spawn } from "node:child_process";
import { cp, mkdir } from "node:fs/promises";
import process from "node:process";

const loopback = "127.0.0.1";
const env = process.env;
const webPort = env.WEB_PORT ?? "3050";
const apiPort = env.API_PORT ?? "3051";
const workerPort = env.WORKER_HEALTH_PORT ?? "3052";
const origin = `http://${loopback}:${webPort}`;
const database = new URL(env.DATABASE_URL ?? "");
const queue = new URL(env.QUEUE_REDIS_URL ?? "");
if (
  env.APP_ENV !== "local" ||
  env.ENDERCHARTS_FIXTURES !== "1" ||
  !/^\/endercharts_fixture_[a-z0-9_]+$/.test(database.pathname) ||
  database.hostname !== loopback ||
  queue.hostname !== loopback ||
  env.AUTH_PUBLIC_ORIGIN !== origin ||
  !queue.password ||
  ![webPort, apiPort, workerPort].every(
    (port) => /^\d{4,5}$/.test(port) && Number(port) <= 65_535,
  ) ||
  new Set([webPort, apiPort, workerPort]).size !== 3
)
  throw new Error(
    "Configure loopback ports, a dedicated fixture database, and authenticated local Redis.",
  );

const workerDatabase = env.WORKER_DATABASE_URL
  ? new URL(env.WORKER_DATABASE_URL)
  : null;
if (
  workerDatabase &&
  (!/^\/endercharts_fixture_collection_[a-z0-9_]+$/.test(database.pathname) ||
    workerDatabase.host !== database.host ||
    workerDatabase.pathname !== database.pathname ||
    workerDatabase.username === database.username ||
    !workerDatabase.password)
) {
  throw new Error(
    "Use the dedicated worker login in the isolated collection fixture.",
  );
}

const privateKeys = new Set([
  "BETTER_AUTH_SECRET",
  "DATABASE_URL",
  "DIRECT_DATABASE_URL",
  "QUEUE_REDIS_URL",
  "WORKER_DATABASE_URL",
  "ARTWORK_STORAGE_ROOT",
  "ARTWORK_PREVIEW_EMAIL",
  "ARTWORK_PREVIEW_PASSWORD",
]);
const commonEnvironment = Object.fromEntries(
  Object.entries(env).filter(
    ([key]) =>
      !privateKeys.has(key) &&
      !key.startsWith("PHASE7_") &&
      !key.startsWith("PHASE71_") &&
      !key.startsWith("PHASE8_"),
  ),
);

const appRoot = env.PREVIEW_APP_ROOT ?? ".";
const webRoot = env.PREVIEW_WEB_ROOT ?? "apps/web/.next/standalone/apps/web";
if (!env.PREVIEW_WEB_ROOT) {
  await mkdir(`${webRoot}/.next`, { recursive: true });
  await cp("apps/web/.next/static", `${webRoot}/.next/static`, {
    recursive: true,
  });
}

const running = new Set();
let closing = false;
function stop(signal = "SIGTERM") {
  if (closing) return;
  closing = true;
  for (const child of running) child.kill(signal);
}
function start(name, entry, values) {
  const child = spawn(process.execPath, [entry], {
    env: { ...commonEnvironment, ...values },
    stdio: "inherit",
  });
  running.add(child);
  child.once("error", () => {
    console.error(`Could not start local ${name}.`);
    process.exitCode = 1;
    stop();
  });
  child.once("exit", (exitCode) => {
    running.delete(child);
    if (!closing) {
      console.error(`Local ${name} exited.`);
      process.exitCode = exitCode || 1;
      stop();
    }
  });
}
process.on("SIGTERM", () => stop());
process.on("SIGINT", () => stop("SIGINT"));
start("API", `${appRoot}/apps/api/dist/main.js`, {
  HOST: loopback,
  PORT: apiPort,
  DATABASE_URL: env.DATABASE_URL,
  BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET,
  ...(env.ARTWORK_STORAGE_ROOT
    ? { ARTWORK_STORAGE_ROOT: env.ARTWORK_STORAGE_ROOT }
    : {}),
});
start("worker", `${appRoot}/apps/worker/dist/main.js`, {
  HOST: loopback,
  WORKER_HEALTH_PORT: workerPort,
  QUEUE_REDIS_URL: env.QUEUE_REDIS_URL,
  ...(env.PHASE71_FIXTURE_RELEASE_DATE
    ? { PHASE71_FIXTURE_RELEASE_DATE: env.PHASE71_FIXTURE_RELEASE_DATE }
    : {}),
  ...(workerDatabase ? { WORKER_DATABASE_URL: env.WORKER_DATABASE_URL } : {}),
});
start("web", `${webRoot}/server.js`, {
  HOSTNAME: loopback,
  PORT: webPort,
  API_INTERNAL_ORIGIN: `http://${loopback}:${apiPort}`,
  NODE_ENV: "production",
});
console.log(
  `Fictional preview available at ${origin}/ after startup. Administration is at ${origin}/admin.`,
);
