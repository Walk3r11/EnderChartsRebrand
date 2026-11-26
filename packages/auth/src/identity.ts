import { AsyncLocalStorage } from "node:async_hooks";
import { isIP } from "node:net";
import { APIError, betterAuth } from "better-auth";
import type { BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { verifyPassword } from "better-auth/crypto";
import type { DatabaseClient } from "@endercharts/database";
import {
  isRole,
  permissionsFor,
  recentAuthenticationMs,
  type Principal,
} from "./permissions.js";

export type IdentityMail = {
  type: "verify-email" | "reset-password";
  email: string;
  url: string;
};

export type IdentityOptions = {
  database: DatabaseClient;
  origin: string;
  secret: string;
  secure: boolean;
  sendMail: (mail: IdentityMail) => Promise<void>;
  clientIpHeader?: "x-endercharts-client-ip";
};

export interface Identity {
  handler(request: Request): Promise<Response>;
  principal(headers: Headers): Promise<Principal | null>;
}

const publicAuthRoute = new Map([
  ["/api/auth/sign-in/email", "POST"],
  ["/api/auth/sign-out", "POST"],
  ["/api/auth/get-session", "GET"],
  ["/api/auth/send-verification-email", "POST"],
  ["/api/auth/verify-email", "GET"],
  ["/api/auth/request-password-reset", "POST"],
  ["/api/auth/reset-password", "POST"],
  ["/api/auth/revoke-sessions", "POST"],
  ["/api/auth/revoke-other-sessions", "POST"],
]);

const recoveryRequests = new Set([
  "/api/auth/request-password-reset",
  "/api/auth/send-verification-email",
]);

type IdentityTransaction = Parameters<
  Parameters<DatabaseClient["$transaction"]>[0]
>[0];

type CredentialOperation =
  { action: "sign-in"; verifiedHash?: string } | { action: "reset" };

function requestOrigin(
  options: Pick<IdentityOptions, "origin" | "secret" | "secure">,
): string {
  const url = new URL(options.origin);
  if (
    url.origin !== options.origin ||
    url.username ||
    url.password ||
    (options.secure && url.protocol !== "https:") ||
    (!options.secure &&
      (url.protocol !== "http:" ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) {
    throw new Error(
      "Authentication requires a canonical HTTPS origin or a loopback development origin",
    );
  }
  if (options.secret.trim() !== options.secret || options.secret.length < 32) {
    throw new Error(
      "Authentication requires a generated secret of at least 32 characters",
    );
  }
  return url.origin;
}

function json(
  status: number,
  value: unknown,
  upstream?: Response,
  cookies = false,
): Response {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  if (cookies) {
    for (const cookie of upstream?.headers.getSetCookie() ?? []) {
      headers.append("set-cookie", cookie);
    }
  }
  if (status === 429) {
    const retryAfter =
      upstream?.headers.get("retry-after") ??
      upstream?.headers.get("x-retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);
  }
  return Response.json(value, { status, headers });
}

function error(
  status: number,
  code: string,
  message: string,
  upstream?: Response,
): Response {
  return json(status, { error: { code, message } }, upstream);
}

export async function principalForSession(
  database: Pick<DatabaseClient, "session">,
  userId: string,
  sessionId: string,
): Promise<Principal | null> {
  const session = await database.session.findFirst({
    where: {
      id: sessionId,
      userId,
      expiresAt: { gt: new Date() },
      user: { disabledAt: null, emailVerified: true },
    },
    select: {
      id: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          roles: { select: { role: true }, orderBy: { role: "asc" } },
          permissions: { select: { permission: true } },
        },
      },
    },
  });
  if (!session) return null;
  const user = session.user;
  const roles = [
    ...new Set([
      "user" as const,
      ...user.roles.map(({ role }) => role).filter(isRole),
    ]),
  ];
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    sessionId: session.id,
    authenticatedAt: session.createdAt,
    roles,
    permissions: permissionsFor(
      roles,
      user.permissions.map(({ permission }) => permission),
    ),
  };
}

export function createIdentity(options: IdentityOptions): Identity {
  const origin = requestOrigin(options);
  const { database, secret, secure } = options;
  const ipHeader = options.clientIpHeader ?? "x-endercharts-client-ip";
  const credentialOperation = new AsyncLocalStorage<CredentialOperation>();
  const createAdapter = prismaAdapter(database, {
    provider: "postgresql",
    transaction: true,
  });

  function withAccessFence<Result>(
    work: (tx: IdentityTransaction) => Promise<Result>,
  ): Promise<Result> {
    return database.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
        return work(tx);
      },
      { isolationLevel: "ReadCommitted", timeout: 15_000 },
    );
  }

  const send = async (
    type: IdentityMail["type"],
    email: string,
    url: string,
  ): Promise<void> => {
    const link = new URL(url);
    if (link.origin !== origin) return;
    // Keep mail delivery latency and failures out of public recovery responses.
    void Promise.resolve()
      .then(() => options.sendMail({ type, email, url }))
      .catch(() => undefined);
  };
  const auth = betterAuth({
    appName: "EnderCharts",
    secret,
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    database(authOptions: BetterAuthOptions) {
      const adapter = createAdapter(authOptions);
      const { create, transaction } = adapter;
      const transactionAdapter = (tx: IdentityTransaction) =>
        prismaAdapter(tx, { provider: "postgresql" })(authOptions);

      adapter.create = async (input) => {
        if (input.model !== "session") return create(input);

        const operation = credentialOperation.getStore();
        const { userId } = input.data as { userId?: unknown };
        if (
          operation?.action !== "sign-in" ||
          !operation.verifiedHash ||
          typeof userId !== "string"
        ) {
          throw new APIError("UNAUTHORIZED");
        }

        // Password verification is expensive and runs before the lock. Check that
        // it is still current before writing a session under the revocation fence.
        return withAccessFence(async (tx) => {
          const credential = await tx.account.findFirst({
            where: {
              userId,
              accountId: userId,
              providerId: "credential",
              user: { emailVerified: true, disabledAt: null },
            },
            select: { password: true },
          });
          if (credential?.password !== operation.verifiedHash)
            throw new APIError("UNAUTHORIZED");
          return transactionAdapter(tx).create(input);
        });
      };

      adapter.transaction = (work) => {
        if (credentialOperation.getStore()?.action !== "reset")
          return transaction(work);
        // Take the lock before Better Auth takes any snapshot for session deletion.
        // Token consumption, revocation and password replacement share this transaction.
        return withAccessFence((tx) => work(transactionAdapter(tx)));
      };

      return adapter;
    },
    logger: { disabled: true },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/" },
      trustedProxyHeaders: false,
      ipAddress: { ipAddressHeaders: [ipHeader] },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      password: {
        async verify(input) {
          const verified = await verifyPassword(input);
          const operation = credentialOperation.getStore();
          if (verified && operation?.action === "sign-in")
            operation.verifiedHash = input.hash;
          return verified;
        },
      },
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 900,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) =>
        send("reset-password", user.email, url),
    },
    emailVerification: {
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 900,
      sendVerificationEmail: ({ user, url }) =>
        send("verify-email", user.email, url),
    },
    session: {
      expiresIn: 86_400,
      freshAge: recentAuthenticationMs / 1000,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/request-password-reset": { window: 60, max: 5 },
        "/send-verification-email": { window: 60, max: 5 },
        "/reset-password": { window: 60, max: 8 },
      },
    },
  });

  async function principal(headers: Headers): Promise<Principal | null> {
    const result = await auth.api.getSession({
      headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (!result) return null;
    return principalForSession(database, result.user.id, result.session.id);
  }

  async function handler(request: Request): Promise<Response> {
    const location = new URL(request.url);
    const pathname = location.pathname;
    const method = publicAuthRoute.get(pathname);
    if (!method)
      return error(404, "not_found", "Authentication route not found.");
    if (method !== request.method)
      return error(405, "method_not_allowed", "Method not allowed.");

    if (
      location.origin !== origin ||
      (request.method === "POST" && request.headers.get("origin") !== origin)
    ) {
      return error(403, "origin_rejected", "Request origin is not permitted.");
    }

    if (pathname === "/api/auth/reset-password") {
      const mediaType = request.headers.get("content-type")?.split(";", 1)[0];
      if (mediaType?.trim().toLowerCase() !== "application/json") {
        return error(
          415,
          "unsupported_content_type",
          "Use a JSON request body.",
        );
      }
      const body: unknown = await request
        .clone()
        .json()
        .catch(() => null);
      if (
        location.searchParams.has("token") ||
        !body ||
        typeof body !== "object" ||
        !("token" in body) ||
        typeof body.token !== "string" ||
        !body.token ||
        !("newPassword" in body) ||
        typeof body.newPassword !== "string"
      ) {
        return error(
          400,
          "invalid_request",
          "The authentication request could not be completed.",
        );
      }
    }
    const headers = new Headers(request.headers);
    if (!isIP(headers.get(ipHeader) ?? "")) {
      // Direct loopback calls have a bounded bucket. Ingress supplies the trusted header.
      headers.set(ipHeader, "127.0.0.1");
    }

    try {
      const authRequest = new Request(request, { headers });
      const operation: CredentialOperation | undefined =
        pathname === "/api/auth/sign-in/email"
          ? { action: "sign-in" }
          : pathname === "/api/auth/reset-password"
            ? { action: "reset" }
            : undefined;
      const response = operation
        ? await credentialOperation.run(operation, () =>
            auth.handler(authRequest),
          )
        : await auth.handler(authRequest);
      if (response.status === 429) {
        return error(
          429,
          "rate_limited",
          "Too many authentication requests.",
          response,
        );
      }

      if (recoveryRequests.has(pathname)) return json(200, { status: true });
      if (pathname === "/api/auth/sign-in/email" && !response.ok) {
        return error(
          401,
          "invalid_credentials",
          "Email or password is incorrect.",
        );
      }

      if (!response.ok && pathname !== "/api/auth/verify-email") {
        return response.status >= 500
          ? error(
              503,
              "auth_unavailable",
              "Authentication is temporarily unavailable.",
            )
          : error(
              400,
              "invalid_request",
              "The authentication request could not be completed.",
            );
      }

      if (pathname === "/api/auth/get-session") {
        const result: unknown = await response.json();
        const data = result as {
          user?: { id?: unknown };
          session?: { id?: unknown };
        } | null;
        const own =
          typeof data?.user?.id === "string" &&
          typeof data.session?.id === "string"
            ? await principalForSession(database, data.user.id, data.session.id)
            : null;
        return json(
          200,
          own
            ? {
                user: {
                  id: own.id,
                  email: own.email,
                  name: own.name,
                  emailVerified: true,
                },
              }
            : null,
        );
      }

      if (pathname === "/api/auth/sign-in/email") {
        const data: unknown = await response.json();
        const user = (
          data as {
            user?: {
              id?: unknown;
              email?: unknown;
              name?: unknown;
              emailVerified?: unknown;
            };
          }
        ).user;
        if (
          !user ||
          typeof user.id !== "string" ||
          typeof user.email !== "string" ||
          typeof user.name !== "string" ||
          user.emailVerified !== true
        ) {
          return error(
            401,
            "invalid_credentials",
            "Email or password is incorrect.",
          );
        }
        return json(
          200,
          {
            user: {
              id: user.id,
              email: user.email,
              name: user.name,
              emailVerified: true,
            },
          },
          response,
          true,
        );
      }

      if (pathname === "/api/auth/verify-email" && !response.ok) {
        const redirect = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && redirect) {
          const target = new URL(redirect, origin);
          if (target.origin === origin && !target.searchParams.has("error"))
            return json(200, { status: true });
        }
        return error(
          400,
          "invalid_request",
          "The verification link could not be used.",
        );
      }
      return json(200, { status: true }, response, true);
    } catch {
      if (recoveryRequests.has(pathname)) return json(200, { status: true });
      if (pathname === "/api/auth/sign-in/email") {
        return error(
          401,
          "invalid_credentials",
          "Email or password is incorrect.",
        );
      }
      return error(
        503,
        "auth_unavailable",
        "Authentication is temporarily unavailable.",
      );
    }
  }

  return { handler, principal };
}
