import { statfs } from "node:fs/promises";
import type { FastifyInstance } from "fastify";

const latencyBoundsMs = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

type RouteMetrics = {
  method: string;
  route: string;
  statusClass: number;
  count: number;
  latencyMs: number;
  latencyBuckets: number[];
};

export function registerHttpMetrics(
  server: FastifyInstance,
  { artworkRoot, logFailures }: { artworkRoot?: string; logFailures: boolean },
) {
  const routes = new Map<string, RouteMetrics>();
  const reportedFailureAt = new Map<string, number>();
  let storageSample: Promise<{ availableBytes: number } | null> | undefined;
  let sampleAt = 0;

  async function storage() {
    if (!artworkRoot) return null;
    if (!storageSample || Date.now() - sampleAt >= 60_000) {
      sampleAt = Date.now();
      storageSample = statfs(artworkRoot)
        .then((stat) => ({ availableBytes: stat.bavail * stat.bsize }))
        .catch(() => null);
    }
    return storageSample;
  }

  server.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions.url ?? "unmatched";
    if (route.startsWith("/health/")) return;
    const method = /^(GET|HEAD|POST|PATCH|PUT|DELETE|OPTIONS)$/.test(
      request.method,
    )
      ? request.method
      : "other";
    const statusClass = Math.trunc(reply.statusCode / 100);
    const key = `${method} ${route} ${statusClass}`;
    let counters = routes.get(key);
    if (!counters) {
      counters = {
        method,
        route,
        statusClass,
        count: 0,
        latencyMs: 0,
        latencyBuckets: Array<number>(latencyBoundsMs.length + 1).fill(0),
      };
      routes.set(key, counters);
    }
    counters.count++;
    counters.latencyMs += reply.elapsedTime;
    const bucket = latencyBoundsMs.findIndex((ms) => reply.elapsedTime <= ms);
    const index = bucket < 0 ? latencyBoundsMs.length : bucket;
    counters.latencyBuckets[index] = (counters.latencyBuckets[index] ?? 0) + 1;

    const now = Date.now();
    if (
      logFailures &&
      (statusClass >= 5 ||
        (route.startsWith("/api/auth/") &&
          [401, 403, 429].includes(reply.statusCode))) &&
      now - (reportedFailureAt.get(key) ?? 0) >= 60_000
    ) {
      reportedFailureAt.set(key, now);
      console.warn(
        JSON.stringify({
          time: new Date(now).toISOString(),
          service: "api",
          level: statusClass >= 5 ? "error" : "warn",
          event:
            statusClass >= 5 ? "request_failed" : "authentication_rejected",
          method,
          route,
          status: reply.statusCode,
        }),
      );
    }
  });

  server.get("/health/metrics", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    const cpu = process.cpuUsage();
    return {
      uptimeSeconds: process.uptime(),
      residentBytes: process.memoryUsage.rss(),
      cpuMicroseconds: cpu.user + cpu.system,
      latencyBoundsMs,
      requests: Array.from(routes.values()),
      artworkStorage: await storage(),
    };
  });
}
