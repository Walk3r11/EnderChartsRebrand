import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

export const roles = [
  "postgres",
  "redis",
  "migrate",
  "api",
  "web",
  "worker",
  "ingress",
];
export const nginxImage =
  "nginx:1.30.8-trixie@sha256:755983e0e0e568e4c86297cc91485d7a6f9fb73e42d8a19cdba3eac9e8b8cfc9";
export const sha256Digest = /^[a-f0-9]{64}$/;
export const sourceRevision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export function command(binary, args, options = {}) {
  const { capture = false, raw = false, ...rest } = options;
  const result = spawnSync(binary, args, {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    stdio: [
      options.input === undefined ? "ignore" : "pipe",
      capture ? "pipe" : "inherit",
      "inherit",
    ],
    ...rest,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `${binary} ${args[0]} failed (exit ${result.status ?? result.signal}).`,
    );
  return (raw ? result.stdout : result.stdout?.trim()) ?? "";
}

export function dockerInfo() {
  const context = command("docker", ["context", "show"], { capture: true });
  const inspected = JSON.parse(
    command("docker", ["context", "inspect", context], { capture: true }),
  );
  const target =
    (process.env.DOCKER_CONTEXT ? undefined : process.env.DOCKER_HOST) ??
    inspected[0]?.Endpoints?.docker?.Host;
  if (typeof target !== "string" || !target.startsWith("unix:///"))
    throw new Error(
      "Use a local Unix Docker socket in the isolated Linux verifier.",
    );
  return JSON.parse(
    command("docker", ["info", "--format", "{{json .}}"], { capture: true }),
  );
}

export function imageTag(role, version, architecture, commit) {
  const tag = `${version}-${architecture}-${commit}`;
  if (!roles.includes(role) || !/^[0-9][A-Za-z0-9_.-]{0,127}$/.test(tag))
    throw new Error("Invalid release image tag");
  return `endercharts-offline/${role}:${tag}`;
}

export function imageInfo(tag) {
  const raw = command("docker", ["image", "inspect", tag], { capture: true });
  const [image] = JSON.parse(raw);
  if (!image) throw new Error(`Missing release image ${tag}`);
  return image;
}

export async function fileHash(path) {
  const stat = await lstat(path);
  if (!stat.isFile())
    throw new Error("Release artifacts must be regular files.");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { bytes: stat.size, sha256: hash.digest("hex") };
}

export async function readManifest(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 1024 * 1024)
    throw new Error("Invalid release manifest file");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error("Invalid release manifest JSON");
  }
  validateManifest(manifest);
  return manifest;
}

function validateManifest(manifest) {
  if (
    manifest?.version !== 1 ||
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(manifest.release) ||
    !/^linux\/(?:amd64|arm64)$/.test(manifest.platform) ||
    !sourceRevision.test(manifest.source?.commit) ||
    !Array.isArray(manifest.images) ||
    manifest.images.length !== roles.length ||
    !Array.isArray(manifest.migrations) ||
    !Array.isArray(manifest.artifacts) ||
    manifest.artifacts.length !== 2
  )
    throw new Error("Invalid release manifest structure");

  const architecture = manifest.platform.split("/")[1];
  for (const role of roles) {
    const matches = manifest.images.filter((image) => image?.role === role);
    const [image] = matches;
    if (
      matches.length !== 1 ||
      image.tag !==
        imageTag(
          role,
          manifest.release,
          architecture,
          manifest.source.commit,
        ) ||
      !/^sha256:[a-f0-9]{64}$/.test(image.id) ||
      image.architecture !== architecture ||
      image.os !== "linux"
    )
      throw new Error("Invalid release image manifest");
  }

  for (const name of ["images.tar", "source.tar"]) {
    const matches = manifest.artifacts.filter(
      (artifact) => artifact?.name === name,
    );
    const [artifact] = matches;
    if (
      matches.length !== 1 ||
      !Number.isSafeInteger(artifact.bytes) ||
      artifact.bytes < 1 ||
      !sha256Digest.test(artifact.sha256)
    )
      throw new Error("Invalid release artifact manifest");
  }
  if (
    manifest.source.sha256 !==
    manifest.artifacts.find((part) => part.name === "source.tar").sha256
  )
    throw new Error("Release source and archive checksums differ");
  let previous = "";
  for (const migration of manifest.migrations) {
    if (
      !/^\d{14}_[a-z0-9_]+$/.test(migration?.name) ||
      migration.name <= previous ||
      !sha256Digest.test(migration.sha256)
    )
      throw new Error("Invalid ordered migration manifest");
    previous = migration.name;
  }
}

export async function verifyBundle(folder, expected) {
  if (!sha256Digest.test(expected))
    throw new Error(
      "Supply the expected manifest SHA-256 from the release record.",
    );
  const path = join(folder, "manifest.json");
  if ((await fileHash(path)).sha256 !== expected)
    throw new Error(
      "Release manifest SHA-256 does not match the approval record.",
    );
  const manifest = await readManifest(path);
  for (const artifact of manifest.artifacts) {
    const actual = await fileHash(join(folder, artifact.name));
    if (actual.bytes !== artifact.bytes || actual.sha256 !== artifact.sha256)
      throw new Error(
        `Release artifact failed checksum verification: ${artifact.name}`,
      );
  }
  return manifest;
}

export function requireLocalImages(manifest) {
  const host = dockerInfo();
  const architecture =
    { aarch64: "arm64", x86_64: "amd64" }[host.Architecture] ??
    host.Architecture;
  if (`${host.OSType}/${architecture}` !== manifest.platform)
    throw new Error("Release platform differs from the Docker server.");
  for (const entry of manifest.images) {
    const actual = imageInfo(entry.tag);
    const labels = actual.Config?.Labels ?? {};
    if (
      actual.Id !== entry.id ||
      actual.Os !== entry.os ||
      actual.Architecture !== entry.architecture ||
      (entry.role !== "ingress" &&
        (labels["org.opencontainers.image.revision"] !==
          manifest.source.commit ||
          labels["org.opencontainers.image.version"] !== manifest.release ||
          labels["io.endercharts.source.sha256"] !== manifest.source.sha256))
    )
      throw new Error(
        `Loaded image differs from the approved release: ${entry.role}`,
      );
  }
}

export function releaseEnvironment(manifest) {
  return Object.fromEntries(
    manifest.images.map(({ role, tag }) => [
      `ENDERCHARTS_RELEASE_${role.toUpperCase()}`,
      tag,
    ]),
  );
}

export function compareMigrations(previous, candidate) {
  if (previous.platform !== candidate.platform)
    throw new Error("Compare releases built for the same platform.");
  if (
    previous.migrations.length > candidate.migrations.length ||
    previous.migrations.some((old, index) => {
      const next = candidate.migrations[index];
      return next.name !== old.name || next.sha256 !== old.sha256;
    })
  )
    throw new Error(
      "Candidate removes, renames, reorders or edits recorded migration history.",
    );
  return candidate.migrations.slice(previous.migrations.length);
}
