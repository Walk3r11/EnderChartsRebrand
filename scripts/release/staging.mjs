import { Buffer } from "node:buffer";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  command,
  compareMigrations,
  dockerInfo,
  nginxImage,
  releaseEnvironment,
  requireLocalImages,
  verifyBundle,
} from "./platform.mjs";
import { materializeRuntime } from "./runtime.mjs";

const source = fileURLToPath(new URL("../../", import.meta.url));
const hostname = "charts.staging.test";
const hostIP = "127.0.0.1";
const services = [
  "postgres",
  "redis",
  "migrate",
  "api",
  "web",
  "worker",
  "ingress",
];
const privateEnvironment = [
  "POSTGRES_ADMIN_PASSWORD",
  "POSTGRES_MIGRATOR_PASSWORD",
  "POSTGRES_APP_PASSWORD",
  "REDIS_PASSWORD",
  "REDIS_HEALTH_PASSWORD",
  "BETTER_AUTH_SECRET",
  "AUTH_INGRESS_SHARED_SECRET",
];
const uniquePort = (port) =>
  /^\d{4,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535;

function isInside(root, path) {
  const part = relative(root, path);
  return (
    part === "" ||
    (!isAbsolute(part) && part !== ".." && !part.startsWith("../"))
  );
}

async function newDirectory(folder) {
  const parent = await realpath(dirname(folder));
  const path = join(parent, folder.split("/").at(-1));
  if (isInside(await realpath(source), path))
    throw new Error(
      "Keep private staging files outside the source and build context.",
    );
  await mkdir(path, { mode: 0o700 });
  return path;
}

function cleanEnvironment() {
  const permitted = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "XDG_RUNTIME_DIR",
    "XDG_CONFIG_HOME",
    "DOCKER_CONFIG",
    "DOCKER_CONTEXT",
    "DOCKER_HOST",
    "DOCKER_CERT_PATH",
    "DOCKER_TLS_VERIFY",
  ];
  return Object.fromEntries(
    permitted.flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]]],
    ),
  );
}

async function edgeTLS(folder) {
  const edge = join(folder, "edge");
  await mkdir(edge, { mode: 0o700 });
  const quietOpenSSL = (...args) =>
    command("openssl", args, { cwd: edge, stdio: "ignore" });
  quietOpenSSL(
    "req",
    "-x509",
    "-newkey",
    "rsa:3072",
    "-sha256",
    "-nodes",
    "-days",
    "30",
    "-subj",
    "/CN=EnderCharts private staging edge CA",
    "-keyout",
    "ca.key",
    "-out",
    "ca.crt",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign",
  );
  quietOpenSSL(
    "req",
    "-new",
    "-newkey",
    "rsa:3072",
    "-nodes",
    "-subj",
    `/CN=${hostname}`,
    "-keyout",
    "edge.key",
    "-out",
    "edge.csr",
  );
  await writeFile(
    join(edge, "edge.extensions"),
    `subjectAltName=DNS:${hostname}\nextendedKeyUsage=serverAuth\n`,
    { mode: 0o600 },
  );
  quietOpenSSL(
    "x509",
    "-req",
    "-in",
    "edge.csr",
    "-CA",
    "ca.crt",
    "-CAkey",
    "ca.key",
    "-CAcreateserial",
    "-out",
    "edge.crt",
    "-sha256",
    "-days",
    "14",
    "-extfile",
    "edge.extensions",
  );
  await chmod(join(edge, "edge.key"), 0o600);
  for (const part of ["ca.key", "ca.srl", "edge.csr", "edge.extensions"])
    await rm(join(edge, part));
}

