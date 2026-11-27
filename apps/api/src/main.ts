import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createIdentity } from "@endercharts/auth";
import { readApiConfig } from "@endercharts/config";
import { checkDatabase, createDatabase } from "@endercharts/database";

import { createApi } from "./api.js";
import { createApiContext } from "./context.js";
import { currentIdentityEnvironment, localMail } from "./env.js";

async function bootstrap() {
  const config = readApiConfig(process.env);
  const auth = currentIdentityEnvironment();
  const database = createDatabase(config.database);
  let app: NestFastifyApplication | undefined;

  try {
    if (auth.fixtures) {
      const [row] = await database.$queryRaw<
        { name: string }[]
      >`SELECT current_database() AS name`;
      if (!row?.name.startsWith("endercharts_fixture_"))
        throw new Error("Fixture mode requires a disposable fixture database");
    }
    const identity = createIdentity({
      database,
      origin: auth.origin,
      secret: auth.secret,
      secure: auth.secure,
      clientIpHeader: "x-endercharts-client-ip",
      sendMail: (mail) => localMail(auth.mailDirectory, mail),
    });
    const context = createApiContext({
      database,
      identity,
      dataset: auth.fixtures ? "fixture" : "authorized",
      origin: auth.origin,
      secure: auth.secure,
      ...(auth.mailDirectory
        ? { operatorMail: (mail) => localMail(auth.mailDirectory, mail) }
        : {}),
    });
    app = await createApi({
      context,
      checkDatabase: async () => {
        if (!(await checkDatabase(database))) return false;
        await database.user.findFirst({ select: { id: true } });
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
