import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import process from "node:process";

const mode = process.argv[2];
if (mode !== "demo" && mode !== "check")
  throw new Error("Select demo or check.");
if (process.env.APP_ENV !== "local" && process.env.APP_ENV !== "test") {
  throw new Error(
    "This command uses a disposable local Compose PostgreSQL instance.",
  );
}
const owner = new URL(process.env.DIRECT_DATABASE_URL ?? "");
const app = new URL(process.env.DATABASE_URL ?? "");
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
for (const [url, role] of [
  [owner, "endercharts_migrator"],
  [app, "endercharts_app"],
]) {
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !loopback.has(url.hostname) ||
    url.username !== role ||
    url.pathname !== "/endercharts" ||
    !url.password
  ) {
    throw new Error(
      "Configure the local Compose migration and application URLs in .env.",
    );
  }
}
if (owner.host !== app.host)
  throw new Error(
    "Fixture credentials must address one Compose PostgreSQL instance.",
  );

const created = [];
let workerRole;
const compose = [
  "compose",
  "exec",
  "-T",
  "postgres",
  "psql",
  "-X",
  "-U",
  "endercharts_bootstrap",
  "-v",
  "ON_ERROR_STOP=1",
];
const sql = (database, query) =>
  execFileSync("docker", [...compose, "-d", database], {
    stdio: ["pipe", "inherit", "inherit"],
    input: query + "\n",
  });
const pnpm = (args, env) =>
  execFileSync("pnpm", args, { env, stdio: "inherit" });

function provision(prefix) {
  const name = `${prefix}_${randomBytes(6).toString("hex")}`;
  sql("postgres", `CREATE DATABASE ${name} OWNER endercharts_migrator`);
  created.push(name);
  owner.pathname = `/${name}`;
  app.pathname = owner.pathname;
  pnpm(["db:deploy"], {
    ...process.env,
    DIRECT_DATABASE_URL: owner.toString(),
  });
  sql(name, "SELECT grant_endercharts_api_runtime('endercharts_app'::regrole)");
  return [owner.toString(), app.toString()];
}

function provisionWorker(ownerUrl, fixtureDiscovery) {
  const worker = new URL(ownerUrl);
  if (!workerRole) {
    const login = "endercharts_test_worker_" + randomBytes(6).toString("hex");
    const password = randomBytes(24).toString("hex");
    sql("postgres", `CREATE ROLE ${login} LOGIN PASSWORD '${password}'`);
    workerRole = { login, password };
  }
  worker.username = workerRole.login;
  worker.password = workerRole.password;
  const grant = fixtureDiscovery
    ? "grant_endercharts_phase71_fixture_runtime"
    : "grant_endercharts_worker_runtime";
  sql(
    worker.pathname.slice(1),
    `SELECT ${grant}('${workerRole.login}'::regrole)`,
  );
  return worker.href;
}

function nodeTest(path, env) {
  execFileSync(process.execPath, ["--test", path], { env, stdio: "inherit" });
}

try {
  const [chartOwner, chartApp] = provision("endercharts_api_charts_test");
  const env = {
    ...process.env,
    DATABASE_PHASE4_CHART_TEST_URL: chartOwner,
    DATABASE_PHASE4_CHART_APP_TEST_URL: chartApp,
  };
  if (mode === "check") {
    const [identityOwner, identityApp] = provision(
      "endercharts_fixture_identity",
    );
    const [phase5Owner, phase5App] = provision("endercharts_fixture_phase5");
    const [collectionOwner, collectionApp] = provision(
      "endercharts_fixture_collection_api",
    );
    env.DATABASE_PHASE7_API_TEST_URL = collectionOwner;
    env.DATABASE_PHASE7_API_APP_TEST_URL = collectionApp;
    env.DATABASE_PHASE5_TEST_URL = phase5Owner;
    env.DATABASE_PHASE5_APP_TEST_URL = phase5App;
    env.DATABASE_PHASE4_TEST_URL = identityOwner;
    env.DATABASE_PHASE4_APP_TEST_URL = identityApp;
    const [, ingressApp] = provision("endercharts_fixture_ingress");
    env.DATABASE_PHASE9_INGRESS_APP_TEST_URL = ingressApp;
    pnpm(["--filter", "@endercharts/api", "test:integration"], env);
    pnpm(["--filter", "@endercharts/auth", "test"], {
      ...env,
      DATABASE_TEST_URL: identityApp,
      DATABASE_STAFF_MFA_OWNER_TEST_URL: identityOwner,
    });
    if (env.RUN_COLLECTION_ARTWORK === "1") {
      const [observeOwner, observeApi] = provision(
        "endercharts_fixture_collection_replay",
      );
      const observeWorker = provisionWorker(observeOwner, false);
      nodeTest("packages/database/test/phase7-schema.integration.test.mjs", {
        ...env,
        DATABASE_PHASE7_TEST_URL: observeOwner,
        DATABASE_PHASE7_APP_TEST_URL: observeApi,
        DATABASE_PHASE7_WORKER_TEST_URL: observeWorker,
      });
      const [replayOwner] = provision("endercharts_fixture_collection_worker");
      nodeTest("apps/worker/integration/phase7.test.mjs", {
        ...env,
        PHASE7_OWNER_TEST_URL: replayOwner,
        PHASE7_WORKER_TEST_URL: provisionWorker(replayOwner, false),
        PHASE7_TEST_PREFIX:
          "endercharts-phase7-ci-" + randomBytes(6).toString("hex"),
      });
      const [discoveryOwner, discoveryApi] = provision(
        "endercharts_fixture_collection_phase71",
      );
      nodeTest("apps/worker/integration/phase71.test.mjs", {
        ...env,
        PHASE71_OWNER_TEST_URL: discoveryOwner,
        PHASE71_API_TEST_URL: discoveryApi,
        PHASE71_WORKER_TEST_URL: provisionWorker(discoveryOwner, true),
      });
      const [artworkOwner, artworkApi] = provision(
        "endercharts_fixture_artwork",
      );
      nodeTest("apps/api/integration/artwork.integration.mjs", {
        ...env,
        ARTWORK_TEST_DATABASE_URL: artworkOwner,
        ARTWORK_TEST_APP_DATABASE_URL: artworkApi,
      });
    }
    if (env.RUN_ADMIN_BROWSER === "1") {
      const [browserOwner, browserApp] = provision(
        "endercharts_fixture_phase5_browser",
      );
      pnpm(
        [
          "--filter",
          "@endercharts/api",
          "exec",
          "node",
          "integration/admin-browser.mjs",
        ],
        {
          ...env,
          DATABASE_PHASE5_BROWSER_TEST_URL: browserOwner,
          DATABASE_PHASE5_BROWSER_APP_TEST_URL: browserApp,
        },
      );
    }
  } else {
    pnpm(
      [
        "--filter",
        "@endercharts/api",
        "exec",
        "node",
        "--test",
        "integration/phase4.test.mjs",
      ],
      env,
    );
  }
} finally {
  for (const database of created) {
    try {
      sql("postgres", `DROP DATABASE ${database}`);
    } catch {
      process.exitCode = 1;
    }
  }
  if (workerRole) {
    try {
      sql("postgres", `DROP ROLE ${workerRole.login}`);
    } catch {
      process.exitCode = 1;
    }
  }
}
