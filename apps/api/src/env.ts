import process from "node:process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;

export function readIdentityEnvironment(env: Environment) {
  const setting =
    env.APP_ENV ?? (env.NODE_ENV === "production" ? "production" : "local");
  if (!["local", "test", "staging", "production"].includes(setting))
    throw new Error("Invalid application environment");
  const secure = setting === "staging" || setting === "production";
  const raw = env.AUTH_PUBLIC_ORIGIN || (secure ? "" : "http://127.0.0.1:3000");
  let origin: URL;
  try {
    origin = new URL(raw);
  } catch {
    throw new Error("AUTH_PUBLIC_ORIGIN must be an exact origin");
  }
  if (
    origin.origin !== raw ||
    (secure ? origin.protocol !== "https:" : origin.protocol !== "http:")
  )
    throw new Error(
      "AUTH_PUBLIC_ORIGIN must be an exact origin with the required transport",
    );
  if (
    origin.protocol === "http:" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
  )
    throw new Error("Local HTTP auth must use loopback");
  const configuredSecret = env.BETTER_AUTH_SECRET;
  if (
    !configuredSecret ||
    configuredSecret.length < 32 ||
    /^(.{1,8})\1{3,}$/.test(configuredSecret)
  )
    throw new Error(
      "BETTER_AUTH_SECRET must contain at least 32 characters from a secure generator",
    );
  const fixtures = env.ENDERCHARTS_FIXTURES === "1";
  if (secure && fixtures)
    throw new Error("Fixture mode is restricted to local or test environments");
  if (!secure && env.AUTH_STAFF_MFA === "1" && !fixtures)
    throw new Error("Local staff MFA requires a disposable fixture database");
  const mailDirectory = env.AUTH_FIXTURE_MAIL_DIRECTORY;
  if (secure && mailDirectory)
    throw new Error(
      "Dev mail fixtures are restricted to local or test environments",
    );
  return {
    origin: origin.origin,
    secret: configuredSecret,
    secure,
    fixtures,
    staffMfa: secure || env.AUTH_STAFF_MFA === "1",
    mailDirectory,
  } as const;
}

export async function localMail(
  directory: string | undefined,
  mail: { type: string; email: string; url: string },
): Promise<void> {
  if (directory === undefined || !mail.email.endsWith(".test")) return;
  await writeFile(
    resolve(directory, `${randomUUID()}.json`),
    JSON.stringify(mail),
    { flag: "wx", mode: 0o600 },
  );
}

export function currentIdentityEnvironment() {
  return readIdentityEnvironment(process.env);
}
