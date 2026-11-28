import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { createDatabase } from "@endercharts/database";
import { createCollectionProcessor } from "../dist/collection-processor.js";

const clock = () => new Date(process.env.PHASE7_INTERRUPT_CLOCK);
const db = createDatabase({
  url: process.env.PHASE7_WORKER_TEST_URL,
  maxConnections: 2,
  connectionTimeoutMs: 3000,
  statementTimeoutMs: 6000,
});
try {
  const processJob = createCollectionProcessor({
    db,
    fixture: true,
    clock,
    provider: {
      key: "fixture",
      async collect() {
        process.send("lease committed");
        // Keep the process alive while the parent interrupts it.
        await delay(15_000);
        return { status: "temporary_failure" };
      },
    },
  });
  await processJob({
    version: 1,
    jobId: process.env.PHASE7_INTERRUPT_JOB,
    attempt: 0,
  });
} finally {
  await db.$disconnect();
}
