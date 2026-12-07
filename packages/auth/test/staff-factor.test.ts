import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { randomBytes } from "node:crypto";
import { createDatabase } from "@endercharts/database";
import { describe, expect, it } from "vitest";
import {
  createIdentity,
  isRecentPrincipal,
  principalForSession,
  provisionLocalUser,
  provisionStaffFactor,
} from "../src/index.js";
import { createAuthThrottle } from "../src/staff-factor.js";

const runtimeUrl = process.env.DATABASE_TEST_URL;
const ownerUrl = process.env.DATABASE_STAFF_MFA_OWNER_TEST_URL;
const origin = "https://mfa.example.test";
const connect = (url: string) =>
  createDatabase({
    url,
    maxConnections: 6,
    connectionTimeoutMs: 5_000,
    statementTimeoutMs: 10_000,
  });

function cookie(response: Response, name: string) {
  const value = response.headers
    .getSetCookie()
    .find((candidate) => candidate.startsWith(name));
  expect(value).toBeTruthy();
  return value!.split(";")[0]!;
}

describe.skipIf(!runtimeUrl || !ownerUrl)(
  "staff factor with a restricted PostgreSQL login",
  () => {
    it("requires supervised enrollment, binds the second factor to the session, verifies OTP/recovery and denies stale or revoked proofs", async () => {
      const runtime = connect(runtimeUrl!);
      const owner = connect(ownerUrl!);
      const secret = randomBytes(32).toString("base64url");
      const email = `mfa-${randomBytes(8).toString("hex")}@example.test`;
      const password = randomBytes(24).toString("hex");
      const settings = {
        database: runtime,
        origin,
        secret,
        secure: true,
        staffMfa: true,
        async sendMail() {},
      };
      const identity = createIdentity(settings);
      const replica = createIdentity(settings);
      const network = `198.18.${randomBytes(1)[0]}.101`;
      function request(
        path: string,
        options: {
          body?: object;
          cookie?: string;
          ip?: string;
          peer?: typeof identity;
        } = {},
      ) {
        const headers = new Headers({
          "x-endercharts-client-ip": options.ip ?? network,
        });
        if (options.cookie) headers.set("cookie", options.cookie);
        if (options.body) {
          headers.set("origin", origin);
          headers.set("content-type", "application/json");
        }
        return (options.peer ?? identity).handler(
          new Request(new URL(path, origin), {
            headers,
            method: options.body ? "POST" : "GET",
            ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          }),
        );
      }
      const signIn = () =>
        request("/api/auth/sign-in/email", { body: { email, password } });
      const pendingCookie = (response: Response) =>
        cookie(response, "__Secure-better-auth.session_token=");
      const verify = (code: string, session: string, peer = identity) =>
        request("/api/auth/staff/verify", {
          body: { code },
          cookie: session,
          peer,
        });
      const principal = (value: string) =>
        replica.principal(new Headers({ cookie: value }));
      try {
        const user = await provisionLocalUser(owner, {
          email,
          name: "Fictional Factor Operator",
          password,
          role: "moderator",
          verifiedEmail: true,
        });
        const unenrolled = await signIn();
        expect(unenrolled.status).toBe(200);
        expect(
          ((await unenrolled.json()) as { staffMfaRequired: boolean })
            .staffMfaRequired,
        ).toBe(true);
        const first = pendingCookie(unenrolled);
        expect(await principal(first)).toBeNull();
        for (const name of ["revoke-sessions", "revoke-other-sessions"])
          expect(
            (await request(`/api/auth/${name}`, { body: {}, cookie: first }))
              .status,
          ).toBe(401);
        expect(
          await (
            await request("/api/auth/staff/status", { cookie: first })
          ).json(),
        ).toEqual({
          required: true,
          enrolled: false,
          verified: false,
          recent: false,
        });
        let bundle!: { uri: string; recoveryCodes: string[] };
        await provisionStaffFactor(owner, {
          email,
          secret,
          async deliver(value) {
            bundle = value;
          },
        });
        expect(
          (await request("/api/auth/staff/status", { cookie: first })).status,
        ).toBe(401);
        const firstFactor = pendingCookie(await signIn());
        const secondFactor = pendingCookie(await signIn());
        const otpSecret = new URL(bundle.uri).searchParams.get("secret")!;
        const generator = createOTP(base32.decode(otpSecret), {
          digits: 6,
          period: 30,
        });
        const factorCode = await generator.totp();
        const verified = await verify(factorCode, firstFactor);
        expect(verified.status).toBe(200);
        const proof = cookie(verified, "__Host-endercharts.staff_proof=");
        expect(verified.headers.getSetCookie()[0]).toMatch(
          /HttpOnly; SameSite=Lax; Path=\/; Max-Age=86400; Secure/,
        );
        expect(await principal(firstFactor)).toBeNull();
        expect(await principal(`${secondFactor}; ${proof}`)).toBeNull();
        const fullyAuthenticated = `${firstFactor}; ${proof}`;
        const staff = (await principal(fullyAuthenticated))!;
        expect(staff.permissions).toContain("catalog.read");
        expect(isRecentPrincipal(staff)).toBe(true);
        expect((await verify(factorCode, secondFactor, replica)).status).toBe(
          400,
        );
        const recovery = await verify(
          bundle.recoveryCodes[0]!,
          secondFactor,
          replica,
        );
        expect(recovery.status).toBe(200);
        const replayTarget = pendingCookie(await signIn());
        expect(
          (await verify(bundle.recoveryCodes[0]!, replayTarget, replica))
            .status,
        ).toBe(400);
        await runtime.session.update({
          where: { id: staff.sessionId },
          data: {
            staffVerifiedAt: new Date(Date.now() - 16 * 60_000),
          },
        });
        const stale = (await principal(fullyAuthenticated))!;
        expect(isRecentPrincipal(stale)).toBe(false);
        expect(
          await principalForSession(runtime, staff.id, staff.sessionId, {
            required: true,
            proof: stale.staffProof,
          }),
        ).toEqual(stale);
        expect(
          (await verify(bundle.recoveryCodes[1]!, fullyAuthenticated)).status,
        ).toBe(200);
        expect(await principal(fullyAuthenticated)).toBeNull();
        await provisionStaffFactor(owner, {
          email,
          secret,
          async deliver() {},
        });
        expect(
          await runtime.session.count({ where: { userId: user.id } }),
        ).toBe(0);
        expect(await principal(fullyAuthenticated)).toBeNull();
      } finally {
        await Promise.all([runtime.$disconnect(), owner.$disconnect()]);
      }
    }, 20_000);

    it("shares fixed-window attempt limits atomically across API processes", async () => {
      const runtime = connect(runtimeUrl!);
      const secret = randomBytes(32).toString("base64url");
      const address = `fictional-${randomBytes(8).toString("hex")}@example.test`;
      const left = createAuthThrottle(runtime, secret);
      const right = createAuthThrottle(runtime, secret);
      try {
        const requests = Array.from({ length: 15 }, (_, index) =>
          (index % 2 ? left : right)("sign-in:account", address, 5, 60_000),
        );
        const values = await Promise.all(requests);
        expect(values.filter((delay) => delay === 0)).toHaveLength(5);
        expect(values.filter((delay) => delay === 60)).toHaveLength(10);
        expect(
          await left("sign-in:account", `separate-${address}`, 5, 60_000),
        ).toBe(0);
      } finally {
        await runtime.$disconnect();
      }
    }, 20_000);
  },
);
