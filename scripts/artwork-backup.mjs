import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import process from "node:process";

const compose = ["compose", "--profile", "app"];
const mediaPath = "/var/lib/endercharts/media";
const archiveParts = ["postgres.dump", "artwork.tar"];
const assetId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const variants = [320, 640, 1280].flatMap((width) =>
  ["webp", "avif"].map((format) => `${width}.${format}`),
);
const dumpRole = "endercharts_bootstrap";
const psql = [
  "exec",
  "-T",
  "postgres",
  "psql",
  "-XAt",
  "-v",
  "ON_ERROR_STOP=1",
];
const deploymentDb = "endercharts";
const activeAssetsSql =
  "SELECT id FROM public.artwork_assets WHERE status IN ('active','staged') ORDER BY id";

function docker(args, { input, capture = false } = {}) {
  const result = spawnSync("docker", [...compose, ...args], {
    input,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: [
      input === undefined ? "inherit" : "pipe",
      capture ? "pipe" : "inherit",
      "inherit",
    ],
  });
  if (result.status !== 0)
    throw new Error(`Compose command failed (${args[0]})`);
  return capture ? result.stdout.trim() : undefined;
}

async function transfer(args, { output, input, content }) {
  const child = spawn("docker", [...compose, ...args], {
    stdio: [
      input || content !== undefined ? "pipe" : "ignore",
      output ? "pipe" : "inherit",
      "inherit",
    ],
  });
  const completion = new Promise((accept, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) accept();
      else reject(new Error(`Compose transfer failed (${args[0]})`));
    });
  });
  if (content !== undefined) {
    child.stdin.on("error", () => undefined);
    child.stdin.end(content);
  }
  try {
    await Promise.all([
      completion,
      ...(output
        ? [
            pipeline(
              child.stdout,
              createWriteStream(output, { flags: "wx", mode: 0o600 }),
            ),
          ]
        : []),
      ...(input ? [pipeline(createReadStream(input), child.stdin)] : []),
    ]);
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function sha256(filename) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex");
}

function listActiveAssets() {
  const rows = docker(
    [...psql, "-U", dumpRole, "-d", deploymentDb, "-c", activeAssetsSql],
    { capture: true },
  );
  const ids = rows ? rows.split("\n") : [];
  if (ids.some((id) => !assetId.test(id)))
    throw new Error("Unexpected artwork ID in PostgreSQL");
  return ids;
}

const expectedVariants = (ids) =>
  ids.flatMap((id) => variants.map((name) => `variants/${id}/${name}`));

