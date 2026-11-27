import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { after, before, test } from "node:test";
import {
  appDatabaseUrl,
  openApiFixture,
  origin,
  ownerDatabaseUrl,
  openDatabase,
} from "./fixture.mjs";

let fixture;
let superAdmin;
let catalogAdmin;
let artist;
let user;
let ownArtist;
let otherArtist;
let privateArtist;

before(async () => {
  fixture = await openApiFixture(appDatabaseUrl, "identity");
  superAdmin = await fixture.provision({ role: "super_administrator" });
  catalogAdmin = await fixture.provision({ role: "administrator" });
  artist = await fixture.provision({ role: "artist" });
  user = await fixture.provision();
});
after(async () => fixture?.close());

async function createArtist(publish) {
  const slug = `fixture-${randomBytes(8).toString("hex")}`;
  const response = await fixture.request(
    "POST",
    "/api/v1/admin/catalog/artists",
    {
      cookie: catalogAdmin.cookie,
      body: { slug, displayName: `Fictional ${slug}`, publish },
    },
  );
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

test("fixtures sign in with private session cookies, byte-independent credential responses and no exposed credentials", async () => {
  const response = user.signInResponse;
  const rawCookies = response.headers["set-cookie"];
  const cookies = (Array.isArray(rawCookies) ? rawCookies : [rawCookies]).join(
    "; ",
  );
  assert.match(cookies, /HttpOnly/i);
  assert.match(cookies, /SameSite=Lax/i);
  assert.doesNotMatch(cookies, /Domain=/i);
  assert.deepEqual(Object.keys(response.json().user).sort(), [
    "email",
    "emailVerified",
    "id",
    "name",
  ]);
  assert.equal(response.headers["cache-control"], "private, no-store");
  const record = await fixture.database.account.findFirstOrThrow({
    where: { userId: user.id },
  });
  const sessions = await fixture.database.session.findMany({
    where: { userId: user.id },
  });
  assert.notEqual(record.password, user.password);
  assert.ok(record.password.length > 64);
  assert.equal(sessions.length, 1);
  assert.ok(sessions[0].expiresAt > sessions[0].createdAt);
  assert.ok(!response.body.includes(record.password));
  assert.ok(!response.body.includes(sessions[0].token));
  const unknown = await fixture.signIn(
    "does-not-exist@example.test",
    user.password,
  );
  const wrong = await fixture.signIn(user.email, `${user.password}wrong`);
  assert.equal(unknown.statusCode, 401);
  assert.deepEqual(unknown.json(), wrong.json());
  const priorCookie = await fixture.signIn(user.email, user.password, {
    cookie: user.cookie,
  });
  assert.equal(priorCookie.statusCode, 200);
  assert.notEqual(fixture.cookieFrom(priorCookie), user.cookie);
});

test("registration is closed; sessions reject cross-origin and enforce logout/revocation/expiry", async () => {
  const signup = await fixture.request("POST", "/api/auth/sign-up/email", {
    body: {
      email: "signup@example.test",
      name: "Fixture",
      password: user.password,
    },
  });
  assert.equal(signup.statusCode, 404);
  for (const invalid of ["https://different.example.test", "null", ""]) {
    const signIn = await fixture.signIn(user.email, user.password, {
      headers: { origin: invalid },
    });
    assert.equal(signIn.statusCode, 403);
  }
  const fresh = await fixture.provision();
  const logout = await fixture.request("POST", "/api/auth/sign-out", {
    cookie: fresh.cookie,
  });
  assert.equal(logout.statusCode, 200, logout.body);
  const me = () =>
    fixture.request("GET", "/api/v1/me", { cookie: fresh.cookie });
  assert.equal((await me()).statusCode, 401);
  const expiring = await fixture.provision();
  await fixture.database.session.updateMany({
    where: { userId: expiring.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(
    (await fixture.request("GET", "/api/v1/me", { cookie: expiring.cookie }))
      .statusCode,
    401,
  );
  const revoke = await fixture.request("POST", "/api/v1/me/sessions/revoke", {
    cookie: user.cookie,
  });
  assert.equal(revoke.statusCode, 201, revoke.body);
  assert.equal(
    (await fixture.request("GET", "/api/v1/me", { cookie: user.cookie }))
      .statusCode,
    401,
  );
  user.cookie = fixture.cookieFrom(
    await fixture.signIn(user.email, user.password),
  );
});

test("verification and password recovery deliver local mail, preserve generic responses and revoke prior sessions", async () => {
  const pending = await fixture.provision({ verifiedEmail: false });
  assert.equal(
    (await fixture.signIn(pending.email, pending.password)).statusCode,
    401,
  );
  const verification = await fixture.request(
    "POST",
    "/api/auth/send-verification-email",
    { body: { email: pending.email } },
  );
  assert.equal(verification.statusCode, 200, verification.body);
  async function readMail(type, email) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const message = fixture.mail.find(
        (item) => item.type === type && item.email === email,
      );
      if (message) return new URL(message.url);
      await setTimeout(20);
    }
    assert.fail(
      "The local mail hook did not receive the expected fixture message",
    );
  }
  const verifyLink = await readMail("verify-email", pending.email);
  assert.equal(verifyLink.origin, origin);
  const verified = await fixture.request(
    "GET",
    verifyLink.pathname + verifyLink.search,
  );
  assert.equal(verified.statusCode, 200, verified.body);
  const signedIn = await fixture.signIn(pending.email, pending.password);
  assert.equal(signedIn.statusCode, 200, signedIn.body);
  const passwordRequest = (email) =>
    fixture.request("POST", "/api/auth/request-password-reset", {
      body: { email, redirectTo: `${origin}/` },
    });
  const known = await passwordRequest(pending.email);
  const absent = await passwordRequest("does-not-exist@example.test");
  assert.equal(known.statusCode, 200);
  assert.deepEqual(known.json(), absent.json());
  const resetLink = await readMail("reset-password", pending.email);
  assert.equal(resetLink.origin, origin);
  const token = resetLink.pathname.split("/").at(-1);
  const newPassword = randomBytes(24).toString("hex");
  const reset = () =>
    fixture.request("POST", "/api/auth/reset-password", {
      body: { token, newPassword },
    });
  assert.equal((await reset()).statusCode, 200);
  assert.equal((await reset()).statusCode, 400);
  assert.equal(
    (await fixture.signIn(pending.email, pending.password)).statusCode,
    401,
  );
  assert.equal(
    (await fixture.signIn(pending.email, newPassword)).statusCode,
    200,
  );
  assert.equal(
    (
      await fixture.request("GET", "/api/v1/me", {
        cookie: fixture.cookieFrom(signedIn),
      })
    ).statusCode,
    401,
  );
});

test("authentication throttles repeated invalid attempts from the same connection address", async () => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const result = await fixture.signIn(
      "invalid@example.test",
      "fixture-invalid-password",
      { ip: "198.51.100.7" },
    );
    assert.equal(result.statusCode, 401);
  }
  const blocked = await fixture.signIn(
    "invalid@example.test",
    "fixture-invalid-password",
    { ip: "198.51.100.7" },
  );
  assert.equal(blocked.statusCode, 429, blocked.body);
});

