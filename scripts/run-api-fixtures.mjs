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
  execFileSync("docker", [...compose, "-d", database, "-c", query], {
    stdio: "inherit",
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
    pnpm(["--filter", "@endercharts/api", "test:integration"], env);
    pnpm(["--filter", "@endercharts/auth", "test"], {
      ...env,
      DATABASE_TEST_URL: identityApp,
    });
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
}
