import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import process from "node:process";
import {
  bootstrapSuperAdministrator,
  createIdentity,
  provisionLocalUser,
} from "@endercharts/auth";
import { checkDatabase, createDatabase } from "@endercharts/database";
import { createApi } from "../dist/api.js";
import { createApiContext } from "../dist/context.js";

export const origin = "http://127.0.0.1:3000";
export const appDatabaseUrl = process.env.DATABASE_PHASE4_APP_TEST_URL;
export const ownerDatabaseUrl = process.env.DATABASE_PHASE4_TEST_URL;
const chartOwnerDatabaseUrl = process.env.DATABASE_PHASE4_CHART_TEST_URL;

function fixtureDatabase(url) {
  if (!url) throw new Error("Configure both Phase 4 fixture database URLs");
  const parsed = new URL(url);
  assert.match(parsed.protocol, /^postgres(?:ql)?:$/);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname));
  assert.match(
    parsed.pathname,
    /^\/endercharts_(?:fixture_|api_charts_test_)[a-z0-9_]+$/,
  );
  return parsed;
}

export function openDatabase(url) {
  return createDatabase({
    url: fixtureDatabase(url).toString(),
    maxConnections: 5,
    connectionTimeoutMs: 3000,
    statementTimeoutMs: 10000,
  });
}

export async function openApiFixture(
  databaseUrl = appDatabaseUrl,
  label = "phase4",
  { fixtureOwnerUrl, operatorMail, staffMfa, identitySecret } = {},
) {
  if (typeof databaseUrl === "string" && !databaseUrl.includes("://")) {
    label = databaseUrl;
    databaseUrl = appDatabaseUrl;
  }
  const runtime = fixtureDatabase(databaseUrl);
  const dataset = runtime.pathname.startsWith("/endercharts_fixture_")
    ? "fixture"
    : "authorized";
  const owner = fixtureDatabase(
    fixtureOwnerUrl ??
      (dataset === "fixture" ? ownerDatabaseUrl : chartOwnerDatabaseUrl),
  );
  assert.equal(runtime.host, owner.host);
  assert.equal(runtime.pathname, owner.pathname);
  assert.notEqual(runtime.username, owner.username);
  if (["staging", "production"].includes(process.env.APP_ENV))
    throw new Error("Fixture APIs require a local environment");
  process.env.APP_ENV = "test";
  const database = openDatabase(databaseUrl);
  const mail = [];
  const identity = createIdentity({
    database,
    origin,
    secure: false,
    secret: identitySecret ?? randomBytes(32).toString("hex"),
    staffMfa,
    async sendMail(message) {
      mail.push(message);
    },
  });
  const context = createApiContext({
    database,
    origin,
    secure: false,
    identity,
    dataset,
    ...(operatorMail ? { operatorMail } : {}),
  });
  const app = await createApi(
    {
      context,
      checkDatabase: () => checkDatabase(database),
      closeDatabase: () => database.$disconnect(),
    },
    false,
  );
  await app.init();
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.ready();

  let addresses = 1;
  async function request(method, path, { body, cookie, headers, ip } = {}) {
    const write = method !== "GET" && method !== "HEAD";
    return fastify.inject({
      method,
      url: path,
      headers: {
        ...(write ? { origin } : {}),
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      remoteAddress: ip ?? `192.0.2.${(addresses++ % 250) + 1}`,
    });
  }
  async function signIn(email, password, options = {}) {
    return request("POST", "/api/auth/sign-in/email", {
      ...options,
      body: { email, password },
    });
  }
  function cookieFrom(response) {
    const value = response.headers["set-cookie"];
    return (Array.isArray(value) ? value : [value])
      .filter(Boolean)
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  }
  async function provision({
    role = "user",
    grants,
    verifiedEmail = true,
    name = "Fixture Operator",
    email = `${label}-${randomBytes(7).toString("hex")}@example.test`,
    password = randomBytes(24).toString("hex"),
  } = {}) {
    const input = { email, name, password, verifiedEmail };
    const user =
      role === "super_administrator"
        ? await bootstrapSuperAdministrator(database, input)
        : await provisionLocalUser(database, { ...input, role, grants });
    const signInResponse = verifiedEmail
      ? await signIn(email, password)
      : undefined;
    if (signInResponse)
      assert.equal(signInResponse.statusCode, 200, signInResponse.body);
    return {
      ...user,
      password,
      cookie: signInResponse ? cookieFrom(signInResponse) : undefined,
      signInResponse,
    };
  }
  return {
    database,
    app,
    request,
    provision,
    mail,
    signIn,
    cookieFrom,
    close: () => app.close(),
  };
}
