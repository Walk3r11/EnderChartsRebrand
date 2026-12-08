import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  bounds,
  createMonitor,
  parseApi,
  parseEvidence,
  parseWorker,
} from "./model.mjs";
import {
  config,
  createSampler,
  createStalenessCheck,
  dashboardServer,
  readBackup,
} from "./server.mjs";

const start = Date.UTC(2026, 11, 1, 12);
const healthy = { web: true, api: true, worker: true };
const settings = config({});

function datum(uptimeSeconds, count, failures = 0, bucket = 4) {
  const latency = (n) =>
    bounds.concat(0).map((_, index) => (index === bucket ? n : 0));
  return {
    uptimeSeconds,
    residentBytes: 64 * 1024 ** 2,
    latencyBoundsMs: bounds,
    requests: [
      {
        method: "GET",
        route: "fictional ignored route",
        statusClass: 2,
        count: count - failures,
        latencyBuckets: latency(count - failures),
      },
      { statusClass: 5, count: failures, latencyBuckets: latency(failures) },
    ],
    artworkStorage: { availableBytes: 8 * 1024 ** 3 },
  };
}

test("computes intervals, detects only sustained SLO breaches and ignores restart deltas", () => {
  const monitor = createMonitor(settings);
  const sample = (minute, api, health = healthy) => {
    const at = start + minute * 30_000;
    const worker = parseWorker({
      redisConnected: true,
      processorRunning: true,
    });
    monitor.push({ at, health, api: parseApi(api), worker, backup: null });
    return monitor.status(at);
  };

  assert.equal(sample(0, datum(300, 180, 0, 6)).api.interval, null);
  const firstBreach = sample(1, datum(330, 210, 3, 6), {
    ...healthy,
    worker: false,
  });
  assert.equal(firstBreach.api.interval.requests, 30);
  assert.deepEqual(
    firstBreach.alerts.map(({ id }) => id),
    [],
  );
  const secondBreach = sample(2, datum(360, 240, 6, 6), {
    ...healthy,
    worker: false,
  });
  assert.equal(secondBreach.api.interval.p95Ms, 500);
  assert.equal(secondBreach.api.interval.errorRate, 0.1);
  assert.deepEqual(
    secondBreach.alerts.map(({ id }) => id),
    ["service-unavailable", "api-errors", "api-latency"],
  );
  const restart = sample(3, datum(4, 25));
  assert.equal(restart.api.interval, null);
  assert.equal(restart.services.worker, true);
  assert.equal(
    restart.alerts.some(({ id }) => id === "service-unavailable"),
    false,
  );
  assert.equal(monitor.status(start + 300_000).alerts[0].id, "monitor-stale");
});

test("drops malformed counters, tracks backup age and retains only one hour of probes", () => {
  const broken = datum(42, 48);
  broken.requests[0].latencyBuckets[0] = 900;
  assert.equal(parseApi(broken), null);
  assert.equal(parseWorker({ redisConnected: "true" }), null);
  const monitor = createMonitor({ ...settings, backupRequired: true });
  for (let index = 0; index < 130; ++index) {
    const at = start + index * 30_000;
    monitor.push({
      at,
      health: healthy,
      api: null,
      worker: null,
      backup: parseEvidence(
        {
          version: 1,
          snapshotAt: new Date(start - 27 * 3600_000).toISOString(),
          verifiedAt: new Date(start).toISOString(),
        },
        at,
      ),
    });
  }
  const data = monitor.status(start + 129 * 30_000);
  assert.equal(data.availability.probes, 121);
  assert.equal(data.availability.sampled, 1);
  assert.equal(data.api, null);
  assert.ok(data.alerts.some(({ id }) => id === "backup-freshness"));
  assert.equal(
    parseEvidence(
      { version: 1, snapshotAt: "remote", verifiedAt: "unsafe" },
      start,
    ),
    null,
  );
  assert.throws(
    () => config({ MONITOR_INTERVAL_SECONDS: "0" }),
    /Invalid MONITOR_INTERVAL_SECONDS/,
  );
});

