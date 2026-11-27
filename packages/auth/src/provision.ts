import { randomUUID } from "node:crypto";
import process from "node:process";
import { hashPassword } from "better-auth/crypto";
import type { DatabaseClient } from "@endercharts/database";
import {
  explicitPermissions,
  isRole,
  type ExplicitPermission,
  type Role,
} from "./permissions.js";

type IdentityTransaction = Parameters<
  Parameters<DatabaseClient["$transaction"]>[0]
>[0];

type Credentials = {
  email: string;
  name: string;
  password: string;
  verifiedEmail?: boolean;
};

const writeLock = 524_530_003;

function validatedCredentials(input: Credentials) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !name ||
    name.length > 120 ||
    input.password.length < 12 ||
    input.password.length > 128
  ) {
    throw new Error(
      "Use a valid email, display name and password of 12–128 characters.",
    );
  }
  return { email, name };
}

type ProvisionOptions = Credentials & {
  role?: Exclude<Role, "super_administrator">;
  grants?: readonly ExplicitPermission[];
};

async function createCredentialUser(
  tx: IdentityTransaction,
  data: { email: string; name: string; emailVerified: boolean },
  passwordHash: string,
  role: Role,
  grants: readonly ExplicitPermission[],
) {
  const user = await tx.user.create({
    data: { id: randomUUID(), ...data },
    select: { id: true, name: true, email: true, emailVerified: true },
  });
  await tx.account.create({
    data: {
      id: randomUUID(),
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: passwordHash,
    },
  });
  await tx.userRole.create({ data: { userId: user.id, role } });
  for (const permission of new Set(grants)) {
    await tx.userPermission.create({ data: { userId: user.id, permission } });
  }
  return user;
}

async function provision(
  database: DatabaseClient,
  input: Credentials,
  role: Role,
  grants: readonly ExplicitPermission[],
  firstAdministrator: boolean,
) {
  const data = validatedCredentials(input);
  const password = await hashPassword(input.password);
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${writeLock}::bigint)`;
    if (
      firstAdministrator &&
      ((await tx.userRole.count({ where: { role: "super_administrator" } })) !==
        0 ||
        (await tx.adminAuditEvent.count({
          where: { action: "identity.bootstrap_super_administrator" },
        })) !== 0)
    ) {
      throw new Error(
        "Initial super administrator provisioning is already complete.",
      );
    }

    const user = await createCredentialUser(
      tx,
      {
        ...data,
        emailVerified: input.verifiedEmail ?? false,
      },
      password,
      role,
      grants,
    );
    await tx.adminAuditEvent.create({
      data: {
        actorId: user.id,
        action: firstAdministrator
          ? "identity.bootstrap_super_administrator"
          : "identity.provision_fixture_user",
        entityType: "user",
        entityId: user.id,
        details: { role, verifiedEmail: user.emailVerified },
      },
    });
    return user;
  });
}

export function bootstrapSuperAdministrator(
  database: DatabaseClient,
  input: Credentials,
) {
  const environment =
    process.env.APP_ENV ??
    (process.env.NODE_ENV === "test" ? "test" : undefined);
  if (
    input.verifiedEmail &&
    environment !== "local" &&
    environment !== "test"
  ) {
    throw new Error(
      "Preverified bootstrap is available only in local and test environments.",
    );
  }
  return provision(
    database,
    input,
    "super_administrator",
    explicitPermissions,
    true,
  );
}

export function provisionLocalUser(
  database: DatabaseClient,
  input: ProvisionOptions,
) {
  const environment =
    process.env.APP_ENV ??
    (process.env.NODE_ENV === "test" ? "test" : undefined);
  if (
    (environment !== "local" && environment !== "test") ||
    !input.email.trim().toLowerCase().endsWith(".test")
  ) {
    throw new Error(
      "Fixture identities require a local or test environment and a .test email address.",
    );
  }
  const role = input.role ?? "user";
  const grants = input.grants ?? [];
  if (
    !isRole(role) ||
    role === ("super_administrator" as Role) ||
    (grants.length > 0 && role !== "administrator") ||
    grants.some((grant) => !explicitPermissions.includes(grant))
  ) {
    throw new Error("Unsupported fixture identity role or permission.");
  }
  return provision(database, input, role, grants, false);
}

export async function acceptLocalOperatorInvitation(
  database: DatabaseClient,
  input: { tokenDigest: string; password: string },
) {
  const environment =
    process.env.APP_ENV ??
    (process.env.NODE_ENV === "test" ? "test" : undefined);
  if (environment !== "local" && environment !== "test") return false;
  const candidate = await database.operatorInvitation.findUnique({
    where: { tokenDigest: input.tokenDigest },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      issuedBy: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
    },
  });
  if (
    !candidate ||
    candidate.acceptedAt ||
    candidate.revokedAt ||
    candidate.expiresAt <= new Date() ||
    !candidate.email.endsWith(".test") ||
    (candidate.role !== "moderator" && candidate.role !== "administrator")
  )
    return false;

  const role = candidate.role;
  const credentials = validatedCredentials({
    email: candidate.email,
    name: candidate.name,
    password: input.password,
  });
  const password = await hashPassword(input.password);
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${writeLock}::bigint)`;
    const issuer = await tx.user.findFirst({
      where: {
        id: candidate.issuedBy,
        emailVerified: true,
        disabledAt: null,
        roles: { some: { role: "super_administrator" } },
      },
      select: { id: true },
    });
    if (
      !issuer ||
      (await tx.user.findUnique({
        where: { email: credentials.email },
        select: { id: true },
      }))
    )
      return false;
    const now = new Date();
    const { count } = await tx.operatorInvitation.updateMany({
      where: {
        id: candidate.id,
        expiresAt: { gt: now },
        acceptedAt: null,
        revokedAt: null,
      },
      data: { acceptedAt: now },
    });
    if (count !== 1) return false;
    const user = await createCredentialUser(
      tx,
      { ...credentials, emailVerified: true },
      password,
      role,
      [],
    );
    await tx.adminAuditEvent.create({
      data: {
        actorId: user.id,
        action: "identity.invitation_accepted",
        entityType: "operator_invitation",
        entityId: candidate.id,
        details: { role },
      },
    });
    return true;
  });
}
