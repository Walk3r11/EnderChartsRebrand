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
import {
  exportQuery,
  readLedger,
  reconcileQuery,
  validSnapshot,
  writeLedger,
} from "./recovery-ledger.mjs";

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
const runtimeRoles = "'endercharts_app', 'endercharts_worker'";
const holdTable = "endercharts_restore_hold.pending";

function postgres(query) {
  return docker(
    [...psql, "-q", "-U", dumpRole, "-d", deploymentDb, "-f", "-"],
    { input: query, capture: true },
  );
}

function servicesRunning() {
  return docker(["ps", "--status", "running", "--services"], {
    capture: true,
  })
    .split("\n")
    .filter(Boolean);
}

function assertDataServicesOnly() {
  const running = servicesRunning();
  if (
    !running.includes("postgres") ||
    running.some((service) => !["postgres", "redis"].includes(service))
  )
    throw new Error(
      "Stop the application services and leave only the isolated data services running",
    );
}

function assertRestoreIsolation() {
  const project = process.env.COMPOSE_PROJECT_NAME ?? "";
  if (!/^endercharts-restore-[a-z0-9-]+$/.test(project))
    throw new Error(
      "Use a fresh COMPOSE_PROJECT_NAME beginning with endercharts-restore-",
    );
  const config = JSON.parse(
    docker(["config", "--format", "json"], { capture: true }),
  );
  const services = ["postgres", "redis", "migrate", "api", "worker", "web"];
  if (
    config.name !== project ||
    config.networks?.recovery?.internal !== true ||
    config.networks.recovery.external ||
    services.some((name) => {
      const service = config.services?.[name];
      return (
        !service ||
        service.ports?.length ||
        service.network_mode ||
        service.privileged ||
        Object.keys(service.networks ?? {}).join() !== "recovery"
      );
    }) ||
    ["postgres-data", "redis-data", "artwork-data"].some(
      (name) =>
        config.volumes?.[name]?.external ||
        config.volumes?.[name]?.name !== `${project}_${name}`,
    )
  )
    throw new Error(
      "Use compose.restore.yaml with internal networking, no bindings and independent volumes",
    );
  assertDataServicesOnly();
}

function beginRestore(manifest, digest) {
  postgres(`
    BEGIN;
    SET LOCAL search_path = pg_catalog, public;
    DO $$
    BEGIN
      IF EXISTS (
        SELECT FROM pg_stat_activity WHERE datname = current_database()
          AND backend_type = 'client backend' AND pid <> pg_backend_pid()
      ) THEN
        RAISE EXCEPTION 'Restore target database has another client connection';
      END IF;
    END
    $$;
    CREATE SCHEMA endercharts_restore_hold;
    REVOKE ALL ON SCHEMA endercharts_restore_hold FROM PUBLIC;
    CREATE TABLE ${holdTable} (
      manifest_digest text PRIMARY KEY,
      source_system_id text,
      allowed_logins name[] NOT NULL,
      verified_at timestamptz,
      ledger_mac text,
      ledger_captured_at timestamptz,
      retired_bytes_removed boolean NOT NULL DEFAULT false,
      rights_review_required boolean NOT NULL DEFAULT true
    );
    INSERT INTO ${holdTable} (manifest_digest, source_system_id, allowed_logins)
    SELECT '${digest}', ${manifest.version === 2 ? `'${manifest.snapshot.systemId}'` : "NULL"},
      ARRAY(SELECT rolname FROM pg_roles WHERE rolname IN (${runtimeRoles}) AND rolcanlogin);
    DO $$
    DECLARE role_name name;
    BEGIN
      FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN (${runtimeRoles})
      LOOP
        EXECUTE format('ALTER ROLE %I NOLOGIN', role_name);
      END LOOP;
    END
    $$;
    COMMIT;
  `);
}

function holdStatus() {
  return postgres(`
    SELECT jsonb_build_object(
      'verified', verified_at IS NOT NULL,
      'reconciled', ledger_mac IS NOT NULL AND retired_bytes_removed,
      'rightsReviewRequired', rights_review_required
    )::text FROM ${holdTable};
  `);
}

const activeAssetsSql =
  "SELECT id FROM public.artwork_assets WHERE status IN ('active','staged') ORDER BY id";

