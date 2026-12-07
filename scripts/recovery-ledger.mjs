import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const digest = /^[a-f0-9]{64}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const maximumLedgerBytes = 32 * 1024 * 1024;

export function validSnapshot(snapshot) {
  return (
    typeof snapshot?.systemId === "string" &&
    /^\d{12,24}$/.test(snapshot.systemId) &&
    typeof snapshot?.takenAt === "string" &&
    timestamp.test(snapshot.takenAt) &&
    Number.isFinite(Date.parse(snapshot.takenAt))
  );
}

async function signingKey() {
  const path = process.env.RECOVERY_LEDGER_KEY_FILE;
  if (!path)
    throw new Error(
      "Set RECOVERY_LEDGER_KEY_FILE to an independent private key file",
    );
  const info = await lstat(path);
  if (
    !info.isFile() ||
    (info.mode & 0o077) !== 0 ||
    info.size > 66 ||
    (process.getuid !== undefined && info.uid !== process.getuid())
  )
    throw new Error("Recovery key file must be an owner-only regular file");
  const key = (await readFile(path, "utf8")).trim();
  if (!digest.test(key))
    throw new Error("Recovery key must contain 64 lowercase hex characters");
  return Buffer.from(key, "hex");
}

function hmac(key, value) {
  return createHmac("sha256", key)
    .update("endercharts-recovery-ledger-v1\n")
    .update(JSON.stringify(value))
    .digest("hex");
}

export async function writeLedger(path, ledger) {
  const body = JSON.stringify({
    ledger,
    mac: hmac(await signingKey(), ledger),
  });
  if (Buffer.byteLength(body) > maximumLedgerBytes)
    throw new Error("Recovery ledger exceeds the supported size");
  await writeFile(path, body + "\n", { flag: "wx", mode: 0o600 });
}

export async function readLedger(path, manifest, manifestDigest) {
  const info = await lstat(path);
  if (
    !info.isFile() ||
    (info.mode & 0o077) !== 0 ||
    info.size > maximumLedgerBytes ||
    (process.getuid !== undefined && info.uid !== process.getuid())
  )
    throw new Error("Use an owner-only recovery ledger file");
  const { ledger, mac } = JSON.parse(await readFile(path, "utf8"));
  const expected = hmac(await signingKey(), ledger);
  if (
    typeof mac !== "string" ||
    !digest.test(mac) ||
    !timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(expected, "hex"))
  )
    throw new Error("Recovery ledger signature did not verify");
  if (
    ledger.version !== 1 ||
    !validSnapshot(manifest.snapshot) ||
    ledger.systemId !== manifest.snapshot.systemId ||
    ledger.manifestDigest !== manifestDigest ||
    typeof ledger.capturedAt !== "string" ||
    !timestamp.test(ledger.capturedAt) ||
    ledger.capturedAt < manifest.snapshot.takenAt ||
    ![
      "users",
      "accounts",
      "roles",
      "permissions",
      "ownerships",
      "hiddenCatalog",
      "artwork",
      "sourceRevocations",
      "deletions",
    ].every((field) => Array.isArray(ledger.records?.[field]))
  )
    throw new Error("Recovery ledger does not cover this exact backup");
  return { ledger, mac };
}

function sqlFromFile(name) {
  return readFile(
    fileURLToPath(new URL(`./recovery/${name}.sql`, import.meta.url)),
    "utf8",
  );
}

function inputRow(value) {
  return `\\copy recovery_input (encoded) FROM STDIN\n${Buffer.from(JSON.stringify(value)).toString("base64")}\n\\.\n`;
}

export async function exportQuery(snapshot) {
  return `
    BEGIN ISOLATION LEVEL REPEATABLE READ;
    SET LOCAL search_path = pg_catalog, public;
    CREATE TEMP TABLE recovery_input (encoded text);
    ${inputRow(snapshot)}
    ${await sqlFromFile("export-ledger")}
    COMMIT;
  `;
}

export async function reconcileQuery(ledger, mac) {
  return `
    BEGIN;
    SET LOCAL search_path = pg_catalog, public;
    CREATE TEMP TABLE recovery_input (encoded text);
    ${inputRow({ ...ledger, mac })}
    ${await sqlFromFile("reconcile-ledger")}
    COMMIT;
  `;
}
