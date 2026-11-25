import { execFileSync } from "node:child_process";
import process from "node:process";

const [mode, database] = process.argv.slice(2);
if (
  (mode !== "demo" && mode !== "integration") ||
  !/^endercharts_fixture_[a-z0-9_]{1,43}$/.test(database ?? "")
) {
  throw new Error(
    "Use chart:fixture demo|integration with a fresh endercharts_fixture_* database.",
  );
}
if (process.env.APP_ENV === "production" || process.env.APP_ENV === "staging") {
  throw new Error("Fixture commands require a local or test environment.");
}
const url = new URL(process.env.DIRECT_DATABASE_URL ?? "");
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
) {
  throw new Error(
    "Fixture commands require a loopback PostgreSQL connection in DIRECT_DATABASE_URL.",
  );
}
url.pathname = `/${database}`;
const target = url.toString();
const env = {
  ...process.env,
  DIRECT_DATABASE_URL: target,
  DATABASE_PHASE3_TEST_URL: target,
  ENDERCHARTS_FIXTURE_DATABASE_URL: target,
};
execFileSync("pnpm", ["db:deploy"], { env, stdio: "inherit" });
execFileSync("pnpm", [mode === "demo" ? "chart:demo" : "chart:integration"], {
  env,
  stdio: "inherit",
});
