import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createServer } from "node:http";
import { setInterval, setTimeout } from "node:timers";
import { pathToFileURL } from "node:url";
import {
  createMonitor,
  parseApi,
  parseEvidence,
  parseWorker,
} from "./model.mjs";
import { dashboard } from "./view.mjs";

const targets = {
  web: "http://web:3000/health/live",
  api: "http://api:3001/health/ready",
  worker: "http://worker:3002/health/ready",
  apiMetrics: "http://api:3001/health/metrics",
  workerMetrics: "http://worker:3002/health/metrics",
};
const metricsLimit = 512 * 1024;
const receiptLimit = 4096;

function setting(raw, name, fallback, min, max) {
  if (raw[name] === undefined || raw[name] === "") return fallback;
  const value = Number(raw[name]);
  if (
    !/^\d+$/.test(raw[name]) ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

export function config(env) {
  const port = setting(env, "MONITOR_PORT", 3190, 1024, 65535);
  return {
    bind: env.MONITOR_CONTAINER === "1" ? "0.0.0.0" : "127.0.0.1",
    port: env.MONITOR_CONTAINER === "1" ? 3100 : port,
    portForHostHeader: port,
    intervalSeconds: setting(env, "MONITOR_INTERVAL_SECONDS", 30, 15, 300),
    backupRequired: setting(env, "MONITOR_BACKUP_REQUIRED", 0, 0, 1) === 1,
    backupMaxHours: setting(env, "MONITOR_BACKUP_MAX_HOURS", 26, 1, 720),
    queueLimit: setting(env, "MONITOR_QUEUE_LIMIT", 50, 1, 100000),
    diskMinBytes: setting(
      env,
      "MONITOR_DISK_MIN_BYTES",
      1073741824,
      1,
      Number.MAX_SAFE_INTEGER,
    ),
  };
}

async function boundedJson(response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > metricsLimit) return null;
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function readBackup(file = "/evidence/backup.json") {
  try {
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size === 0 || info.size > receiptLimit)
        return null;
      const { buffer, bytesRead } = await handle.read(
        Buffer.alloc(receiptLimit + 1),
        0,
        receiptLimit + 1,
        0,
      );
      if (bytesRead > receiptLimit || bytesRead !== info.size) return null;
      return JSON.parse(buffer.toString("utf8", 0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

function logTransition(emit, event, { id, severity }, at) {
  emit(
    JSON.stringify({
      at: new Date(at).toISOString(),
      service: "monitor",
      event,
      alert: id,
      severity,
    }),
  );
}

export function createStalenessCheck({
  monitor,
  now = Date.now,
  emit = console.log,
}) {
  let previous;
  return () => {
    const at = now();
    const current = monitor
      .status(at)
      .alerts.find(({ id }) => id === "monitor-stale");
    if (current && !previous) logTransition(emit, "alert_opened", current, at);
    if (previous && !current)
      logTransition(emit, "alert_resolved", previous, at);
    previous = current;
  };
}

export function createSampler({
  monitor,
  fetchImpl = fetch,
  backup = readBackup,
  now = Date.now,
  emit = console.log,
}) {
  let priorAlerts = new Map();
  const request = (url) =>
    fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(2500),
      headers: { accept: "application/json" },
    });
  const healthy = async (url) => {
    try {
      const response = await request(url);
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  };
  const metrics = async (url) => {
    try {
      return await boundedJson(await request(url));
    } catch {
      return null;
    }
  };

  return async () => {
    const [web, api, worker, apiMetrics, workerMetrics, receipt] =
      await Promise.all([
        healthy(targets.web),
        healthy(targets.api),
        healthy(targets.worker),
        metrics(targets.apiMetrics),
        metrics(targets.workerMetrics),
        backup().catch(() => null),
      ]);
    const at = now();
    monitor.push({
      at,
      health: { web, api, worker },
      api: parseApi(apiMetrics),
      worker: parseWorker(workerMetrics),
      backup: parseEvidence(receipt, at),
    });
    const status = monitor.status(at);
    const active = new Map(
      status.alerts
        .filter(({ id }) => id !== "monitor-stale")
        .map((alert) => [alert.id, alert]),
    );
    for (const [id, alert] of active) {
      if (!priorAlerts.has(id)) logTransition(emit, "alert_opened", alert, at);
    }
    for (const [id, alert] of priorAlerts) {
      if (!active.has(id)) logTransition(emit, "alert_resolved", alert, at);
    }
    priorAlerts = active;
    return status;
  };
}

export function dashboardServer(read, port) {
  const allowedHost = `127.0.0.1:${port}`;
  return createServer(
    {
      headersTimeout: 5000,
      requestTimeout: 5000,
      maxHeaderSize: 8192,
    },
    (incoming, outgoing) => {
      const headers = {
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "x-robots-tag": "noindex, nofollow",
      };
      const local =
        incoming.headers.host === allowedHost &&
        (!incoming.headers.origin ||
          incoming.headers.origin === `http://${allowedHost}`) &&
        !["cross-site", "same-site"].includes(
          incoming.headers["sec-fetch-site"],
        );
      if (!local || !["GET", "HEAD"].includes(incoming.method)) {
        outgoing.writeHead(local ? 405 : 403, headers).end();
        return;
      }
      if (incoming.url === "/health/live") {
        outgoing
          .writeHead(200, {
            ...headers,
            "content-type": "application/json; charset=utf-8",
          })
          .end(
            incoming.method === "HEAD"
              ? undefined
              : JSON.stringify({ status: "ok" }),
          );
        return;
      }
      if (incoming.url === "/" || incoming.url === "/status.json") {
        const json = incoming.url === "/status.json";
        const snapshot = read();
        outgoing
          .writeHead(200, {
            ...headers,
            "content-type": json
              ? "application/json; charset=utf-8"
              : "text/html; charset=utf-8",
          })
          .end(
            incoming.method === "HEAD"
              ? undefined
              : json
                ? JSON.stringify(snapshot)
                : dashboard(snapshot),
          );
        return;
      }
      outgoing.writeHead(404, headers).end();
    },
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const settings = config(process.env);
  const monitor = createMonitor(settings);
  const sample = createSampler({ monitor });
  const checkStaleness = createStalenessCheck({ monitor });
  const watchdog = setInterval(
    checkStaleness,
    settings.intervalSeconds * 1000,
  ).unref();
  const server = dashboardServer(monitor.status, settings.portForHostHeader);
  let done = false;
  let timer;
  async function poll() {
    try {
      await sample();
    } catch {
      console.error(
        JSON.stringify({ service: "monitor", event: "sample_failed" }),
      );
    } finally {
      if (!done)
        timer = setTimeout(poll, settings.intervalSeconds * 1000).unref();
    }
  }
  server.listen(settings.port, settings.bind, () => void poll());
  process.once("SIGTERM", () => {
    done = true;
    if (timer) timer[Symbol.dispose]();
    watchdog[Symbol.dispose]();
    server.close();
  });
}
