import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const example = new URL("../.env.example", import.meta.url);
const destination = new URL("../.env", import.meta.url);
const secret = () => randomBytes(24).toString("hex");

const admin = secret();
const migrator = secret();
const app = secret();
const redis = secret();
const values = {
  POSTGRES_ADMIN_PASSWORD: admin,
  POSTGRES_MIGRATOR_PASSWORD: migrator,
  POSTGRES_APP_PASSWORD: app,
  REDIS_PASSWORD: redis,
  DATABASE_URL: `postgresql://endercharts_app:${app}@127.0.0.1:5432/endercharts`,
  DIRECT_DATABASE_URL: `postgresql://endercharts_migrator:${migrator}@127.0.0.1:5432/endercharts`,
  QUEUE_REDIS_URL: `redis://:${redis}@127.0.0.1:6379`,
};
const template = await readFile(example, "utf8");
const env = template.replace(/^([A-Z_]+)=$/gm, (line, key) =>
  Object.hasOwn(values, key) ? `${key}=${values[key]}` : line,
);
try {
  await writeFile(destination, env, { flag: "wx", mode: 0o600 });
  console.log("Created .env with local-only credentials.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log(".env already exists. Its existing values were preserved.");
}