async function initialize(folder, port) {
  if (!uniquePort(port))
    throw new Error("Choose a private HTTPS port between 1024 and 65535.");
  const output = await newDirectory(folder);
  try {
    const project = "endercharts-staging-" + randomBytes(6).toString("hex");
    const approval = Object.fromEntries(
      privateEnvironment.map((name) => [name, randomBytes(32).toString("hex")]),
    );
    await edgeTLS(output);
    await writeFile(
      join(output, "edge/ingress-key.conf"),
      `proxy_set_header X-EnderCharts-Ingress-Key "${approval.AUTH_INGRESS_SHARED_SECRET}";\n`,
      { mode: 0o600 },
    );
    command(
      "sh",
      [
        join(source, "scripts/setup-self-hosted-tls.sh"),
        join(output, "internal"),
      ],
      { stdio: "ignore" },
    );
    await rm(join(output, "internal/ca.key"));
    await rm(join(output, "internal/ca.srl"), { force: true });
    const origin = `https://${hostname}:${port}`;
    const environment = {
      ...approval,
      QUEUE_PREFIX: project,
      AUTH_PUBLIC_ORIGIN: origin,
    };
    await writeFile(
      join(output, ".env"),
      Object.entries(environment)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(""),
      { mode: 0o600 },
    );
    await writeFile(
      join(output, "stage.json"),
      JSON.stringify({ project, port, origin }) + "\n",
      { mode: 0o600 },
    );
    console.log(`Prepared private staging at ${origin} on loopback.`);
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

async function checkedFile(path) {
  const stat = await lstat(path);
  if (
    !stat.isFile() ||
    (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid())
  )
    throw new Error("Staging control files must be owner-only regular files.");
  return readFile(path, "utf8");
}

async function stage(folder) {
  const path = await realpath(folder);
  const permissions = await lstat(path);
  if (
    isInside(await realpath(source), path) ||
    !permissions.isDirectory() ||
    (permissions.mode & 0o077) !== 0 ||
    (process.getuid && permissions.uid !== process.getuid())
  )
    throw new Error("Use an owner-only staging directory outside the source.");
  const { project, port, origin } = JSON.parse(
    await checkedFile(join(path, "stage.json")),
  );
  if (
    !/^endercharts-staging-[a-f0-9]{12}$/.test(project) ||
    !uniquePort(port) ||
    origin !== `https://${hostname}:${port}`
  )
    throw new Error("Invalid private staging configuration.");
  const variables = await checkedFile(join(path, ".env"));
  const values = Object.fromEntries(
    variables
      .trim()
      .split("\n")
      .map((line) => line.split("=")),
  );
  if (
    privateEnvironment.some((name) => !/^[a-f0-9]{64}$/.test(values[name])) ||
    values.QUEUE_PREFIX !== project ||
    values.AUTH_PUBLIC_ORIGIN !== origin ||
    new Set(privateEnvironment.map((name) => values[name])).size !==
      privateEnvironment.length ||
    Object.keys(values).length !== privateEnvironment.length + 2
  )
    throw new Error("Staging credentials or isolation settings are invalid.");
  const selection = join(path, "release.json");
  const release = existsSync(selection)
    ? JSON.parse(await checkedFile(selection))
    : null;
  return { path, project, port, origin, release, values };
}

async function composeInvocation(state, verifyImages = false) {
  const engine = dockerInfo();
  if (
    engine.OSType !== "linux" ||
    Number.parseInt(engine.ServerVersion, 10) < 28 ||
    !/^\d+\./.test(engine.ServerVersion)
  )
    throw new Error(
      "Private staging requires a local Linux Docker Engine 28 or newer.",
    );
  let selected = {};
  let manifest;
  if (state.release) {
    manifest =
      state.manifest ??
      (await verifyBundle(state.release.directory, state.release.digest));
    if (verifyImages) requireLocalImages(manifest);
    selected = releaseEnvironment(manifest);
    state.manifest = manifest;
  }
  const runtime = await materializeRuntime(source, state, manifest);
  state.runtime = runtime;
  const working = manifest ? runtime : source;
  const secretHeader = await checkedFile(
    join(state.path, "edge/ingress-key.conf"),
  );
  if (
    secretHeader !==
    `proxy_set_header X-EnderCharts-Ingress-Key "${state.values.AUTH_INGRESS_SHARED_SECRET}";\n`
  )
    throw new Error(
      "The staging ingress key does not match the approved private configuration.",
    );
  const overlays = ["compose.yaml", "compose.self-hosted.yaml"];
  if (state.release) overlays.push("compose.release.yaml");
  overlays.push("compose.staging.yaml");
  const args = [
    "compose",
    "--profile",
    "app",
    "-p",
    state.project,
    "--env-file",
    join(state.path, ".env"),
    ...overlays.flatMap((name) => ["-f", join(working, name)]),
  ];
  const env = {
    ...cleanEnvironment(),
    ...state.values,
    ...selected,
    PHASE10_STAGING_DIR: state.path,
    PHASE10_RUNTIME_DIR: runtime,
    PHASE10_STAGING_PORT: state.port,
    PHASE10_NGINX_IMAGE: selected.ENDERCHARTS_RELEASE_INGRESS ?? nginxImage,
    PHASE10_NGINX_PULL_POLICY: state.release ? "never" : "missing",
    ENDERCHARTS_TLS_DIR: join(state.path, "internal"),
  };
  return (next, options = {}) =>
    command("docker", [...args, ...next], { cwd: working, env, ...options });
}

function assertIsolatedConfig(compose, state) {
  const config = JSON.parse(
    compose(["config", "--format", "json"], { capture: true }),
  );
  const mapped = config.services?.ingress?.ports ?? [];
  if (
    config.name !== state.project ||
    Object.keys(config.services).length !== services.length ||
    mapped.length !== 1 ||
    mapped[0].host_ip !== hostIP ||
    String(mapped[0].published) !== state.port ||
    mapped[0].target !== 8443 ||
    services.some(
      (name) =>
        !config.services[name] ||
        (name !== "ingress" && config.services[name].ports?.length > 0) ||
        config.services[name].privileged ||
        config.services[name].network_mode,
    ) ||
    Object.entries(config.volumes).some(
      ([key, volume]) =>
        volume.external || volume.name !== `${state.project}_${key}`,
    ) ||
    config.services.worker?.environment?.QUEUE_PREFIX !== state.project ||
    config.services.worker?.environment?.WORKER_DATABASE_URL ||
    config.services.api?.environment?.AUTH_SMTP_HOST ||
    !["application", "database", "collection-database", "queue"].every(
      (network) =>
        config.networks?.[network]?.internal === true &&
        !config.networks[network].external,
    )
  )
    throw new Error(
      "Compose does not describe the isolated fixture staging topology.",
    );
}

async function https(
  state,
  ca,
  path,
  { method = "GET", headers = {}, body } = {},
) {
  const result = await new Promise((accept, reject) => {
    const socket = request(
      {
        hostname: hostIP,
        port: state.port,
        servername: hostname,
        path,
        method,
        ca,
        rejectUnauthorized: true,
        headers: { Host: new URL(state.origin).host, ...headers },
        timeout: 5000,
      },
      accept,
    );
    socket.on("timeout", () =>
      socket.destroy(new Error("Staging HTTPS request timed out")),
    );
    socket.on("error", reject);
    socket.end(body);
  });
  const parts = [];
  let length = 0;
  for await (const part of result) {
    length += part.length;
    if (length > 512 * 1024)
      throw new Error("Unexpected staging response size.");
    parts.push(part);
  }
  return {
    status: result.statusCode,
    headers: result.headers,
    body: Buffer.concat(parts).toString("utf8"),
  };
}

async function waitForIngress(state, ca) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      if ((await https(state, ca, "/health/live")).status === 200) return;
    } catch (error) {
      if (!["ECONNREFUSED", "ECONNRESET"].includes(error.code)) throw error;
    }
    await sleep(500);
  }
  throw new Error("The private HTTPS listener did not become ready.");
}

