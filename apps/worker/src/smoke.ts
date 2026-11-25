import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readWorkerConfig } from "@endercharts/config";
import { Queue } from "bullmq";
import {
  createCommandRedis,
  log,
  smokeJobName,
  smokeQueueName,
  type SmokeJobData,
  type SmokeJobResult,
} from "./queue.js";

async function runSmoke(): Promise<void> {
  const config = readWorkerConfig(process.env);
  const connection = createCommandRedis(config.queue.url);
  const queue = new Queue<SmokeJobData, SmokeJobResult, typeof smokeJobName>(
    smokeQueueName,
    {
      connection,
      prefix: config.queue.prefix,
    },
  );
  const abort = new AbortController();
  const deadline = setTimeout(() => {
    connection.disconnect();
    abort.abort();
  }, 10_000);
  const jobId = randomUUID();
  const retention = { age: 60, count: 100 };
  queue.on("error", () => log("error", "smoke_queue_error"));

  try {
    if (connection.status !== "ready") {
      await once(connection, "ready", { signal: abort.signal });
    }

    const job = await queue.add(
      smokeJobName,
      { schemaVersion: 1 },
      { jobId, removeOnComplete: retention, removeOnFail: retention },
    );

    while (!abort.signal.aborted) {
      const state = await job.getState();
      if (state === "failed") throw new Error("Smoke job failed");

      if (state === "completed") {
        const completed = await queue.getJob(jobId);
        if (completed?.returnvalue.status !== "ok") {
          throw new Error("Unexpected smoke job result");
        }
        await completed.remove();
        log("info", "smoke_job_completed");
        return;
      }

      await delay(100, undefined, { signal: abort.signal });
    }

    throw new Error("Smoke job timed out");
  } finally {
    clearTimeout(deadline);
    connection.disconnect();
    await queue.close();
  }
}

void runSmoke().catch(() => {
  log("error", "smoke_job_failed");
  process.exitCode = 1;
});
