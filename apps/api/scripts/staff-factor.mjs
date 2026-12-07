import { open, unlink } from "node:fs/promises";
import { isAbsolute } from "node:path";
import process from "node:process";
import { provisionStaffFactor } from "@endercharts/auth";
import { readApiConfig } from "@endercharts/config";
import { createDatabase } from "@endercharts/database";

async function main() {
  const {
    AUTH_STAFF_FACTOR_EMAIL: email,
    AUTH_STAFF_FACTOR_OUTPUT: output,
    BETTER_AUTH_SECRET: secret,
    DIRECT_DATABASE_URL: migrationUrl,
  } = process.env;
  if (!email || !output || !isAbsolute(output) || !secret || !migrationUrl)
    throw new Error("Missing factor provisioning inputs");
  const database = createDatabase(
    readApiConfig({ ...process.env, DATABASE_URL: migrationUrl }).database,
  );
  let created = false;
  try {
    await provisionStaffFactor(database, {
      email,
      secret,
      deliver: async (bundle) => {
        const privateFile = await open(output, "wx", 0o600);
        created = true;
        try {
          await privateFile.writeFile(`${JSON.stringify(bundle, null, 2)}\n`);
          await privateFile.sync();
        } finally {
          await privateFile.close();
        }
      },
    });
    console.log(
      "Staff factor provisioned. Transfer the private setup file through the approved channel.",
    );
  } catch (error) {
    if (created) await unlink(output);
    throw error;
  } finally {
    await database.$disconnect();
  }
}

void main().catch(() => {
  console.error(
    "Staff factor provisioning failed. Check the inputs, database permissions and output location.",
  );
  process.exitCode = 1;
});