test("private user metadata, catalog and role mutations enforce grants, resource ownership and strict input", async () => {
  ownArtist = await createArtist(true);
  otherArtist = await createArtist(true);
  privateArtist = await createArtist(false);
  const request = fixture.request;
  const list = "/api/v1/admin/users";
  const own = "/api/v1/me";
  const artistRoute = (key) => `/api/v1/artist/artists/${key}`;
  const manage = `${list}/${artist.id}/artist-ownership/${ownArtist.id}`;
  assert.equal((await request("GET", list)).statusCode, 401);
  for (const cookie of [user.cookie, artist.cookie, catalogAdmin.cookie]) {
    assert.equal((await request("GET", list, { cookie })).statusCode, 403);
  }
  const mine = await request("GET", own, { cookie: user.cookie });
  assert.equal(mine.json().id, user.id);
  assert.ok(!mine.body.includes(superAdmin.email));
  const protectedList = await request("GET", list + "?limit=1", {
    cookie: superAdmin.cookie,
  });
  assert.equal(protectedList.statusCode, 200, protectedList.body);
  assert.equal(protectedList.json().items.length, 1);
  assert.equal(protectedList.json().nextOffset, 1);
  assert.equal(
    (await request("GET", list + "?limit=51", { cookie: superAdmin.cookie }))
      .statusCode,
    400,
  );
  assert.equal(
    (await request("GET", "/api/v1/artists/" + privateArtist.id)).statusCode,
    404,
  );
  const publicArtist = await request("GET", "/api/v1/artists/" + ownArtist.id);
  assert.equal(publicArtist.statusCode, 200, publicArtist.body);
  assert.deepEqual(Object.keys(publicArtist.json()).sort(), [
    "artworkRef",
    "biography",
    "displayName",
    "id",
    "profiles",
    "slug",
  ]);
  assert.equal(publicArtist.json().artworkRef, null);
  assert.deepEqual(publicArtist.json().profiles, []);
  assert.equal(
    (
      await request("PATCH", artistRoute(ownArtist.id), {
        cookie: artist.cookie,
        body: { displayName: "Fictional Artist" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request("PUT", manage, {
        cookie: artist.cookie,
        body: { owned: true },
      })
    ).statusCode,
    403,
  );
  const grant = await request("PUT", manage, {
    cookie: superAdmin.cookie,
    body: { owned: true },
  });
  assert.equal(grant.statusCode, 200, grant.body);
  assert.equal(
    (
      await request("PATCH", artistRoute(otherArtist.id), {
        cookie: artist.cookie,
        body: { displayName: "Fictional Artist" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request("PATCH", artistRoute(ownArtist.id), {
        cookie: artist.cookie,
        body: { publish: true },
      })
    ).statusCode,
    400,
  );
  const edit = await request("PATCH", artistRoute(ownArtist.id), {
    cookie: artist.cookie,
    body: { displayName: "Fictional Artist" },
  });
  assert.equal(edit.statusCode, 200, edit.body);
  assert.equal(
    (
      await request("PUT", manage, {
        cookie: superAdmin.cookie,
        body: { owned: false },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await request("PATCH", artistRoute(ownArtist.id), {
        cookie: artist.cookie,
        body: { displayName: "Fictional Artist" },
      })
    ).statusCode,
    403,
  );
  const base = `${list}/${user.id}`;
  assert.equal(
    (
      await request("PUT", base + "/roles", {
        cookie: artist.cookie,
        body: { roles: ["super_administrator"], grants: [] },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request("PUT", `${list}/${superAdmin.id}/roles`, {
        cookie: superAdmin.cookie,
        body: { roles: ["user"], grants: [] },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request("PUT", base + "/roles", {
        cookie: superAdmin.cookie,
        body: { roles: ["artist"], grants: ["charts.publish"] },
      })
    ).statusCode,
    400,
  );
  const changed = await request("PUT", base + "/roles", {
    cookie: superAdmin.cookie,
    body: { roles: ["moderator"], grants: [] },
  });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(
    (await request("GET", own, { cookie: user.cookie })).statusCode,
    401,
  );
  user.cookie = fixture.cookieFrom(
    await fixture.signIn(user.email, user.password),
  );
  assert.ok(
    (await request("GET", own, { cookie: user.cookie }))
      .json()
      .permissions.includes("catalog.read"),
  );
  assert.equal(
    (
      await request("POST", own + "/data-requests", {
        cookie: user.cookie,
        body: { type: "export" },
      })
    ).statusCode,
    201,
  );
  const disabled = await request("PATCH", base, {
    cookie: superAdmin.cookie,
    body: { disabled: true },
  });
  assert.equal(disabled.statusCode, 200, disabled.body);
  assert.equal(
    (await request("GET", own, { cookie: user.cookie })).statusCode,
    401,
  );
  assert.equal(
    (await fixture.signIn(user.email, user.password)).statusCode,
    401,
  );
  const events = await fixture.database.adminAuditEvent.findMany({
    where: { OR: [{ entityId: user.id }, { entityId: ownArtist.id }] },
  });
  for (const action of [
    "identity.permissions",
    "identity.status",
    "identity.artist_ownership",
    "privacy.request.export",
  ]) {
    assert.ok(events.some((event) => event.action === action));
  }
});

test("unverified administrative memberships cannot substitute for the remaining login-capable super administrator", async () => {
  const owner = openDatabase(ownerDatabaseUrl);
  try {
    const unverified = await fixture.provision({ verifiedEmail: false });
    await owner.userRole.create({
      data: { role: "super_administrator", userId: unverified.id },
    });
    try {
      await assert.rejects(
        owner.user.update({
          where: { id: superAdmin.id },
          data: { disabledAt: new Date() },
        }),
      );
      await assert.rejects(
        owner.user.update({
          where: { id: superAdmin.id },
          data: { emailVerified: false },
        }),
      );
      await assert.rejects(
        owner.userRole.delete({
          where: {
            userId_role: { userId: superAdmin.id, role: "super_administrator" },
          },
        }),
      );
    } finally {
      await owner.userRole.delete({
        where: {
          userId_role: { userId: unverified.id, role: "super_administrator" },
        },
      });
    }
  } finally {
    await owner.$disconnect();
  }
});

test("malformed API payloads and documentation use the expected server policies", async () => {
  const request = fixture.request;
  const openapi = await request("GET", "/api/v1/openapi.json");
  assert.equal(openapi.statusCode, 200, openapi.body);
  const { components, paths } = openapi.json();
  assert.deepEqual(components.securitySchemes.cookie, {
    type: "apiKey",
    in: "cookie",
    name: "better-auth.session_token",
  });
  const authReset = paths["/api/auth/reset-password"].post;
  const jsonSchema = (operation) =>
    operation.requestBody.content["application/json"].schema;
  assert.deepEqual(jsonSchema(authReset).required.sort(), [
    "newPassword",
    "token",
  ]);
  for (const path of ["revoke-sessions", "revoke-other-sessions"]) {
    assert.deepEqual(paths[`/api/auth/${path}`].post.security, [
      { cookie: [] },
    ]);
  }
  const latest = paths["/api/v1/charts/{chart}/latest"].get;
  assert.equal(latest.security, undefined);
  assert.equal(
    latest.parameters.find(({ name }) => name === "limit").schema.maximum,
    100,
  );
  assert.ok(latest.responses["304"]);
  const chartSchema =
    latest.responses["200"].content["application/json"].schema;
  assert.equal(
    chartSchema.properties.items.items.properties.streams.properties.combined
      .type,
    "string",
  );
  assert.equal(chartSchema.properties.methodologyVersion.type, "integer");
  const publish = paths["/api/v1/admin/charts/{chart}/publish"].post;
  assert.deepEqual(publish.security, [{ cookie: [] }]);
  assert.deepEqual(jsonSchema(publish).required.sort(), [
    "date",
    "editionId",
    "reason",
    "requestKey",
  ]);
  assert.equal(jsonSchema(publish).additionalProperties, false);
  assert.ok(publish.responses["422"]);
  const createArtist = paths["/api/v1/admin/catalog/artists"].post;
  assert.equal(jsonSchema(createArtist).additionalProperties, false);
  assert.deepEqual(jsonSchema(createArtist).required.sort(), [
    "displayName",
    "slug",
  ]);
  const invalid = await request("POST", "/api/v1/admin/catalog/artists", {
    cookie: catalogAdmin.cookie,
    body: { slug: "valid-slug", displayName: "Fiction", internalNote: "no" },
  });
  assert.equal(invalid.statusCode, 400, invalid.body);
  assert.equal(
    (
      await request("POST", "/api/v1/admin/catalog/artists", {
        cookie: catalogAdmin.cookie,
        body: { slug: "oversized", displayName: "x".repeat(70000) },
      })
    ).statusCode,
    413,
  );
  const response = await request("GET", "/api/v1/artists/" + randomUUID());
  assert.equal(response.statusCode, 404);
  assert.equal(response.headers["x-content-type-options"], "nosniff");

  const createTrack = await request("POST", "/api/v1/admin/catalog/tracks", {
    cookie: catalogAdmin.cookie,
    body: {
      slug: "public-link-fixture",
      title: "Fictional track",
      publish: true,
    },
  });
  assert.equal(createTrack.statusCode, 201, createTrack.body);
  const trackId = createTrack.json().id;
  const mapping = { trackId, effectiveFrom: "2025-01-01" };
  const spotify = await request(
    "POST",
    "/api/v1/admin/catalog/track-recordings",
    {
      cookie: catalogAdmin.cookie,
      body: {
        ...mapping,
        platform: "SPOTIFY",
        externalId: "fictional-spotify-recording",
        url: "https://open.spotify.com/track/fictional?si=fixture#fragment",
      },
    },
  );
  assert.equal(spotify.statusCode, 201, spotify.body);
  const soundcloud = await request(
    "POST",
    "/api/v1/admin/catalog/track-recordings",
    {
      cookie: catalogAdmin.cookie,
      body: {
        ...mapping,
        platform: "SOUNDCLOUD",
        externalId: "fictional-soundcloud-recording",
        url: "https://soundcloud.com/operator/fictional-track/s-fixture",
      },
    },
  );
  assert.equal(soundcloud.statusCode, 403, soundcloud.body);
  const track = await request("GET", `/api/v1/tracks/${trackId}`);
  assert.equal(track.statusCode, 200, track.body);
  assert.deepEqual(track.json().platformLinks, [
    {
      platform: "SPOTIFY",
      url: "https://open.spotify.com/track/fictional",
    },
  ]);
});
