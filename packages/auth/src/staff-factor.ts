import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { DatabaseClient } from "@endercharts/database";

type Transaction = Parameters<Parameters<DatabaseClient["$transaction"]>[0]>[0];
export const staffRoles = ["moderator", "administrator", "super_administrator"];
const period = 30;
export const staffChallengeMs = 5 * 60_000;

function keyedDigest(secret: string, purpose: string, value: string): string {
  return createHmac("sha256", secret)
    .update(`${purpose}\0${value}`)
    .digest("hex");
}

function fieldKey(secret: string, userId: string): string {
  return keyedDigest(secret, "endercharts/staff-factor-encryption/v1", userId);
}

function recoveryDigest(secret: string, userId: string, code: string): string {
  return keyedDigest(
    secret,
    "endercharts/staff-recovery/v1",
    `${userId}\0${code}`,
  );
}

export function proofDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function proofMatches(
  candidate: string | undefined,
  stored: string | null,
): boolean {
  if (!candidate || !stored) return false;
  const left = Buffer.from(candidate);
  const right = Buffer.from(stored);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function readStaffProof(headers: Headers, secure: boolean) {
  const cookieName = secure
    ? "__Host-endercharts.staff_proof"
    : "endercharts.staff_proof";
  const values = (headers.get("cookie") ?? "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${cookieName}=`));
  const candidate =
    values.length === 1 ? values[0]?.slice(cookieName.length + 1) : undefined;
  return candidate && /^[A-Za-z0-9_-]{43}$/.test(candidate)
    ? proofDigest(candidate)
    : undefined;
}

export function staffProofCookie(
  secure: boolean,
  value: string,
  maxAge = 86400,
) {
  const cookieName = secure
    ? "__Host-endercharts.staff_proof"
    : "endercharts.staff_proof";
  return `${cookieName}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

type StaffSession = {
  id: string;
  userId: string;
  createdAt: Date;
  staffVerifiedAt: Date | null;
  staffProofDigest: string | null;
};

export async function staffSession(
  database: Pick<DatabaseClient, "session">,
  id: string,
  userId: string,
): Promise<StaffSession | null> {
  return database.session.findFirst({
    where: {
      id,
      userId,
      expiresAt: { gt: new Date() },
      user: {
        emailVerified: true,
        disabledAt: null,
        roles: { some: { role: { in: staffRoles } } },
      },
    },
    select: {
      id: true,
      userId: true,
      createdAt: true,
      staffVerifiedAt: true,
      staffProofDigest: true,
    },
  });
}

export async function consumeStaffFactor(
  tx: Transaction,
  input: {
    secret: string;
    userId: string;
    code: string;
    now: Date;
  },
): Promise<"totp" | "recovery" | null> {
  const { secret, userId, code, now } = input;
  const factor = await tx.staffFactor.findUnique({
    where: { userId },
    select: { encryptedSecret: true, recoveryDigests: true, lastCounter: true },
  });
  if (!factor) return null;
  if (/^[A-Za-z0-9_-]{24}$/.test(code)) {
    const digest = recoveryDigest(secret, userId, code);
    const index = factor.recoveryDigests.findIndex((stored) =>
      proofMatches(digest, stored),
    );
    if (index < 0) return null;
    await tx.staffFactor.update({
      where: { userId },
      data: {
        recoveryDigests: factor.recoveryDigests.filter(
          (_, position) => position !== index,
        ),
      },
    });
    return "recovery";
  }
  if (!/^\d{6}$/.test(code)) return null;
  const value = await symmetricDecrypt({
    key: fieldKey(secret, userId),
    data: factor.encryptedSecret,
  });
  const otp = createOTP(Buffer.from(value, "base64url"), { digits: 6, period });
  const current = Math.floor(now.getTime() / (period * 1000));
  const candidates = [current, current - 1, current + 1];
  for (const counter of candidates) {
    if (BigInt(counter) <= factor.lastCounter) continue;
    if (
      !timingSafeEqual(Buffer.from(await otp.hotp(counter)), Buffer.from(code))
    )
      continue;
    await tx.staffFactor.update({
      where: { userId },
      data: { lastCounter: BigInt(counter) },
    });
    return "totp";
  }
  return null;
}

export function createAuthThrottle(
  database: Pick<DatabaseClient, "$queryRaw" | "$executeRaw">,
  secret: string,
) {
  let nextSweep = 0;
  let requestsSinceSweep = 0;
  return async (
    scope: string,
    identity: string,
    max: number,
    windowMs: number,
  ) => {
    const key = keyedDigest(
      secret,
      `endercharts/throttle/v1:${scope}`,
      identity,
    );
    const now = new Date();
    const expiresAt = new Date(now.valueOf() + windowMs);
    if (++requestsSinceSweep >= 128 || now.valueOf() >= nextSweep) {
      nextSweep = now.valueOf() + 60_000;
      requestsSinceSweep = 0;
      await database.$executeRaw`
        DELETE FROM public.auth_attempt_buckets WHERE key IN (
          SELECT key FROM public.auth_attempt_buckets WHERE expires_at <= ${now}
          ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
        ) AND expires_at <= ${now}
      `;
    }
    // Conditional upsert does not extend an active bucket or increment a denied attempt.
    const accepted = await database.$queryRaw<{ attempts: number }[]>`
      INSERT INTO public.auth_attempt_buckets (key, attempts, expires_at)
        VALUES (${key}, 1, ${expiresAt})
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN auth_attempt_buckets.expires_at <= ${now}
          THEN 1 ELSE auth_attempt_buckets.attempts + 1 END,
        expires_at = CASE WHEN auth_attempt_buckets.expires_at <= ${now}
          THEN excluded.expires_at ELSE auth_attempt_buckets.expires_at END
      WHERE auth_attempt_buckets.expires_at <= ${now} OR auth_attempt_buckets.attempts < ${max}
      RETURNING attempts
    `;
    return accepted.length ? 0 : Math.ceil(windowMs / 1000);
  };
}

export async function provisionStaffFactor(
  database: DatabaseClient,
  input: {
    email: string;
    secret: string;
    deliver: (bundle: {
      uri: string;
      recoveryCodes: string[];
    }) => Promise<void>;
  },
) {
  const { secret } = input;
  if (secret.length < 32)
    throw new Error("A strong authentication secret is required.");
  const material = randomBytes(20);
  const recoveryCodes = Array.from({ length: 8 }, () =>
    randomBytes(18).toString("base64url"),
  );
  await database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
    const user = await tx.user.findFirst({
      where: {
        email: input.email.trim().toLowerCase(),
        disabledAt: null,
        roles: { some: { role: { in: staffRoles } } },
      },
      select: { id: true, email: true },
    });
    if (!user) throw new Error("An enabled staff account is required.");
    const data = {
      encryptedSecret: await symmetricEncrypt({
        key: fieldKey(secret, user.id),
        data: material.toString("base64url"),
      }),
      recoveryDigests: recoveryCodes.map((code) =>
        recoveryDigest(secret, user.id, code),
      ),
      lastCounter: -1n,
      provisionedAt: new Date(),
    };
    await tx.staffFactor.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.operatorInvitation.updateMany({
      where: {
        issuedBy: user.id,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });
    await tx.adminAuditEvent.create({
      data: {
        actorId: "staff-factor-console",
        action: "identity.staff_factor_provisioned",
        entityType: "user",
        entityId: user.id,
      },
    });
    await input.deliver({
      uri: createOTP(material, { digits: 6, period }).url(
        "EnderCharts",
        user.email,
      ),
      recoveryCodes,
    });
  });
}