function verifyTar(archive, ids) {
  const result = spawnSync("tar", ["-tvf", archive], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error("Cannot read artwork archive inventory");
  const expected = new Set(expectedVariants(ids));
  for (const entry of result.stdout.trim().split("\n").filter(Boolean)) {
    const parts = entry.trim().split(/\s+/);
    if (!entry.startsWith("-") || !expected.delete(parts.at(-1)))
      throw new Error("Unexpected, duplicate, or unsafe artwork archive entry");
  }
  if (expected.size)
    throw new Error("Artwork archive is missing approved or staged variants");
}

async function verify(folder) {
  const manifest = JSON.parse(
    await readFile(join(folder, "manifest.json"), "utf8"),
  );
  if (
    manifest.version !== 1 ||
    !Array.isArray(manifest.assetIds) ||
    manifest.assetIds.some(
      (id) => typeof id !== "string" || !assetId.test(id),
    ) ||
    new Set(manifest.assetIds).size !== manifest.assetIds.length
  )
    throw new Error("Invalid backup manifest");
  for (const part of archiveParts) {
    if ((await sha256(join(folder, part))) !== manifest.sha256?.[part])
      throw new Error(`Backup checksum failed for ${part}`);
  }
  verifyTar(join(folder, "artwork.tar"), manifest.assetIds);
  return manifest;
}

async function backup(folder) {
  const running = docker(["ps", "--status", "running", "--services"], {
    capture: true,
  }).split("\n");
  if (!running.includes("postgres"))
    throw new Error("Start the Compose PostgreSQL service before backing up");
  const writers = ["api", "worker"].filter((service) =>
    running.includes(service),
  );
  await mkdir(dirname(folder), { recursive: true, mode: 0o700 });
  const exists = await stat(folder).then(
    () => true,
    (error) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
  if (exists) throw new Error("Choose a new backup directory");
  const partial = await mkdtemp(
    join(dirname(folder), `.${basename(folder)}.partial-`),
  );
  try {
    if (writers.length) docker(["stop", ...writers]);
    const assetIds = listActiveAssets();
    await transfer(
      [
        "exec",
        "-T",
        "postgres",
        "pg_dump",
        "-Fc",
        "-U",
        dumpRole,
        "-d",
        deploymentDb,
      ],
      { output: join(partial, "postgres.dump") },
    );
    await transfer(
      [
        "run",
        "-T",
        "--rm",
        "--no-deps",
        "--entrypoint",
        "tar",
        "api",
        "-C",
        mediaPath,
        "-cf",
        "-",
        "--verbatim-files-from",
        "-T",
        "-",
      ],
      {
        output: join(partial, "artwork.tar"),
        content: expectedVariants(assetIds)
          .map((file) => `${file}\n`)
          .join(""),
      },
    );
    const sha = Object.fromEntries(
      await Promise.all(
        archiveParts.map(async (part) => [
          part,
          await sha256(join(partial, part)),
        ]),
      ),
    );
    await writeFile(
      join(partial, "manifest.json"),
      JSON.stringify(
        {
          version: 1,
          createdAt: new Date().toISOString(),
          assetIds,
          sha256: sha,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
    await verify(partial);
    await rename(partial, folder);
    console.log(`Verified backup with ${assetIds.length} artwork assets.`);
  } finally {
    await rm(partial, { recursive: true, force: true });
    if (writers.length) docker(["start", ...writers]);
  }
}

async function restore(folder) {
  const project = process.env.COMPOSE_PROJECT_NAME ?? "";
  if (!/^endercharts-restore-[a-z0-9-]+$/.test(project))
    throw new Error(
      "Use a separate COMPOSE_PROJECT_NAME beginning with endercharts-restore-",
    );
  const manifest = await verify(folder);
  const running = docker(["ps", "--status", "running", "--services"], {
    capture: true,
  }).split("\n");
  if (
    !running.includes("postgres") ||
    running.some((service) => service === "api" || service === "worker")
  )
    throw new Error(
      "Start only the isolated Postgres and Redis services before restoration",
    );
  const empty = docker(
    [
      ...psql,
      "-U",
      dumpRole,
      "-d",
      deploymentDb,
      "-c",
      "SELECT NOT EXISTS (SELECT FROM pg_tables WHERE schemaname='public')",
    ],
    { capture: true },
  );
  if (empty !== "t") throw new Error("The target database is not empty");
  await transfer(
    [
      "run",
      "-T",
      "--rm",
      "--no-deps",
      "--entrypoint",
      "sh",
      "api",
      "-ec",
      'cd /var/lib/endercharts/media; test -z "$(ls -A)"; exec tar --no-same-owner --no-same-permissions --keep-old-files -xf -',
    ],
    { input: join(folder, "artwork.tar") },
  );
  await transfer(
    [
      "exec",
      "-T",
      "postgres",
      "pg_restore",
      "-U",
      dumpRole,
      "--exit-on-error",
      "--single-transaction",
      "-d",
      deploymentDb,
    ],
    { input: join(folder, "postgres.dump") },
  );
  if (JSON.stringify(manifest.assetIds) !== JSON.stringify(listActiveAssets()))
    throw new Error("Restored artwork database does not match the manifest");
  console.log(
    `Restored ${manifest.assetIds.length} artwork assets into the isolated Compose project.`,
  );
}

const [command, location, ...extra] = process.argv.slice(2);
try {
  if (
    !location ||
    extra.length ||
    !["backup", "verify", "restore"].includes(command)
  )
    throw new Error(
      "Usage pnpm artwork:backup <backup|verify|restore> <directory>",
    );
  const folder = resolve(location);
  if (command === "backup") await backup(folder);
  if (command === "restore") await restore(folder);
  if (command === "verify") {
    const { assetIds } = await verify(folder);
    console.log(
      `Verified backup checksums and ${assetIds.length * variants.length} artwork files.`,
    );
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
