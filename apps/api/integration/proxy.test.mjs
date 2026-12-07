import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { createServer, request as forwardRequest } from "node:http";
import process from "node:process";
import { Readable } from "node:stream";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath, URLSearchParams } from "node:url";
import { test } from "node:test";
import { createIdentity, provisionLocalUser } from "@endercharts/auth";
import { createApi } from "../dist/api.js";
import { createApiContext } from "../dist/context.js";
import { appDatabaseUrl, openDatabase, ownerDatabaseUrl } from "./fixture.mjs";

const host = "127.0.0.1";
const ingressDatabaseUrl = process.env.DATABASE_PHASE9_INGRESS_APP_TEST_URL;
const nextServer = fileURLToPath(
  new URL("../../web/.next/standalone/apps/web/server.js", import.meta.url),
);

async function listen(server) {
  const ready = once(server, "listening");
  server.listen(0, host);
  await ready;
  return server.address().port;
}

async function portForNext() {
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise((resolve, reject) => {
    reservation.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function startReplica(
  t,
  { origin, secret, mail, databaseUrl = appDatabaseUrl },
) {
  const database = openDatabase(databaseUrl);
  let app;
  t.after(() => (app ? app.close() : database.$disconnect()));
  const identity = createIdentity({
    database,
    origin,
    secret,
    secure: false,
    async sendMail(message) {
      mail.push(message);
    },
  });
  const context = createApiContext({
    database,
    identity,
    origin,
    secure: false,
    dataset: "fixture",
  });
  app = await createApi(
    {
      context,
      checkDatabase: async () => true,
      closeDatabase: () => database.$disconnect(),
    },
    false,
  );
  await app.listen(0, host);
  return { database, address: await app.getUrl() };
}

async function startNext(t, { port, origin, internalOrigin, ingressKey }) {
  const next = spawn(process.execPath, [nextServer], {
    env: {
      APP_ENV: "test",
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      HOSTNAME: host,
      PORT: String(port),
      AUTH_PUBLIC_ORIGIN: origin,
      API_INTERNAL_ORIGIN: internalOrigin,
      ...(ingressKey ? { AUTH_INGRESS_SHARED_SECRET: ingressKey } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stopped = once(next, "close");
  let logs = "";
  for (const stream of [next.stdout, next.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      logs = (logs + chunk).slice(-64 * 1024);
    });
  }
  t.after(async () => {
    if (next.exitCode === null) next.kill();
    await stopped;
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (next.exitCode !== null || next.signalCode !== null) break;
    try {
      const response = await fetch(origin + "/health/live", {
        signal: AbortSignal.timeout(300),
      });
      if (response.ok && (await response.json()).status === "ok")
        return { logs: () => logs };
    } catch {
      // Wait for the production-build server to bind to the fixture port.
    }
    await setTimeout(50);
  }
  assert.fail("The Next.js standalone fixture did not start");
}

function sessionCookie(response) {
  const cookies = response.headers.getSetCookie();
  const session = cookies.find((item) =>
    item.startsWith("better-auth.session_token="),
  );
  assert.ok(session, "The proxy should forward the session cookie");
  assert.match(session, /;\s*HttpOnly\b/i);
  assert.match(session, /;\s*SameSite=Lax\b/i);
  assert.doesNotMatch(session, /;\s*Domain=/i);
  return session.split(";")[0];
}

async function expectStatus(result, status) {
  const response = await result;
  assert.equal(response.status, status, "Unexpected proxy response status");
  await response.body?.cancel();
}

test(
  "standalone web proxy preserves session security across two API instances",
  {
    timeout: 60_000,
  },
  async (t) => {
    assert.ok(
      ["local", "test"].includes(process.env.APP_ENV),
      "Proxy fixtures require a local or test environment",
    );
    assert.ok(
      appDatabaseUrl && ownerDatabaseUrl,
      "Configure Phase 4 fixture database URLs",
    );
    const runtimeUrl = new URL(appDatabaseUrl);
    const migrationUrl = new URL(ownerDatabaseUrl);
    assert.equal(runtimeUrl.host, migrationUrl.host);
    assert.equal(runtimeUrl.pathname, migrationUrl.pathname);
    assert.match(runtimeUrl.pathname, /^\/endercharts_fixture_/);
    assert.notEqual(runtimeUrl.username, migrationUrl.username);
    await access(nextServer).catch(() => {
      assert.fail(
        "Build the Next.js standalone app with pnpm build before running the API integration tests",
      );
    });

    const port = await portForNext();
    const origin = `http://${host}:${port}`;
    const mail = [];
    const options = { origin, secret: randomBytes(32).toString("hex"), mail };
    const replicas = [
      await startReplica(t, options),
      await startReplica(t, options),
    ];
    let activeReplica = 0;
    let lastForward;
    const upstream = createServer((req, res) => {
      const replica = replicas[activeReplica];
      lastForward = {
        replica: activeReplica,
        forwardedFor: req.headers["x-forwarded-for"],
        internalClientIp: req.headers["x-endercharts-client-ip"],
        fetchMode: req.headers["sec-fetch-mode"],
      };
      const request = forwardRequest(
        replica.address + req.url,
        { method: req.method, headers: req.headers },
        (response) => {
          res.writeHead(response.statusCode, response.rawHeaders);
          response.pipe(res);
        },
      );
      request.once("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(request);
    });
    t.after(() => {
      upstream.closeAllConnections();
      return new Promise((resolve) => upstream.close(resolve));
    });
    const internalOrigin = `http://${host}:${await listen(upstream)}`;
    const next = await startNext(t, { port, origin, internalOrigin });

    const email = `proxy-${randomUUID()}@example.test`;
    const password = randomBytes(24).toString("hex");
    const operator = await provisionLocalUser(replicas[0].database, {
      email,
      name: "Proxy fixture operator",
      password,
      role: "moderator",
    });
    const auth = "/api/auth";
    const me = "/api/v1/me";
    const call = (path, init) =>
      fetch(origin + path, {
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
        ...init,
      });
    const post = (path, body, headers) =>
      call(path, {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const signIn = (value = password, headers) =>
      post(auth + "/sign-in/email", { email, password: value }, headers);
    const getMe = (cookie) => call(me, { headers: { cookie } });
    async function mailLink(type) {
      for (let attempt = 0; attempt < 25; attempt++) {
        const message = mail.find(
          (item) => item.email === email && item.type === type,
        );
        if (message) return new URL(message.url);
        await setTimeout(20);
      }
      assert.fail("The fixture mail sink did not receive the expected message");
    }

    await expectStatus(call(me), 401);
    await expectStatus(signIn(), 401);
    await expectStatus(
      signIn(password, { origin: "https://other.example.test" }),
      403,
    );
    await expectStatus(
      call(auth + "/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      }),
      403,
    );
    await expectStatus(post(auth + "/send-verification-email", { email }), 200);
    const verify = await mailLink("verify-email");
    assert.equal(verify.origin, origin);
    assert.equal(verify.pathname, auth + "/verify-email");
    const verified = await call(verify.pathname + verify.search, {
      mode: "same-origin",
    });
    assert.equal(lastForward.fetchMode, "same-origin");
    assert.equal(verified.headers.get("referrer-policy"), "no-referrer");
    await expectStatus(verified, 200);

    const signedIn = await signIn(password, {
      "x-forwarded-for": "192.0.2.7",
      "x-endercharts-client-ip": "192.0.2.8",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
    });
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.headers.get("cache-control"), "private, no-store");
    assert.equal(signedIn.headers.get("x-content-type-options"), "nosniff");
    const cookie = sessionCookie(signedIn);
    assert.deepEqual(await signedIn.json(), {
      user: { ...operator, emailVerified: true },
    });
    assert.deepEqual(lastForward, {
      replica: 0,
      forwardedFor: undefined,
      internalClientIp: undefined,
      fetchMode: "cors",
    });

    activeReplica = 1;
    const profile = await getMe(cookie);
    assert.equal(lastForward.replica, 1);
    assert.equal(profile.status, 200);
    assert.equal(profile.headers.get("cache-control"), "private, no-store");
    const account = await profile.json();
    assert.equal(account.id, operator.id);
    assert.ok(account.permissions.includes("catalog.read"));
    assert.ok(!account.permissions.includes("charts.publish"));
    const currentSession = await call(auth + "/get-session", {
      headers: { cookie },
    });
    assert.equal(currentSession.status, 200);
    assert.deepEqual(await currentSession.json(), {
      user: { ...operator, emailVerified: true },
    });
    await expectStatus(
      call("/api/v1/admin/catalog", { headers: { cookie } }),
      200,
    );
    await expectStatus(
      call("/api/v1/admin/users", { headers: { cookie } }),
      403,
    );

    const archivePath = "/api/v1/charts/ender-hot-100/archive?limit=1";
    const archive = await call(archivePath);
    assert.equal(archive.status, 200);
    assert.equal(
      archive.headers.get("cache-control"),
      "public, max-age=0, must-revalidate",
    );
    const tag = archive.headers.get("etag");
    assert.ok(tag);
    await archive.json();
    const unchanged = await call(archivePath, {
      headers: { "if-none-match": tag },
    });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.headers.get("etag"), tag);
    assert.equal(await unchanged.text(), "");
    const privateArchive = await call(archivePath, { headers: { cookie } });
    assert.equal(
      privateArchive.headers.get("cache-control"),
      "private, no-store",
    );
    await expectStatus(privateArchive, 200);

    const oversized = await call(auth + "/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: Readable.from(["x".repeat(40_000), "x".repeat(30_000)]),
      duplex: "half",
    });
    await expectStatus(oversized, 413);

    const loggedOut = await post(auth + "/sign-out", {}, { cookie });
    assert.ok(
      loggedOut.headers
        .getSetCookie()
        .some(
          (item) =>
            item.startsWith("better-auth.session_token=") &&
            /Max-Age=0/i.test(item),
        ),
      "The proxy should forward the cookie removal",
    );
    await expectStatus(loggedOut, 200);
    activeReplica = 0;
    await expectStatus(getMe(cookie), 401);

    const previous = await signIn();
    const previousCookie = sessionCookie(previous);
    await expectStatus(previous, 200);
    await expectStatus(
      post(auth + "/request-password-reset", {
        email,
        redirectTo: origin + "/",
      }),
      200,
    );
    const reset = await mailLink("reset-password");
    assert.equal(reset.origin, origin);
    assert.equal(reset.pathname, "/admin/reset-password");
    assert.equal(reset.search, "");
    const token = new URLSearchParams(reset.hash.slice(1)).get("token");
    assert.ok(token);
    const newPassword = randomBytes(24).toString("hex");
    activeReplica = 1;
    await expectStatus(
      post(auth + "/reset-password", { token, newPassword }),
      200,
    );
    activeReplica = 0;
    await expectStatus(getMe(previousCookie), 401);
    await expectStatus(
      post(auth + "/reset-password", { token, newPassword }),
      400,
    );
    await expectStatus(signIn(), 401);
    const replacement = await signIn(newPassword);
    const replacementCookie = sessionCookie(replacement);
    await expectStatus(replacement, 200);
    await expectStatus(getMe(replacementCookie), 200);
    await expectStatus(
      post(auth + "/revoke-sessions", {}, { cookie: replacementCookie }),
      200,
    );
    activeReplica = 1;
    await expectStatus(getMe(replacementCookie), 401);

    // Reach the shared eight-request quota on the first replica.
    activeReplica = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      await expectStatus(signIn(password), 401);
    }
    activeReplica = 1;
    const limited = await signIn(password);
    assert.equal(limited.status, 429);
    assert.match(limited.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
    await limited.body?.cancel();
    for (const sensitive of [
      password,
      newPassword,
      token,
      verify.searchParams.get("token"),
    ]) {
      assert.ok(
        sensitive && !next.logs().includes(sensitive),
        "Standalone server output must omit fixture credentials and mail tokens",
      );
    }
  },
);

test(
  "only the configured ingress can attribute a client through the web and API",
  {
    skip: !ingressDatabaseUrl,
    timeout: 30_000,
  },
  async (t) => {
    assert.ok(["local", "test"].includes(process.env.APP_ENV));
    assert.match(
      new URL(ingressDatabaseUrl).pathname,
      /^\/endercharts_fixture_ingress_/,
    );
    const ingressKey = randomBytes(32).toString("hex");
    const original = process.env.AUTH_INGRESS_SHARED_SECRET;
    process.env.AUTH_INGRESS_SHARED_SECRET = ingressKey;
    t.after(() => {
      if (original === undefined) delete process.env.AUTH_INGRESS_SHARED_SECRET;
      else process.env.AUTH_INGRESS_SHARED_SECRET = original;
    });
    const port = await portForNext();
    const origin = `http://${host}:${port}`;
    const replica = await startReplica(t, {
      origin,
      secret: randomBytes(32).toString("hex"),
      mail: [],
      databaseUrl: ingressDatabaseUrl,
    });
    await startNext(t, {
      port,
      origin,
      internalOrigin: replica.address,
      ingressKey,
    });

    const email = `ingress-${randomUUID()}@example.test`;
    const password = randomBytes(24).toString("hex");
    const user = await provisionLocalUser(replica.database, {
      email,
      password,
      name: "Fictional ingress operator",
      verifiedEmail: true,
    });
    async function login(headers) {
      const response = await fetch(origin + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(10_000),
      });
      await expectStatus(response, 200);
    }
    await login({
      "x-forwarded-for": "192.0.2.7",
      "x-endercharts-ingress-client-ip": "192.0.2.7",
    });
    await login({
      "x-endercharts-ingress-client-ip": "192.0.2.19",
      "x-endercharts-ingress-key": ingressKey,
    });
    const sessions = await replica.database.session.findMany({
      where: { userId: user.id },
      select: { ipAddress: true },
    });
    assert.deepEqual(sessions.map(({ ipAddress }) => ipAddress).sort(), [
      host,
      "192.0.2.19",
    ]);
    await expectStatus(fetch(origin + "/health/metrics"), 404);
  },
);
