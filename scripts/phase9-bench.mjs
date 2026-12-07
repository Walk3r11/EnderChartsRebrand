import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { performance } from "node:perf_hooks";

const origin = new URL(process.env.PHASE9_BENCH_ORIGIN ?? "");
if (
  origin.origin !== process.env.PHASE9_BENCH_ORIGIN ||
  origin.hostname !== "127.0.0.1" ||
  origin.protocol !== "http:" ||
  !["local", "test"].includes(process.env.APP_ENV ?? "") ||
  process.env.ENDERCHARTS_FIXTURES !== "1"
) {
  throw new Error("This benchmark targets the isolated loopback preview only");
}
const mode = process.argv[2] ?? "api";
const rate = Number(process.argv[3] ?? 3);
const seconds = Number(process.argv[4] ?? 30);
if (
  !["api", "web", "search", "conditional", "artwork", "admin"].includes(mode) ||
  !Number.isInteger(rate) ||
  rate < 1 ||
  rate > 15 ||
  !Number.isInteger(seconds) ||
  seconds < 10 ||
  seconds > 60
) {
  throw new Error(
    "Select a benchmark scenario, 1–15 requests/s, and 10–60 seconds",
  );
}

function id(kind, number = 1) {
  const digest = createHash("md5")
    .update(`phase9-${kind}-${number}`)
    .digest("hex");
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    "4" + digest.slice(13, 16),
    "a" + digest.slice(17, 20),
    digest.slice(20),
  ].join("-");
}

const check = await fetch(new URL(`/api/v1/artists/${id("artist")}`, origin), {
  redirect: "error",
  signal: AbortSignal.timeout(5_000),
});
if (!check.ok || !(await check.text()).includes("Fictional Ensemble 1"))
  throw new Error(
    "A Phase 9 seeded catalogue must be running at the benchmark origin",
  );

const latest = "/api/v1/charts/ender-hot-100/latest";
const archive = "/api/v1/charts/ender-hot-100/archive";
const historical = "/api/v1/charts/ender-hot-100/2026-01-15";
const search = "/api/v1/search?q=cerulean%20circuit%2097";
const paginatedSearch = "/api/v1/search?q=fictional&offset=25&limit=25";
const chart = await fetch(new URL(latest, origin), {
  signal: AbortSignal.timeout(5_000),
  redirect: "error",
});
if (!chart.ok) throw new Error("Published fixture chart unavailable");
const etag = chart.headers.get("etag");
if (!etag) throw new Error("The chart lacks an ETag");
const edition = await chart.json();
const track = edition.items?.[0]?.subject?.id;
if (!/^[a-f0-9-]{36}$/.test(track ?? "")) {
  throw new Error("The fixture chart lacks a ranked song with history");
}

let media;
let cookie;
if (mode === "artwork") {
  const response = await fetch(
    new URL("/api/v1/search?q=Desk%20Lanterns", origin),
    {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    },
  );
  const artist = (await response.json()).artists?.items?.[0];
  if (!response.ok || !/^[a-f0-9-]{36}$/.test(artist?.artworkRef ?? ""))
    throw new Error(
      "Seed approved fictional artwork before measuring delivery",
    );
  media = "/api/v1/artwork/" + artist.artworkRef;
}
if (mode === "admin") {
  const { ARTWORK_PREVIEW_EMAIL: email, ARTWORK_PREVIEW_PASSWORD: password } =
    process.env;
  if (
    !/^[a-z0-9.-]+@example\.test$/.test(email ?? "") ||
    (password?.length ?? 0) < 12
  )
    throw new Error("Provide local fictional preview operator credentials");
  const response = await fetch(new URL("/api/auth/sign-in/email", origin), {
    method: "POST",
    headers: { origin: origin.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  const session = await response.json();
  cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
  if (!response.ok || !cookie || session.staffMfaRequired)
    throw new Error(
      "Use a separate local benchmark account for this read workload",
    );
}

const scenarios = {
  api: [
    latest,
    archive,
    historical,
    search,
    paginatedSearch,
    `/api/v1/artists/${id("artist")}`,
    `/api/v1/tracks/${id("track")}`,
    `/api/v1/releases/${id("release")}`,
    `/api/v1/release-families/${id("family")}`,
    `/api/v1/tracks/${track}/streaming-history`,
  ],
  web: [
    "/",
    "/charts/ender-hot-100",
    "/charts/ender-200",
    "/archive",
    "/charts/ender-hot-100/2026-01-15",
    "/search?q=cerulean%20circuit%2097",
    `/artists/${id("artist")}`,
    `/songs/${track}`,
    `/releases/${id("release")}`,
    `/release-families/${id("family")}`,
  ],
  search: [search, paginatedSearch],
  conditional: [latest],
  artwork: [`${media}/320/webp`, `${media}/640/avif`, `${media}/1280/webp`],
  admin: [
    "/api/v1/me",
    "/api/v1/admin/catalog",
    "/api/v1/admin/catalog/artists?limit=25&offset=25",
    "/api/v1/admin/collection",
    "/api/v1/admin/collection/jobs",
  ],
};
const paths = scenarios[mode];
const samples = new Map(paths.map((path) => [path, []]));
const running = new Set();
let skipped = 0;

async function visit(path) {
  const started = performance.now();
  let status;
  let bytes = 0;
  try {
    const response = await fetch(new URL(path, origin), {
      signal: AbortSignal.timeout(7_000),
      redirect: "manual",
      headers: {
        ...(mode === "conditional" ? { "If-None-Match": etag } : {}),
        ...(cookie ? { cookie } : {}),
      },
    });
    status = response.status;
    bytes = (await response.arrayBuffer()).byteLength;
  } catch {
    status = 0;
  }
  samples.get(path).push({ ms: performance.now() - started, status, bytes });
}

const started = performance.now();
for (let request = 0; request < rate * seconds; request++) {
  await setTimeout(
    Math.max(0, started + request * (1000 / rate) - performance.now()),
  );
  if (running.size >= 12) {
    skipped++;
    continue;
  }
  const task = visit(paths[request % paths.length]).finally(() =>
    running.delete(task),
  );
  running.add(task);
}
await Promise.all(running);
const elapsed = (performance.now() - started) / 1000;
const all = Array.from(samples.values()).flat();
const percentile = (ordered, fraction) =>
  ordered.length
    ? Number(ordered[Math.ceil(ordered.length * fraction) - 1].toFixed(2))
    : null;
function summarize(records) {
  const ordered = records.map(({ ms }) => ms).sort((a, b) => a - b);
  const statuses = {};
  for (const { status } of records)
    statuses[status] = (statuses[status] ?? 0) + 1;
  return {
    requests: records.length,
    p50Ms: percentile(ordered, 0.5),
    p95Ms: percentile(ordered, 0.95),
    p99Ms: percentile(ordered, 0.99),
    bytes: records.reduce((total, record) => total + record.bytes, 0),
    statuses,
    errors: records.filter(
      ({ status }) => status !== (mode === "conditional" ? 304 : 200),
    ).length,
  };
}
const total = summarize(all);
console.log(
  JSON.stringify(
    {
      mode,
      rate,
      seconds,
      elapsedSeconds: Number(elapsed.toFixed(2)),
      skipped,
      throughput: Number((all.length / elapsed).toFixed(2)),
      ...total,
      byPath: Object.fromEntries(
        Array.from(samples, ([path, values]) => [path, summarize(values)]),
      ),
    },
    null,
    2,
  ),
);
if (total.errors || skipped) process.exitCode = 1;