test("sampler uses only fixed internal routes, bounds bodies and logs alert changes", async () => {
  const visited = [];
  const events = [];
  const monitor = createMonitor(settings);
  let time = start;
  let outage = true;
  let excessiveMetrics = true;
  const sample = createSampler({
    monitor,
    now: () => time,
    emit: (line) => events.push(JSON.parse(line)),
    backup: async () => null,
    fetchImpl: async (target, options) => {
      visited.push(target);
      assert.equal(options.redirect, "error");
      assert.deepEqual(options.headers, { accept: "application/json" });
      if (target.endsWith("api:3001/health/metrics")) {
        return new globalThis.Response(
          excessiveMetrics
            ? "x".repeat(513 * 1024)
            : JSON.stringify(datum(100, 25)),
        );
      }
      if (target.endsWith("/health/metrics")) {
        return new globalThis.Response(
          JSON.stringify({
            redisConnected: true,
            processorRunning: true,
            collection: {
              queueCounts: { wait: 0, delayed: 0, active: 0 },
            },
          }),
        );
      }
      return new globalThis.Response("{}", {
        status: outage && target.includes("worker") ? 503 : 200,
      });
    },
  });
  assert.equal((await sample()).api, null);
  time += 30_000;
  assert.equal((await sample()).alerts.length, 2);
  outage = false;
  excessiveMetrics = false;
  time += 30_000;
  assert.equal((await sample()).alerts.length, 0);
  assert.equal(
    events.filter(({ event }) => event === "alert_opened").length,
    2,
  );
  assert.equal(
    events.filter(({ event }) => event === "alert_resolved").length,
    2,
  );
  assert.equal(new Set(visited).size, 5);
  assert.ok(events.every((entry) => Object.keys(entry).length === 5));
});

test("the independent watchdog reports missing and recovered samples with no dashboard reads", () => {
  const monitor = createMonitor({ ...settings, startedAt: start });
  let time = start;
  const entries = [];
  const tick = createStalenessCheck({
    monitor,
    now: () => time,
    emit: (line) => entries.push(JSON.parse(line)),
  });
  tick();
  time += 91_000;
  tick();
  tick();
  assert.deepEqual(
    entries.map(({ event, alert }) => [event, alert]),
    [["alert_opened", "monitor-stale"]],
  );
  assert.equal(entries[0].at, new Date(time).toISOString());
  monitor.push({
    at: time,
    health: healthy,
    api: null,
    worker: null,
    backup: null,
  });
  tick();
  tick();
  assert.deepEqual(
    entries.map(({ event, alert }) => [event, alert]),
    [
      ["alert_opened", "monitor-stale"],
      ["alert_resolved", "monitor-stale"],
    ],
  );
});

test("loopback dashboard responds with secure headers and rejects other hosts and origins", async (t) => {
  const monitor = createMonitor(settings);
  const server = dashboardServer(monitor.status, settings.portForHostHeader);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const host = `127.0.0.1:${settings.portForHostHeader}`;
  const request = (path, headers = { host }) =>
    new Promise((resolve, reject) => {
      get(base + path, { headers }, (response) => {
        response.setEncoding("utf8");
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.once("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body,
          }),
        );
        response.once("error", reject);
      }).once("error", reject);
    });
  const html = await request("/");
  assert.equal(html.status, 200);
  assert.equal(html.headers["cache-control"], "no-store");
  assert.equal(html.headers["x-robots-tag"], "noindex, nofollow");
  assert.match(
    html.headers["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  assert.match(html.body, /<h1>Operations<\/h1>/);
  const status = await request("/status.json");
  assert.equal(JSON.parse(status.body).services.api, null);
  assert.equal(
    (await request("/", { host: "preview.example.test" })).status,
    403,
  );
  assert.equal(
    (
      await request("/status.json", {
        host,
        origin: "https://other.example.test",
      })
    ).status,
    403,
  );
  assert.equal((await request("/missing")).status, 404);
});

test("verified backup receipt contains only dates and is never replaced by a failed verification", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "endercharts-monitor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const archive = join(directory, "archive");
  const evidence = join(directory, "evidence");
  await mkdir(archive);
  await mkdir(evidence);
  const dump = join(archive, "postgres.dump");
  const tar = join(archive, "artwork.tar");
  await writeFile(dump, "fictional package solely for checksum testing");
  execFileSync("tar", ["-cf", tar, "-T", "/dev/null"]);
  const hash = async (path) =>
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  await writeFile(
    join(archive, "manifest.json"),
    JSON.stringify({
      version: 2,
      snapshot: {
        systemId: "12345678901234",
        takenAt: "2026-01-01T10:00:00.000Z",
      },
      assetIds: [],
      sha256: {
        "postgres.dump": await hash(dump),
        "artwork.tar": await hash(tar),
      },
    }),
  );
  const record = (target) =>
    spawnSync(process.execPath, [
      fileURLToPath(new URL("./record-backup.mjs", import.meta.url)),
      archive,
      target,
    ]);
  assert.equal(record(evidence).status, 0);
  const path = join(evidence, "backup.json");
  const receipt = await readBackup(path);
  assert.deepEqual(Object.keys(receipt).sort(), [
    "snapshotAt",
    "verifiedAt",
    "version",
  ]);
  assert.equal(receipt.snapshotAt, "2026-01-01T10:00:00.000Z");
  assert.equal(record(directory).status, 1);
  await writeFile(dump, "changed fictional package");
  assert.equal(record(evidence).status, 1);
  assert.deepEqual(await readBackup(path), receipt);
  const link = join(evidence, "link.json");
  await symlink(path, link);
  assert.equal(await readBackup(link), null);
});
