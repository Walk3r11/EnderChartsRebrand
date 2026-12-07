import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createIdentity } from "@endercharts/auth";
import { readApiConfig } from "@endercharts/config";
import { checkDatabase, createDatabase } from "@endercharts/database";

import { createApi } from "./api.js";
import { createApiContext } from "./context.js";
import { currentIdentityEnvironment } from "./env.js";
import { createIdentityMail, type AccountMail } from "./identity-mail.js";

async function bootstrap() {
  const config = readApiConfig(process.env);
  const auth = currentIdentityEnvironment();
  const database = createDatabase(config.database);
  let app: NestFastifyApplication | undefined;

  try {
    async function restoreReconciled() {
      const [restore] = await database.$queryRaw<{ ready: boolean }[]>`
        SELECT to_regclass('endercharts_restore_hold.pending') IS NULL AS ready
      `;
      return restore?.ready === true;
    }
    if (!(await restoreReconciled()))
      throw new Error("Restore reconciliation is pending");
    if (auth.fixtures) {
      const [row] = await database.$queryRaw<
        { name: string }[]
      >`SELECT current_database() AS name`;
      if (!row?.name.startsWith("endercharts_fixture_"))
        throw new Error("Fixture mode requires a disposable fixture database");
    }
    const mail = createIdentityMail(process.env, auth);
    async function sendMail(message: AccountMail) {
      try {
        if (!mail) throw new Error("Identity mail not configured");
        await mail(message);
      } catch {
        console.error(
          JSON.stringify({
            service: "endercharts-api",
            level: "error",
            event: "identity_mail_unavailable",
            type: message.type,
          }),
        );
        throw new Error("Identity mail unavailable");
      }
    }
    const identity = createIdentity({
      database,
      origin: auth.origin,
      secret: auth.secret,
      secure: auth.secure,
      staffMfa: auth.staffMfa,
      clientIpHeader: "x-endercharts-client-ip",
      sendMail,
    });
    const context = createApiContext({
      database,
      identity,
      dataset: auth.fixtures ? "fixture" : "authorized",
      origin: auth.origin,
      secure: auth.secure,
      ...(mail ? { operatorMail: sendMail } : {}),
    });
    app = await createApi({
      context,
      checkDatabase: async () => {
        if (!(await checkDatabase(database))) return false;
        if (!(await restoreReconciled())) return false;
        await database.user.findFirst({ select: { id: true } });
        await database.staffFactor.findFirst({ select: { userId: true } });
        return true;
      },
      closeDatabase: () => database.$disconnect(),
    });
    app.enableShutdownHooks(["SIGINT", "SIGTERM"]);
    await app.listen(config.port, config.host);
  } catch (error) {
    if (app) {
      await app.close();
    } else {
      await database.$disconnect();
    }
    throw error;
  }
}

void bootstrap().catch(() => {
  console.error(
    JSON.stringify({
      service: "endercharts-api",
      level: "error",
      event: "startup_failed",
    }),
  );
  process.exitCode = 1;
});
