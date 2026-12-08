import {
  lstat,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import {
  command,
  dockerInfo,
  fileHash,
  imageInfo,
  imageTag,
  nginxImage,
  releaseEnvironment,
  requireLocalImages,
  roles,
  sourceRevision,
  verifyBundle,
} from "./platform.mjs";

async function assertAbsent(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw new Error("Choose a new release output directory.");
}

async function build(version, platform, destination, revision) {
  if (
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(version) ||
    !/^linux\/(?:amd64|arm64)$/.test(platform)
  )
    throw new Error("Use a semantic version and linux/amd64 or linux/arm64.");
  dockerInfo();
  const architecture = platform.split("/")[1];
  const repo = command("git", ["rev-parse", "--show-toplevel"], {
    capture: true,
  });
  const commit = command(
    "git",
    ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`],
    { capture: true, cwd: repo },
  );
  if (!sourceRevision.test(commit))
    throw new Error("Selected source is not a Git commit.");
  await assertAbsent(destination);
  const parent = dirname(destination);
  const checkout = await mkdtemp(join(tmpdir(), "endercharts-release-source-"));
  const partial = await mkdtemp(join(parent, ".endercharts-release-"));
  try {
    const sourceFile = join(partial, "source.tar");
    command(
      "git",
      ["archive", "--format=tar", "--output", sourceFile, commit],
      { cwd: repo },
    );
    const archive = await fileHash(sourceFile);
    command("tar", ["-xf", sourceFile, "-C", checkout]);

    const images = [];
    for (const role of roles) {
      const tag = imageTag(role, version, architecture, commit);
      if (role === "ingress") {
        command("docker", ["pull", "--platform", platform, nginxImage]);
        command("docker", ["tag", nginxImage, tag]);
      } else {
        const dockerfile = ["postgres", "redis"].includes(role)
          ? "docker/datastores.Dockerfile"
          : "Dockerfile";
        command(
          "docker",
          [
            "build",
            "--platform",
            platform,
            "--pull",
            "--target",
            role,
            "--file",
            dockerfile,
            "--tag",
            tag,
            "--label",
            `org.opencontainers.image.revision=${commit}`,
            "--label",
            `org.opencontainers.image.version=${version}`,
            "--label",
            `io.endercharts.source.sha256=${archive.sha256}`,
            ".",
          ],
          { cwd: checkout },
        );
      }
      const result = imageInfo(tag);
      if (result.Os !== "linux" || result.Architecture !== architecture)
        throw new Error(`Built image has an unexpected platform: ${role}`);
      images.push({
        role,
        tag,
        id: result.Id,
        architecture: result.Architecture,
        os: result.Os,
        ...(role === "ingress" ? { upstream: nginxImage } : {}),
      });
    }

    command("docker", [
      "image",
      "save",
      "--output",
      join(partial, "images.tar"),
      ...images.map(({ tag }) => tag),
    ]);
    const migrationsFolder = join(
      checkout,
      "packages/database/prisma/migrations",
    );
    const names = (await readdir(migrationsFolder, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const migrations = await Promise.all(
      names.map(async (name) => ({
        name,
        sha256: (await fileHash(join(migrationsFolder, name, "migration.sql")))
          .sha256,
      })),
    );
    const manifest = {
      version: 1,
      release: version,
      platform,
      createdAt: new Date().toISOString(),
      source: { commit, sha256: archive.sha256 },
      images,
      migrations,
      artifacts: [
        { name: "source.tar", ...archive },
        {
          name: "images.tar",
          ...(await fileHash(join(partial, "images.tar"))),
        },
      ],
    };
    const manifestFile = join(partial, "manifest.json");
    await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + "\n", {
      mode: 0o600,
    });
    const digest = (await fileHash(manifestFile)).sha256;
    await verifyBundle(partial, digest);
    await assertAbsent(destination);
    await rename(partial, destination);
    console.log(`Prepared ${version} ${platform} from ${commit}`);
    console.log(`Manifest SHA-256 ${digest}`);
  } finally {
    await rm(checkout, { recursive: true, force: true });
    await rm(partial, { recursive: true, force: true });
  }
}

async function main(args) {
  const [action, ...options] = args;
  if (action === "build" && (options.length === 3 || options.length === 4)) {
    const [version, platform, output, revision = "HEAD"] = options;
    await build(version, platform, resolve(output), revision);
    return;
  }
  if (
    ["verify", "load", "images-env"].includes(action) &&
    options.length === 2
  ) {
    const folder = resolve(options[0]);
    const manifest = await verifyBundle(folder, options[1]);
    if (action === "load") {
      const host = dockerInfo();
      const architecture =
        { aarch64: "arm64", x86_64: "amd64" }[host.Architecture] ??
        host.Architecture;
      if (`${host.OSType}/${architecture}` !== manifest.platform)
        throw new Error("Release platform differs from the Docker server.");
      command("docker", [
        "image",
        "load",
        "--input",
        join(folder, "images.tar"),
      ]);
      requireLocalImages(manifest);
    }
    if (action === "images-env") {
      requireLocalImages(manifest);
      for (const [key, value] of Object.entries(releaseEnvironment(manifest)))
        console.log(`${key}=${value}`);
    } else {
      console.log(
        `${action === "load" ? "Loaded" : "Verified"} ${manifest.release} ${manifest.platform} from ${manifest.source.commit}`,
      );
    }
    return;
  }
  throw new Error(
    "Usage: bundle.mjs build <version> <platform> <new-directory> [Git ref] | verify|load|images-env <directory> <manifest-sha256>",
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
