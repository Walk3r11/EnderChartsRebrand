import { readWorkerConfig } from "@endercharts/config";
import { Worker, type RedisClient } from "bullmq";
import { Redis } from "ioredis";
import { startCollectionRuntime } from "./collection-runtime.js";
import { createHealthServer, createReadinessCheck } from "./health.js";
import {
  createCommandRedis,
  log,
  processSmokeJob,
  smokeQueueName,
  type SmokeJobResult,
} from "./queue.js";

function start(): void {
  const config = readWorkerConfig(process.env);
  const workerRedis = new Redis(config.queue.url, {
    maxRetriesPerRequest: null,
  });
  const probeRedis = createCommandRedis(config.queue.url);
  const worker = new Worker<unknown, SmokeJobResult>(
    smokeQueueName,
    processSmokeJob,
    {
      autorun: false,
      connection: workerRedis,
      concurrency: config.concurrency,
      prefix: config.queue.prefix,
    },
  );
  const collection = config.collection
    ? startCollectionRuntime({
        ...config.collection,
        queue: config.queue,
        concurrency: config.concurrency,
      })
    : null;
  let stopping = false;
  let processorListening = false;
  let blockingRedis: RedisClient | undefined;
  const isReady = createReadinessCheck(
    () =>
      !stopping &&
      processorListening &&
      worker.isRunning() &&
      workerRedis.status === "ready" &&
      blockingRedis?.status === "ready" &&
      probeRedis.status === "ready" &&
      (collection?.isReady() ?? true),
    async () => {
      try {
        return await probeRedis.ping();
      } catch (error) {
        // Drop an unresponsive probe socket so timed-out pings cannot queue on it.
        if (!stopping && probeRedis.status === "ready")
          probeRedis.disconnect(true);
        throw error;
      }
    },
  );
  const server = createHealthServer(
    () => !stopping,
    isReady,
    async () => ({
      uptimeSeconds: process.uptime(),
      residentBytes: process.memoryUsage.rss(),
      redisConnected: probeRedis.status === "ready",
      processorRunning: processorListening && worker.isRunning(),
      collection: (await collection?.metrics()) ?? null,
    }),
  );

  function stop(exitCode: number): void {
    if (stopping) return;

    stopping = true;
    process.exitCode = exitCode;
    log("info", "shutdown_started");

    const deadline = setTimeout(() => {
      workerRedis.disconnect();
      probeRedis.disconnect();
      server.closeAllConnections();
      log("error", "shutdown_timed_out");
      process.exit(1);
    }, config.shutdownTimeoutMs);
    deadline.unref();

    const closeServer = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    void Promise.allSettled([
      closeServer,
      worker.close(),
      collection?.close(),
    ]).then((results) => {
      workerRedis.disconnect();
      probeRedis.disconnect();
      clearTimeout(deadline);

      if (results.some((result) => result.status === "rejected")) {
        process.exitCode = 1;
        log("error", "shutdown_failed");
        return;
      }

      log("info", "shutdown_completed");
    });
  }

  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));
  probeRedis.on("error", () => log("error", "readiness_redis_error"));
  const markProcessorListening = () => {
    processorListening = true;
  };
  worker.once("active", markProcessorListening);
  worker.once("drained", markProcessorListening);
  worker.on("error", () => log("error", "worker_error"));
  worker.on("failed", () => log("error", "worker_job_failed"));
  server.on("error", () => {
    log("error", "health_server_error");
    stop(1);
  });

  void worker.waitUntilReady().then(
    (client) => {
      blockingRedis = client;
    },
    () => {
      if (!stopping) {
        log("error", "worker_connection_failed");
        stop(1);
      }
    },
  );
  void worker.run().catch(() => {
    if (!stopping) {
      log("error", "worker_run_failed");
      stop(1);
    }
  });

  server.listen(config.port, config.host, () =>
    log("info", "health_server_listening"),
  );
}

try {
  start();
} catch {
  log("error", "worker_startup_failed");
  process.exitCode = 1;
}
