import type { DatabaseOptions } from "@endercharts/database";
import { createDatabase } from "@endercharts/database";
import {
  createFixtureCatalogueProvider,
  createFixtureProvider,
  type CatalogueProvider,
} from "@endercharts/streaming-providers";
import { Queue, UnrecoverableError, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  discoverDueCatalogue,
  fixtureCatalogueDiscoveryAvailable,
} from "./catalogue-discovery.js";
import {
  collectionJobName,
  collectionQueue,
  dispatchCollectionOutbox,
  dispatchPublicationOutbox,
  reconcileDeliveries,
} from "./collection-outbox.js";
import {
  createCollectionProcessor,
  isCollectionMessage,
  recoverInterruptedJobs,
} from "./collection-processor.js";
import { prepareClosedRuns, scheduleRuns } from "./collection-scheduler.js";
import { createCommandRedis, log } from "./queue.js";

export function startCollectionRuntime(config: {
  database: DatabaseOptions;
  fixture: boolean;
  queue: { url: string; prefix: string };
  concurrency: number;
}) {
  const db = createDatabase(config.database);
  const connection = new Redis(config.queue.url, {
    maxRetriesPerRequest: null,
  });
  const commands = createCommandRedis(config.queue.url);
  const queue = new Queue(collectionQueue, {
    connection: commands,
    prefix: config.queue.prefix,
  });
  const control = new AbortController();
  const clock = () => new Date();
  const processJob = createCollectionProcessor({
    db,
    fixture: config.fixture,
    clock,
    signal: control.signal,
    ...(config.fixture
      ? { provider: createFixtureProvider({ now: clock }) }
      : {}),
  });
  const worker = new Worker(
    collectionQueue,
    async ({ name, data }) => {
      if (name !== collectionJobName || !isCollectionMessage(data))
        throw new UnrecoverableError("Invalid collection job");
      if (!permitted || control.signal.aborted) return;
      await processJob(data);
      log("info", "collection_delivery_processed", {
        jobId: data.jobId,
        attempt: data.attempt,
      });
    },
    {
      connection,
      concurrency: config.concurrency,
      prefix: config.queue.prefix,
      autorun: false,
    },
  );
  let permitted = false;
  let catalogueProvider: CatalogueProvider | undefined;
  let lastDatabaseCheck = 0;
  let pending: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sampledAt = 0;
  let sampledQueue: Promise<Record<string, number> | null> | undefined;
  let failedTicks = 0;

  const reportTransportError = () => log("error", "collection_transport_error");
  commands.on("error", reportTransportError);
  connection.on("error", reportTransportError);
  queue.on("error", reportTransportError);
  worker.on("error", reportTransportError);
  worker.on("failed", (job) => {
    const data: unknown = job?.data;
    log(
      "error",
      "collection_delivery_failed",
      isCollectionMessage(data)
        ? { jobId: data.jobId, attempt: data.attempt }
        : undefined,
    );
  });

  async function verifyRole() {
    const [state] = await db.$queryRaw<{ allowed: boolean }[]>`
      SELECT starts_with(current_database(), 'endercharts_fixture_') = ${config.fixture}
        AND to_regclass('endercharts_restore_hold.pending') IS NULL
        AND current_setting('TimeZone') = 'UTC'
        AND has_table_privilege(current_user, 'public.collection_jobs', 'SELECT')
        AND has_column_privilege(current_user, 'public.collection_jobs', 'status', 'UPDATE')
        AND NOT has_any_column_privilege(current_user, 'public.chart_publications', 'INSERT,UPDATE')
        AND NOT has_any_column_privilege(current_user, 'public.chart_publication_heads', 'INSERT,UPDATE')
        AND NOT has_table_privilege(current_user, 'public.chart_publications', 'DELETE')
        AND NOT has_table_privilege(current_user, 'public.chart_publication_heads', 'DELETE')
        AND NOT has_any_column_privilege(current_user, 'public.source_authorization_versions', 'INSERT,UPDATE')
        AND NOT has_table_privilege(current_user, 'public.source_authorization_versions', 'DELETE')
        AS allowed
    `;
    if (!state?.allowed)
      throw new Error("Worker database role or dataset is not permitted");
  }

  async function tick() {
    if (!permitted) {
      await verifyRole();
      if (config.fixture && (await fixtureCatalogueDiscoveryAvailable(db))) {
        const newReleaseDate = process.env.PHASE71_FIXTURE_RELEASE_DATE;
        catalogueProvider = createFixtureCatalogueProvider(
          newReleaseDate ? { newReleaseDate } : {},
        );
      }
      if (control.signal.aborted) return;
      permitted = true;
      void worker.run().catch(() => log("error", "collection_processor_error"));
    }
    const now = clock();
    await recoverInterruptedJobs({ db, clock });
    if (catalogueProvider) {
      await discoverDueCatalogue(db, now, {
        provider: catalogueProvider,
        signal: control.signal,
        now: clock,
      });
    }
    await scheduleRuns(db, now, config.fixture);
    await prepareClosedRuns(db, now);
    await reconcileDeliveries(db, now);
    await dispatchPublicationOutbox(db, now);
    lastDatabaseCheck = Date.now();
    if (commands.status !== "ready") return;
    await dispatchCollectionOutbox(db, now, async (data) => {
      await queue.add(collectionJobName, data, {
        jobId: `${data.jobId}-${data.attempt}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      });
    });
  }

  function poll() {
    if (control.signal.aborted) return;
    pending = tick()
      .catch(() => {
        failedTicks++;
        log("error", "collection_tick_failed");
      })
      .finally(() => {
        if (!control.signal.aborted) timer = setTimeout(poll, 1_000);
      });
  }
  poll();
  return {
    isReady: () =>
      permitted &&
      Date.now() - lastDatabaseCheck < 15_000 &&
      worker.isRunning() &&
      connection.status === "ready" &&
      commands.status === "ready",
    async metrics() {
      if (commands.status !== "ready") sampledQueue = undefined;
      else if (!sampledQueue || Date.now() - sampledAt >= 30_000) {
        sampledAt = Date.now();
        sampledQueue = queue
          .getJobCounts("wait", "active", "delayed")
          .catch(() => null);
      }
      return {
        lastDatabaseSuccessAgeMs: lastDatabaseCheck
          ? Date.now() - lastDatabaseCheck
          : null,
        failedTicks,
        queueCounts: (await sampledQueue) ?? null,
      };
    },
    async close() {
      control.abort();
      clearTimeout(timer);
      await Promise.allSettled([worker.close(), pending]);
      await Promise.allSettled([queue.close(), db.$disconnect()]);
      connection.disconnect();
      commands.disconnect();
    },
  };
}
