import { isIP } from "node:net";
import { createTransport } from "nodemailer";
import type { IdentityMail } from "@endercharts/auth";
import { localMail } from "./env.js";

export type AccountMail =
  IdentityMail | { type: "operator-invitation"; email: string; url: string };
type Environment = Readonly<Record<string, string | undefined>>;
type MailTransport = (mail: AccountMail) => Promise<void>;
const subject = {
  "reset-password": "Reset your EnderCharts password",
  "verify-email": "Verify your EnderCharts email",
  "operator-invitation": "Your EnderCharts operator invitation",
} as const;
const mailbox = /^[^\s<>@,;]+@[a-z0-9.-]+\.[a-z0-9-]+$/i;

export function readSmtpConfiguration(env: Environment) {
  const host = env.AUTH_SMTP_HOST;
  const from = env.AUTH_SMTP_FROM;
  const user = env.AUTH_SMTP_USER;
  const pass = env.AUTH_SMTP_PASSWORD;
  const security = env.AUTH_SMTP_SECURITY || "implicit";
  const port = Number(
    env.AUTH_SMTP_PORT || (security === "implicit" ? "465" : "587"),
  );
  if (
    !host &&
    !from &&
    !user &&
    !pass &&
    !env.AUTH_SMTP_PORT &&
    !env.AUTH_SMTP_SECURITY
  )
    return;
  if (
    !host ||
    !from ||
    from.length > 254 ||
    !mailbox.test(from) ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host) ||
    isIP(host) ||
    !["implicit", "starttls"].includes(security) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    Boolean(user) !== Boolean(pass)
  )
    throw new Error("Invalid identity mail relay configuration");
  return {
    host,
    from,
    port,
    secure: security === "implicit",
    ...(user && pass ? { auth: { user, pass } } : {}),
  };
}

export function createIdentityMail(
  env: Environment,
  config: {
    fixtures: boolean;
    mailDirectory?: string | undefined;
    origin: string;
  },
): MailTransport | undefined {
  const smtp = readSmtpConfiguration(env);
  if (smtp && config.mailDirectory)
    throw new Error("Select one identity mail transport");
  if (config.mailDirectory)
    return (mail) => localMail(config.mailDirectory, mail);
  if (!smtp) return;
  const transport = createTransport({
    ...smtp,
    requireTLS: !smtp.secure,
    tls: {
      servername: smtp.host,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
  });
  let active = 0;
  return async (mail) => {
    const link = new URL(mail.url);
    if (
      link.origin !== config.origin ||
      !mailbox.test(mail.email) ||
      mail.email.length > 254 ||
      (config.fixtures && !mail.email.endsWith(".test"))
    )
      throw new Error("Invalid identity message");
    if (active >= 8) throw new Error("Identity mail relay busy");
    active++;
    try {
      const result = await transport.sendMail({
        from: { address: smtp.from, name: "EnderCharts" },
        to: { address: mail.email, name: "" },
        subject: subject[mail.type],
        text: `${subject[mail.type]}\n\n${link.href}\n\nIf you did not expect this email, you can ignore it.\n`,
        signal: AbortSignal.timeout(15_000),
      });
      if (result.accepted.length !== 1)
        throw new Error("Identity mail not accepted");
    } finally {
      active--;
    }
  };
}