function postgres(compose, sql) {
  return compose(
    [
      "exec",
      "-T",
      "postgres",
      "psql",
      "-XAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "endercharts_bootstrap",
      "-d",
      "endercharts",
      "-c",
      sql,
    ],
    { capture: true },
  );
}

function checkContainers(compose, state) {
  const immutableMounts = {
    postgres: ["docker/postgres/10-local-roles.sql"],
    redis: ["docker/redis/self-hosted.sh"],
    ingress: ["docker/phase10/https.conf", "docker/phase10/location.conf"],
  };
  for (const name of services) {
    const id = compose(["ps", "--all", "-q", name], { capture: true });
    if (!/^[a-f0-9]{12,64}$/.test(id))
      throw new Error(`Missing staging service: ${name}`);
    const [container] = JSON.parse(
      command("docker", ["inspect", id], { capture: true }),
    );
    const published = Object.values(container.NetworkSettings?.Ports ?? {})
      .flat()
      .filter(Boolean);
    const expected =
      name === "migrate"
        ? container.State.ExitCode === 0 && !container.State.Running
        : container.State.Running;
    if (
      !expected ||
      (state.manifest &&
        (container.Image !==
          state.manifest.images.find(({ role }) => role === name).id ||
          (immutableMounts[name] ?? []).some(
            (file) =>
              !container.Mounts.some(
                ({ Source, RW }) => Source === join(state.runtime, file) && !RW,
              ),
          ))) ||
      container.Config.Labels["com.docker.compose.project"] !== state.project ||
      (name === "ingress"
        ? published.length !== 1 ||
          published[0].HostIp !== hostIP ||
          published[0].HostPort !== state.port
        : published.length !== 0)
    )
      throw new Error(
        `Unexpected staging container exposure or state: ${name}`,
      );
  }
}

