import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

function contains(parent, child) {
  const path = relative(parent, child);
  return (
    path === "" ||
    (!isAbsolute(path) && path !== ".." && !path.startsWith("../"))
  );
}

async function manifest(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 8 * 1024 ** 2)
    throw new Error("Invalid manifest");
  return readFile(path, "utf8");
}

async function record(archiveArgument, evidenceArgument) {
  const [backup, evidence] = await Promise.all([
    realpath(archiveArgument),
    realpath(evidenceArgument),
  ]);
  if (
    contains(backup, evidence) ||
    contains(evidence, backup) ||
    !(await stat(evidence)).isDirectory()
  ) {
    throw new Error("Use a separate evidence directory");
  }
  const manifestPath = join(backup, "manifest.json");
  const before = await manifest(manifestPath);
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("../artwork-backup.mjs", import.meta.url)),
      "verify",
      backup,
    ],
    { stdio: "ignore" },
  );
  const after = await manifest(manifestPath);
  if (before !== after) throw new Error("Backup changed during verification");
  const data = JSON.parse(after);
  const snapshot = Date.parse(data.snapshot?.takenAt);
  const now = new Date();
  if (
    data.version !== 2 ||
    !Number.isFinite(snapshot) ||
    snapshot > now.valueOf()
  ) {
    throw new Error("A verified version 2 snapshot timestamp is required");
  }
  const receipt = {
    version: 1,
    snapshotAt: new Date(snapshot).toISOString(),
    verifiedAt: now.toISOString(),
  };
  const temporary = join(evidence, `.backup-${randomUUID()}`);
  try {
    await writeFile(temporary, JSON.stringify(receipt) + "\n", {
      mode: 0o644,
      flag: "wx",
    });
    await rename(temporary, join(evidence, "backup.json"));
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

const [archive, directory, ...extra] = process.argv.slice(2);
if (!archive || !directory || extra.length) {
  console.error(
    "Usage: node scripts/monitoring/record-backup.mjs <archive-directory> <evidence-directory>",
  );
  process.exitCode = 1;
} else {
  try {
    await record(archive, directory);
    console.log("Recorded verification of a backup snapshot.");
  } catch {
    console.error("The backup or evidence directory could not be verified.");
    process.exitCode = 1;
  }
}
