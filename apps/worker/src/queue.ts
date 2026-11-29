import { UnrecoverableError } from "bullmq";
import { Redis } from "ioredis";

export const smokeQueueName = "worker-health";
export const smokeJobName = "smoke";

export type SmokeJobData = { schemaVersion: 1 };
export type SmokeJobResult = { status: "ok" };

export function processSmokeJob(job: {
  name: string;
  data: unknown;
}): Promise<SmokeJobResult> {
  const { name, data } = job;

  if (
    name !== smokeJobName ||
    typeof data !== "object" ||
    data === null ||
    !("schemaVersion" in data) ||
    data.schemaVersion !== 1 ||
    Object.keys(data).length !== 1
  ) {
    return Promise.reject(new UnrecoverableError("Unsupported worker job"));
  }

  return Promise.resolve({ status: "ok" });
}

export function createCommandRedis(url: string): Redis {
  return new Redis(url, {
    autoResendUnfulfilledCommands: false,
    commandTimeout: 750,
    connectTimeout: 1_000,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
  });
}

export function log(
  level: "info" | "error",
  event: string,
  correlation?:
    | { jobId: string; attempt: number }
    | { enrollmentId: string; issue: string },
): void {
  const output = level === "error" ? process.stderr : process.stdout;
  output.write(
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      service: "worker",
      event,
      ...correlation,
    }) + "\n",
  );
}