async function checkStage(state) {
  const compose = await composeInvocation(state, true);
  assertIsolatedConfig(compose, state);
  checkContainers(compose, state);
  const ca = await readFile(join(state.path, "edge/ca.crt"));
  await waitForIngress(state, ca);
  const html = await https(state, ca, "/");
  const session = await https(state, ca, "/api/auth/get-session");
  if (
    html.status !== 200 ||
    session.status !== 200 ||
    !html.headers["strict-transport-security"]?.startsWith(
      "max-age=31536000",
    ) ||
    html.headers["x-robots-tag"] !== "noindex, nofollow" ||
    session.headers["x-endercharts-ingress-key"]
  )
    throw new Error("HTTPS, HSTS or proxy secret handling did not pass.");
  const differentCA = await readFile(join(state.path, "internal/ca.crt"));
  try {
    await https(state, differentCA, "/health/live");
    throw new Error("The TLS probe accepted an unrelated CA.");
  } catch (error) {
    if (
      ![
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
        "SELF_SIGNED_CERT_IN_CHAIN",
      ].includes(error.code)
    )
      throw error;
  }

  const peer = (await https(state, ca, "/__phase10/peer")).body.trim();
  if (!isIP(peer))
    throw new Error("The private ingress peer check did not return an IP.");
  const testIP = "192.0.2.87";
  const signIn = "/api/auth/sign-in/email";
  const bucket = (address) =>
    createHmac("sha256", state.values.BETTER_AUTH_SECRET)
      .update(`endercharts/throttle/v1:${signIn}:ip\0${address}`)
      .digest("hex");
  const attempts = (key) =>
    Number(
      postgres(
        compose,
        `SELECT attempts FROM auth_attempt_buckets WHERE key='${key}' AND expires_at > clock_timestamp()`,
      ),
    );
  const before = attempts(bucket(peer));
  if (before >= 8)
    throw new Error(
      "Private sign-in probe reached its limit. Retry after the current minute.",
    );
  const request = await https(state, ca, signIn, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: state.origin,
      "X-Forwarded-For": testIP,
      "X-Real-IP": testIP,
      "X-EnderCharts-Ingress-Client-IP": testIP,
      "X-EnderCharts-Ingress-Key": "0".repeat(64),
    },
    body: JSON.stringify({
      email: `phase10-${randomBytes(8).toString("hex")}@example.test`,
      password: randomBytes(24).toString("hex"),
    }),
  });
  if (
    request.status !== 401 ||
    attempts(bucket(peer)) !== before + 1 ||
    attempts(bucket(testIP)) !== 0 ||
    request.headers["x-endercharts-ingress-key"]
  )
    throw new Error(
      "Staging ingress address replacement did not reach the API rate limit.",
    );
  compose(["exec", "-T", "worker", "node", "dist/smoke.js"]);
  console.log(
    "Passed verified HTTPS and HSTS, internal bindings, trusted address replacement, and BullMQ delivery.",
  );
}

