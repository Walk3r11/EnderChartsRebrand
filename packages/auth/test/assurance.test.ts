import { randomBytes, randomUUID } from "node:crypto";
import { createDatabase } from "@endercharts/database";
import { describe, expect, it } from "vitest";
import {
  createIdentity,
  isRecentPrincipal,
  permissionsFor,
  provisionLocalUser,
  type IdentityMail,
  type Role,
} from "../src/index.js";

describe("identity permission model", () => {
  it("gives each lower privilege role only its intended scope", () => {
    expect(permissionsFor(["user"], [])).toEqual(["account.self"]);
    expect(permissionsFor(["artist"], ["charts.publish"])).toEqual([
      "account.self",
      "artists.edit.owned",
    ]);
    expect(permissionsFor(["moderator"], ["charts.correct"])).toEqual([
      "account.self",
      "catalog.read",
      "observations.read",
      "collection.read",
      "anomalies.read",
    ]);
    const regularAdmin = permissionsFor(
      ["administrator"],
      ["users.manage", "charts.correct", "unknown"],
    );
    expect(regularAdmin).toEqual(
      expect.arrayContaining([
        "catalog.write",
        "charts.generate",
        "charts.correct",
      ]),
    );
    expect(regularAdmin).not.toContain("users.manage");
    expect(regularAdmin).not.toContain("charts.publish");
    expect(regularAdmin).not.toContain("unknown");
    const superAdmin = permissionsFor(
      ["super_administrator"],
      ["charts.publish"],
    );
    expect(superAdmin).toEqual(
      expect.arrayContaining([
        "roles.manage",
        "users.manage",
        "charts.publish",
      ]),
    );
    expect(superAdmin).not.toContain("charts.correct");
  });

  it("requires authentication within the last 15 minutes and rejects future timestamps", () => {
    const now = Date.UTC(2026, 10, 26);
    const principal = {
      id: "fixture",
      email: "fixture@example.test",
      name: "Fixture",
      sessionId: "fixture-session",
      authenticatedAt: new Date(now - 15 * 60_000),
      roles: ["user"] satisfies Role[],
      permissions: permissionsFor(["user"], []),
    };
    expect(isRecentPrincipal(principal, now)).toBe(true);
    expect(isRecentPrincipal(principal, now + 1)).toBe(false);
    expect(
      isRecentPrincipal(
        { ...principal, authenticatedAt: new Date(now + 1) },
        now,
      ),
    ).toBe(false);
  });
});

const integrationUrl = process.env.DATABASE_TEST_URL;

