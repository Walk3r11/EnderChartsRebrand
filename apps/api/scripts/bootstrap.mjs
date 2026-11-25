import process from "node:process";
import { text } from "node:stream/consumers";
import { bootstrapSuperAdministrator } from "@endercharts/auth";
import { readApiConfig } from "@endercharts/config";
import { createDatabase } from "@endercharts/database";

async function main() {
  const { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_NAME: name } =
    process.env;
  const localVerified = process.env.BOOTSTRAP_LOCAL_VERIFIED === "1";
  if (
    !email ||
    !name ||
    process.stdin.isTTY ||
    (localVerified &&
      (!email.toLowerCase().endsWith(".test") ||
        process.env.APP_ENV !== "local"))
  ) {
    throw new Error("Invalid bootstrap environment");
  }
  const password = (await text(process.stdin)).replace(/\r?\n$/, "");
  const database = createDatabase(readApiConfig(process.env).database);
  try {
    await bootstrapSuperAdministrator(database, {
      email,
      name,
      password,
      verifiedEmail: localVerified,
    });
    console.log(
      localVerified
        ? "Created the local fixture super administrator."
        : "Created the super administrator. Email verification is pending.",
    );
  } finally {
    await database.$disconnect();
  }
}

void main().catch(() => {
  console.error(
    "Bootstrap failed. Check the inputs, database grants and whether initial provisioning is already complete.",
  );
  process.exitCode = 1;
});