function docker(args, { input, capture = false } = {}) {
  const result = spawnSync("docker", [...compose, ...args], {
    input,
    encoding: "utf8",
    maxBuffer: 40 * 1024 * 1024,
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
    ![1, 2].includes(manifest.version) ||
    (manifest.version === 2 && !validSnapshot(manifest.snapshot)) ||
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
  const running = servicesRunning();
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

    if (
      postgres(
        "SELECT to_regclass('endercharts_restore_hold.pending') IS NULL;",
      ) !== "t"
    )
      throw new Error(
        "An unreconciled restore cannot be backed up as canonical",
      );
    const snapshot = JSON.parse(
      postgres(`
      SELECT jsonb_build_object('systemId', (SELECT system_identifier::text FROM pg_control_system()),
        'takenAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )::text;
    `),
    );
    if (!validSnapshot(snapshot))
      throw new Error("Could not identify the source snapshot");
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
          version: 2,
          snapshot,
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
  assertRestoreIsolation();
  const manifest = await verify(folder);
  const manifestDigest = await sha256(join(folder, "manifest.json"));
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
  beginRestore(manifest, manifestDigest);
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

  postgres(`UPDATE ${holdTable} SET verified_at = clock_timestamp();`);
  console.log(
    `Restored ${manifest.assetIds.length} artwork assets. The target remains on recovery hold.`,
  );
}

async function exportLedger(folder, output) {
  if (
    !process.env.COMPOSE_PROJECT_NAME ||
    process.env.COMPOSE_PROJECT_NAME.startsWith("endercharts-restore-")
  )
    throw new Error(
      "Select the explicitly fenced canonical source Compose project",
    );
  assertDataServicesOnly();
  const manifest = await verify(folder);
  if (manifest.version !== 2)
    throw new Error("A legacy backup lacks an authenticated ledger boundary");
  const manifestDigest = await sha256(join(folder, "manifest.json"));
  const canonical = JSON.parse(postgres(await exportQuery(manifest.snapshot)));
  if (
    canonical.systemId !== manifest.snapshot.systemId ||
    canonical.capturedAt < manifest.snapshot.takenAt
  )
    throw new Error(
      "Ledger source identity does not match the selected backup",
    );
  await writeLedger(output, { version: 1, manifestDigest, ...canonical });
  console.log("Signed a restore ledger from the fenced source.");
}

async function applyLedger(folder, ledgerPath) {
  assertRestoreIsolation();
  const manifest = await verify(folder);
  const digest = await sha256(join(folder, "manifest.json"));
  const { ledger, mac } = await readLedger(ledgerPath, manifest, digest);
  postgres(await reconcileQuery(ledger, mac));
  const retired = postgres(
    "SELECT id FROM public.artwork_assets WHERE status = 'retired' ORDER BY id;",
  );
  const ids = retired ? retired.split("\n") : [];
  if (ids.some((id) => !assetId.test(id)))
    throw new Error("Unexpected retired artwork ID");
  if (ids.length) {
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
        'cd /var/lib/endercharts/media; while IFS= read -r id; do rm -rf -- "variants/$id"; test ! -e "variants/$id"; done',
      ],
      { content: ids.join("\n") + "\n" },
    );
  }
  postgres(`UPDATE ${holdTable} SET retired_bytes_removed = true;`);
  console.log(
    "Reapplied restrictive source records. Inspect recovery status before releasing.",
  );
}

async function release(folder, ledgerPath) {
  assertRestoreIsolation();
  const manifest = await verify(folder);
  const digest = await sha256(join(folder, "manifest.json"));
  const { mac } = await readLedger(ledgerPath, manifest, digest);
  postgres(`
    BEGIN;
    SET LOCAL search_path = pg_catalog, public;
    SELECT pg_advisory_xact_lock(524530003::bigint);
    DO $$
    DECLARE role_name name;
    BEGIN
      IF NOT EXISTS (
        SELECT FROM ${holdTable}
        WHERE manifest_digest = '${digest}' AND ledger_mac = '${mac}' AND verified_at IS NOT NULL
          AND ledger_captured_at IS NOT NULL AND retired_bytes_removed AND NOT rights_review_required
      ) THEN
        RAISE EXCEPTION 'Restore is incomplete or blocked for rights review';
      END IF;
      IF NOT EXISTS (
        SELECT FROM public.user_roles membership JOIN public.users account ON account.id = membership.user_id
          JOIN public.accounts password ON password.user_id = account.id AND password.provider_id = 'credential'
        WHERE membership.role = 'super_administrator' AND account.disabled_at IS NULL AND account.email_verified
          AND password.password IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'An approved administrator credential must exist before release';
      END IF;
      FOR role_name IN SELECT unnest(allowed_logins) FROM ${holdTable}
      LOOP
        EXECUTE format('ALTER ROLE %I LOGIN', role_name);
      END LOOP;
    END
    $$;
    DROP TABLE ${holdTable};
    DROP SCHEMA endercharts_restore_hold;
    COMMIT;
  `);
  console.log(
    "Recovery hold released. The Compose project remains network-isolated.",
  );
}

const [command, location, ledgerPath, ...extra] = process.argv.slice(2);
try {
  const options = {
    backup: 1,
    verify: 1,
    restore: 1,
    "export-ledger": 2,
    reconcile: 2,
    status: 0,
    release: 2,
  };
  if (
    !Object.hasOwn(options, command) ||
    extra.length ||
    options[command] !==
      Number(location !== undefined) + Number(ledgerPath !== undefined)
  )
    throw new Error(
      "Usage: pnpm artwork:backup <backup|verify|restore|export-ledger|reconcile|status|release> [backup directory] [ledger file]",
    );
  const folder = location ? resolve(location) : null;
  if (command === "backup") await backup(folder);
  if (command === "restore") await restore(folder);
  if (command === "export-ledger")
    await exportLedger(folder, resolve(ledgerPath));
  if (command === "reconcile") await applyLedger(folder, resolve(ledgerPath));
  if (command === "release") await release(folder, resolve(ledgerPath));
  if (command === "status") {
    assertRestoreIsolation();
    console.log(holdStatus());
  }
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