describe.skipIf(!integrationUrl)("Better Auth with PostgreSQL", () => {
  it("verifies a fixture identity, filters responses, revokes sessions, and throttles sign-in", async () => {
    const database = createDatabase({
      url: integrationUrl!,
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 5_000,
    });
    const suffix = randomUUID();
    const email = `phase4-assurance-${suffix}@example.test`;
    const unknownEmail = `unknown-${suffix}@example.test`;
    const name = "Phase Four Assurance";
    const password = randomBytes(24).toString("hex");
    const replacement = randomBytes(24).toString("hex");
    const origin = "https://identity.example.test";
    const secret = randomBytes(32).toString("hex");
    const mail: IdentityMail[] = [];
    const delivery = Promise.withResolvers<void>();
    const ipBase = randomBytes(2).toString("hex");
    const identity = createIdentity({
      database,
      origin,
      secure: true,
      secret,
      sendMail: async (message) => {
        mail.push(message);
        if (message.type === "verify-email") await delivery.promise;
      },
    });
    type Payload = Record<string, string | boolean>;
    const request = (
      path: string,
      body?: Payload,
      {
        cookie = "",
        requestOrigin = origin,
        bucket = 1,
      }: {
        cookie?: string;
        requestOrigin?: string;
        bucket?: number;
      } = {},
    ) => {
      const headers = new Headers({
        "x-endercharts-client-ip": `2001:db8:${ipBase}:${bucket}::1`,
      });
      if (cookie) headers.set("cookie", cookie);
      if (body) {
        headers.set("origin", requestOrigin);
        headers.set("content-type", "application/json");
      }
      return identity.handler(
        new Request(new URL(path, origin), {
          method: body ? "POST" : "GET",
          headers,
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      );
    };
    const signIn = (address: string, key: string, bucket = 1) =>
      request(
        "/api/auth/sign-in/email",
        { email: address, password: key },
        { bucket },
      );
    const login = async (key: string, id: string, bucket = 1) => {
      const response = await signIn(email, key, bucket);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({
        user: { id, name, email, emailVerified: true },
      });
      const secureSessionCookie = response.headers
        .getSetCookie()
        .find((cookie) =>
          /^__(?:secure|host)-better-auth\.session_token=/i.test(cookie),
        );
      expect(Boolean(secureSessionCookie)).toBe(true);
      expect(
        secureSessionCookie
          ?.split(";")
          .slice(1)
          .map((entry) => entry.trim().toLowerCase()),
      ).toEqual(
        expect.arrayContaining([
          "secure",
          "httponly",
          "samesite=lax",
          "path=/",
        ]),
      );
      expect(Boolean(secureSessionCookie?.includes("Domain="))).toBe(false);
      return secureSessionCookie!.split(";")[0]!;
    };

    async function throughAccessFence<Result>(work: () => Promise<Result>) {
      const { pending } = await database.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
        const pending = work();
        void pending.catch(() => undefined);
        await expect
          .poll(
            async () => {
              const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (
              SELECT 1 FROM pg_locks
              WHERE locktype = 'advisory' AND NOT granted
                AND classid = 0 AND objid = 524530003 AND objsubid = 1
                AND pg_backend_pid() = ANY (pg_blocking_pids(pid))
            ) AS waiting
          `;
              return row?.waiting;
            },
            { timeout: 3_500 },
          )
          .toBe(true);
        return { pending };
      });
      return pending;
    }

    try {
      const user = await provisionLocalUser(database, {
        email,
        name,
        password,
        role: "administrator",
      });
      const account = await database.account.findFirst({
        where: { userId: user.id },
        select: { password: true },
      });
      expect(Boolean(account?.password && account.password !== password)).toBe(
        true,
      );

      expect(
        (
          await request("/api/auth/sign-up/email", {
            email: unknownEmail,
            name,
            password,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(
            "/api/auth/sign-in/email",
            { email, password },
            {
              requestOrigin: "https://other.example.test",
            },
          )
        ).status,
      ).toBe(403);
      const unverified = await signIn(email, password);
      const unknown = await signIn(unknownEmail, password);
      const invalid = await signIn(email, replacement);
      expect([unverified.status, unknown.status, invalid.status]).toEqual([
        401, 401, 401,
      ]);
      const generic = await unknown.json();
      expect(await unverified.json()).toEqual(generic);
      expect(await invalid.json()).toEqual(generic);

      const pendingVerification = request("/api/auth/send-verification-email", {
        email,
        callbackURL: "/account",
      });
      let verificationStatus: number | undefined;
      void pendingVerification.then((response) => {
        verificationStatus = response.status;
      });
      await expect.poll(() => verificationStatus, { timeout: 3_500 }).toBe(200);
      delivery.resolve();
      const sendVerification = await pendingVerification;
      expect(sendVerification.status).toBe(200);
      expect(await sendVerification.json()).toEqual({ status: true });
      await expect.poll(() => mail.length).toBe(1);
      const verification = mail.shift()!;
      expect(verification.type).toBe("verify-email");
      const verified = await request(verification.url);
      expect(verified.status).toBe(200);
      expect(verified.headers.getSetCookie()).toHaveLength(0);
      expect(await verified.json()).toEqual({ status: true });

      const first = await throughAccessFence(() => login(password, user.id));
      const session = await request("/api/auth/get-session", undefined, {
        cookie: first,
      });
      expect(await session.json()).toEqual({
        user: { id: user.id, name, email, emailVerified: true },
      });
      const principal = await identity.principal(
        new Headers({ cookie: first }),
      );
      expect(principal?.roles).toEqual(["user", "administrator"]);
      expect(principal?.permissions).not.toContain("charts.publish");
      await database.session.update({
        where: { id: principal!.sessionId },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });
      expect(
        await identity.principal(new Headers({ cookie: first })),
      ).toBeNull();

      const second = await login(password, user.id, 2);
      const third = await login(password, user.id, 2);
      const revokeOthers = await request(
        "/api/auth/revoke-other-sessions",
        {},
        { cookie: second },
      );
      expect(revokeOthers.status).toBe(200);
      expect(
        Boolean(await identity.principal(new Headers({ cookie: second }))),
      ).toBe(true);
      expect(
        await identity.principal(new Headers({ cookie: third })),
      ).toBeNull();
      const fourth = await login(password, user.id, 2);
      expect(
        Boolean(await identity.principal(new Headers({ cookie: fourth }))),
      ).toBe(true);
      const recovery = await request("/api/auth/request-password-reset", {
        email,
        redirectTo: `${origin}/reset-password`,
      });
      const excluded = await request("/api/auth/request-password-reset", {
        email: unknownEmail,
        redirectTo: `${origin}/reset-password`,
      });
      expect([recovery.status, excluded.status]).toEqual([200, 200]);
      expect(await recovery.json()).toEqual({ status: true });
      expect(await excluded.json()).toEqual({ status: true });
      await expect.poll(() => mail.length).toBe(1);
      const reset = mail.shift()!;
      expect(reset.type).toBe("reset-password");
      const resetUrl = new URL(reset.url);
      expect(resetUrl.pathname).toBe("/admin/reset-password");
      expect(resetUrl.search).toBe("");
      const token = new URLSearchParams(resetUrl.hash.slice(1)).get("token")!;
      expect(token).toBeTruthy();

      const queryOnly = new URL("/api/auth/reset-password", origin);
      queryOnly.searchParams.set("token", token);
      expect(
        (await request(queryOnly.href, { newPassword: replacement })).status,
      ).toBe(400);
      expect(
        Boolean(await identity.principal(new Headers({ cookie: fourth }))),
      ).toBe(true);

      const changed = await throughAccessFence(() =>
        request("/api/auth/reset-password", {
          token,
          newPassword: replacement,
        }),
      );
      expect(changed.status).toBe(200);
      expect(await changed.json()).toEqual({ status: true });
      expect(
        await identity.principal(new Headers({ cookie: second })),
      ).toBeNull();
      expect(
        await identity.principal(new Headers({ cookie: fourth })),
      ).toBeNull();
      expect(
        (
          await request("/api/auth/reset-password", {
            token,
            newPassword: password,
          })
        ).status,
      ).toBe(400);

      expect((await signIn(email, password, 2)).status).toBe(401);
      const active = await login(replacement, user.id, 2);
      const logout = await request(
        "/api/auth/sign-out",
        {},
        { cookie: active },
      );
      expect(logout.status).toBe(200);
      expect(
        await identity.principal(new Headers({ cookie: active })),
      ).toBeNull();
      const disabled = await login(replacement, user.id, 2);
      await database.user.update({
        where: { id: user.id },
        data: { disabledAt: new Date() },
      });
      expect(
        await identity.principal(new Headers({ cookie: disabled })),
      ).toBeNull();
      expect((await signIn(email, replacement, 2)).status).toBe(401);

      for (let attempt = 0; attempt < 8; attempt++) {
        expect((await signIn(unknownEmail, password, 3)).status).toBe(401);
      }
      const limited = await signIn(unknownEmail, password, 3);
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      delivery.resolve();
      await database.$disconnect();
    }
  }, 40_000);
});
