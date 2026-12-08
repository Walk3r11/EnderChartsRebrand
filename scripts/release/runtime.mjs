import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { command } from "./platform.mjs";

const phase9Baseline = "6a2e5f54751a57d0073e3e8655e2b892b5e2b8b6";
const applicationInputs = [
  "compose.yaml",
  "compose.self-hosted.yaml",
  "docker/postgres/10-local-roles.sql",
  "docker/redis/self-hosted.sh",
  "docker/nginx/endercharts-location.conf",
];
const stagingAdapter = [
  "compose.release.yaml",
  "compose.staging.yaml",
  "docker/phase10/https.conf",
];

function edgeLocation(input) {
  const upstream = "proxy_pass http://127.0.0.1:3000;";
  if (input.split(upstream).length !== 2)
    throw new Error("The approved ingress routing snippet is incompatible.");
  return (
    input.replace(upstream, "proxy_pass http://web:3000;") +
    '\nproxy_hide_header X-Robots-Tag;\nadd_header X-Robots-Tag "noindex, nofollow" always;\n'
  );
}

async function checkInputs(directory, inputs) {
  for (const [file, contents] of Object.entries(inputs)) {
    const path = join(directory, file);
    for (
      let parent = dirname(path);
      parent !== dirname(directory);
      parent = dirname(parent)
    ) {
      if (!(await lstat(parent)).isDirectory())
        throw new Error(`Staging runtime directory has changed: ${file}`);
    }
    const state = await lstat(path);
    if (
      !state.isFile() ||
      (state.mode & 0o022) !== 0 ||
      (await readFile(path, "utf8")) !== contents
    )
      throw new Error(`Staging runtime input has changed: ${file}`);
  }
}

export async function materializeRuntime(controlSource, state, manifest) {
  let files = {};
  if (manifest) {
    const sourcePath = join(state.release.directory, "source.tar");
    if ((await lstat(sourcePath)).size > 64 * 1024 * 1024)
      throw new Error("Staging source archive exceeds the verifier limit.");
    const archive = await readFile(sourcePath);
    if (
      createHash("sha256").update(archive).digest("hex") !==
      manifest.source.sha256
    )
      throw new Error(
        "Staging source archive does not match the approval record.",
      );
    const readArchived = (file) =>
      command("tar", ["-xOf", "-", file], {
        capture: true,
        raw: true,
        input: archive,
      });
    files = Object.fromEntries(
      applicationInputs.map((file) => [file, readArchived(file)]),
    );
    for (const file of stagingAdapter) {
      files[file] =
        manifest.source.commit === phase9Baseline
          ? await readFile(join(controlSource, file), "utf8")
          : readArchived(file);
    }
  } else {
    for (const file of [...applicationInputs, ...stagingAdapter])
      files[file] = await readFile(join(controlSource, file), "utf8");
  }
  const route = "docker/nginx/endercharts-location.conf";
  files["docker/phase10/location.conf"] = edgeLocation(files[route]);
  const configHash = createHash("sha256")
    .update(JSON.stringify(files))
    .digest("hex");
  const directory = join(
    state.path,
    `runtime-${state.release?.digest ?? "local"}-${configHash}`,
  );
  if (!existsSync(directory)) {
    const temporary = await mkdtemp(join(state.path, ".runtime-"));
    try {
      for (const [file, contents] of Object.entries(files)) {
        const path = join(temporary, file);
        await mkdir(dirname(path), { recursive: true, mode: 0o755 });
        await writeFile(path, contents, { flag: "wx", mode: 0o644 });
      }
      await rename(temporary, directory);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  await checkInputs(directory, files);
  return directory;
}