async function verifiedSelection(folder, digest) {
  const release = { directory: await realpath(folder), digest };
  const manifest = await verifyBundle(release.directory, release.digest);
  requireLocalImages(manifest);
  return { release, manifest };
}

async function selectRelease(state, selection) {
  const temporary = join(
    state.path,
    `.release-${randomBytes(8).toString("hex")}`,
  );
  try {
    await writeFile(temporary, JSON.stringify(selection) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temporary, join(state.path, "release.json"));
  } finally {
    await rm(temporary, { force: true });
  }
}

function startServices(compose, preloaded) {
  try {
    compose([
      "up",
      "--detach",
      preloaded ? "--no-build" : "--build",
      "--wait",
      "--wait-timeout",
      "180",
    ]);
  } catch (error) {
    compose(["stop", "ingress"]);
    throw error;
  }
}

async function main(args) {
  const [action, directory, first, second] = args;
  if (!directory || args.length > 4)
    throw new Error(
      "Usage: staging.mjs init <private-directory> [port] | start <private-directory> [bundle-directory manifest-sha256] | switch <private-directory> <bundle-directory> <manifest-sha256> | check|stop <private-directory>",
    );
  if (action === "init" && !second) {
    await initialize(resolve(directory), first ?? "3443");
    return;
  }
  const state = await stage(resolve(directory));
  const lock = join(state.path, ".operation");
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST")
      throw new Error(
        "A staging operation already holds this private project.",
        { cause: error },
      );
    throw error;
  }
  try {
    await runOperation(await stage(state.path), action, first, second);
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function runOperation(state, action, first, second) {
  const started = join(state.path, "started");
  if (action === "start" && Boolean(first) === Boolean(second)) {
    if (first) {
      if (state.release && state.release.digest !== second)
        throw new Error(
          "Use switch for verified staging releases with unchanged migrations.",
        );
      if (!state.release && existsSync(started))
        throw new Error(
          "Use a fresh private staging project for preloaded release rehearsal.",
        );
      Object.assign(state, await verifiedSelection(first, second));
    }
    const compose = await composeInvocation(state, true);
    assertIsolatedConfig(compose, state);
    if (first) await selectRelease(state, state.release);
    await writeFile(started, "private staging\n", { mode: 0o600 });
    startServices(compose, Boolean(state.release));
    console.log(`Private staging started at ${state.origin}.`);
  } else if (
    action === "switch" &&
    first &&
    second &&
    state.release &&
    existsSync(started)
  ) {
    const currentCompose = await composeInvocation(state);
    const next = { ...state, ...(await verifiedSelection(first, second)) };
    if (compareMigrations(state.manifest, next.manifest).length)
      throw new Error(
        "A staging switch with pending migrations requires a separate guarded restore rehearsal.",
      );
    const nextCompose = await composeInvocation(next, true);
    assertIsolatedConfig(currentCompose, state);
    assertIsolatedConfig(nextCompose, next);
    currentCompose(["down"]);
    await selectRelease(state, next.release);
    startServices(nextCompose, true);
    try {
      await checkStage(next);
    } catch (error) {
      nextCompose(["stop", "ingress"]);
      throw error;
    }
    console.log(
      `Verified private staging at ${state.origin} on ${next.manifest.release}.`,
    );
  } else if (action === "check" && !first) {
    await checkStage(state);
  } else if (action === "stop" && !first) {
    dockerInfo();
    const filters = [
      "--filter",
      `label=com.docker.compose.project=${state.project}`,
    ];
    const ids = command("docker", ["ps", "-q", ...filters], { capture: true })
      .split("\n")
      .filter(Boolean);
    if (ids.length) command("docker", ["stop", ...ids]);
    console.log(
      "Stopped private staging services. Project volumes remain available.",
    );
  } else {
    throw new Error(
      "Invalid staging operation, release state or argument count.",
    );
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
