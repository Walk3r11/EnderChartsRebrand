import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, cp } from "node:fs/promises";
import { createServer } from "node:net";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  bootstrapSuperAdministrator,
  createIdentity,
  provisionLocalUser,
} from "@endercharts/auth";
import { createApi } from "../dist/api.js";
import { createApiContext } from "../dist/context.js";
import { openDatabase } from "./fixture.mjs";

const host = "127.0.0.1";
const canonical = fileURLToPath(new URL("../../../", import.meta.url));
const standalone = new URL(
  "../../web/.next/standalone/apps/web/",
  import.meta.url,
);

async function openPort() {
  const reservation = createServer();
  reservation.listen(0, host);
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function waitForHttp(origin) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if (
        (
          await fetch(origin + "/health/live", {
            signal: AbortSignal.timeout(500),
          })
        ).ok
      )
        return;
    } catch {
      // The standalone server needs time to open its listening socket.
    }
    await delay(50);
  }
  throw new Error("The browser fixture web server did not start.");
}

function fixtureUrls() {
  const owner = new URL(process.env.DATABASE_PHASE5_BROWSER_TEST_URL ?? "");
  const runtime = new URL(
    process.env.DATABASE_PHASE5_BROWSER_APP_TEST_URL ?? "",
  );
  assert.equal(runtime.hostname, host);
  assert.equal(owner.host, runtime.host);
  assert.equal(owner.pathname, runtime.pathname);
  assert.notEqual(owner.username, runtime.username);
  assert.match(
    runtime.pathname,
    /^\/endercharts_fixture_(?:phase5_)?browser_[a-z0-9]+$/,
  );
  return { owner: owner.toString(), runtime: runtime.toString() };
}

async function seedIdentity(database, owner) {
  const operator = {
    email: `browser-${randomUUID()}@example.test`,
    name: "Assurance Operator",
    password: randomBytes(24).toString("hex"),
    verifiedEmail: true,
  };
  const ordinary = {
    email: `ordinary-${randomUUID()}@example.test`,
    name: "Ordinary Fixture Account",
    password: randomBytes(24).toString("hex"),
    verifiedEmail: true,
  };
  await bootstrapSuperAdministrator(database, operator);
  await provisionLocalUser(database, ordinary);
  const chart = await owner.chartDefinition.findUniqueOrThrow({
    where: { key: "ender-hot-100" },
  });
  const approvedAt = new Date("2025-12-01T00:00:00.000Z");
  await owner.methodologyVersion.create({
    data: {
      calendarId: chart.calendarId,
      version: 1,
      timeZone: "UTC",
      cutoffLocalTime: new Date("1970-01-01T00:00:00.000Z"),
      observationToleranceMinutes: 30,
      createdAt: approvedAt,
      approvedAt,
    },
  });
  return { operator, ordinary };
}

async function run() {
  assert.ok(["test", "local"].includes(process.env.APP_ENV ?? ""));
  const urls = fixtureUrls();
  process.env.APP_ENV = "test";
  const server = new URL("server.js", standalone);
  await access(server);
  await cp(
    new URL("../../web/.next/static/", import.meta.url),
    new URL(".next/static/", standalone),
    { recursive: true },
  );

  const database = openDatabase(urls.runtime);
  const owner = openDatabase(urls.owner);
  let api;
  let web;
  let webClosed;
  try {
    const { operator, ordinary } = await seedIdentity(database, owner);
    const port = await openPort();
    const origin = `http://${host}:${port}`;
    const identity = createIdentity({
      database,
      origin,
      secret: randomBytes(32).toString("hex"),
      secure: false,
      sendMail: async () => undefined,
    });
    const context = createApiContext({
      database,
      identity,
      origin,
      secure: false,
      dataset: "fixture",
    });
    api = await createApi({ context, checkDatabase: async () => true }, false);
    await api.listen(0, host);

    web = spawn(process.execPath, [fileURLToPath(server)], {
      env: {
        APP_ENV: "test",
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        HOSTNAME: host,
        PORT: String(port),
        API_INTERNAL_ORIGIN: await api.getUrl(),
        AUTH_PUBLIC_ORIGIN: origin,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    webClosed = once(web, "close");
    await waitForHttp(origin);
    const result = spawn(
      "pnpm",
      [
        "--filter",
        "@endercharts/web",
        "exec",
        "playwright",
        "test",
        "--config",
        "playwright.admin.config.ts",
      ],
      {
        cwd: canonical,
        env: {
          ...process.env,
          ADMIN_TEST_ORIGIN: origin,
          ADMIN_TEST_EMAIL: operator.email,
          ADMIN_TEST_PASSWORD: operator.password,
          ADMIN_TEST_ORDINARY_EMAIL: ordinary.email,
          ADMIN_TEST_ORDINARY_PASSWORD: ordinary.password,
        },
        stdio: "inherit",
      },
    );
    const [code] = await once(result, "close");
    assert.equal(code, 0, "Administration browser verification failed.");
  } finally {
    if (web && web.exitCode === null && web.signalCode === null) web.kill();
    await webClosed;
    await api?.close();
    await database.$disconnect();
    await owner.$disconnect();
  }
}

void run().catch(() => {
  console.error("Administration browser verification did not pass.");
  process.exitCode = 1;
});
