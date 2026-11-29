import { randomUUID } from "node:crypto";
import type { DatabaseClient, Prisma } from "@endercharts/database";
import {
  isFixtureArtistEnrollment,
  type CatalogueProvider,
} from "@endercharts/streaming-providers";
import {
  type DiscoveryEnrollment,
  materializeFixtureCatalogue,
} from "./catalogue-materialize.js";
import { CatalogueConflict } from "./catalogue-plan.js";
import { log } from "./queue.js";

const fixtureDatabasePrefix = "endercharts_fixture_collection_phase71_";
const maximumBatchSize = 2;
const leaseDurationMs = 90_000;
const discoveryIntervalMs = 60 * 60_000;
const discoveryRetryMs = 15 * 60_000;

export async function fixtureCatalogueDiscoveryAvailable(db: DatabaseClient) {
  const [status] = await db.$queryRaw<
    { dedicated: boolean; permitted: boolean | null }[]
  >`
    SELECT starts_with(current_database(), ${fixtureDatabasePrefix}) AS dedicated,
      current_setting('TimeZone') = 'UTC'
      AND has_table_privilege(to_regclass('public.catalogue_enrollments'), 'SELECT')
      AND has_column_privilege(to_regclass('public.catalogue_enrollments'), 'discovery_lease_token', 'UPDATE')
      AND has_function_privilege(to_regprocedure('public.approve_phase71_fixture_recording(uuid,uuid)'), 'EXECUTE')
      AND NOT has_any_column_privilege(current_user, 'public.source_authorization_versions', 'INSERT,UPDATE')
      AND NOT has_table_privilege(current_user, 'public.source_authorization_versions', 'DELETE') AS permitted
  `;
  if (!status?.dedicated) return false;
  if (!status.permitted)
    throw new Error("Fixture catalogue worker role not permitted");
  return true;
}

type Claim = DiscoveryEnrollment & { leaseToken: string; expiresAt: Date };

async function claimEnrollment(db: DatabaseClient, now: Date) {
  const token = randomUUID();
  const at = now.toISOString();
  const expiry = new Date(now.valueOf() + leaseDurationMs).toISOString();
  const [claim] = await db.$queryRaw<Claim[]>`
    WITH due AS (
      SELECT id
      FROM public.catalogue_enrollments
      WHERE starts_with(current_database(), ${fixtureDatabasePrefix})
        AND status IN ('scheduled', 'active')
        AND next_discovery_at <= ${at}::timestamptz
        AND (discovery_lease_expires_at IS NULL OR discovery_lease_expires_at <= ${at}::timestamptz)
      ORDER BY next_discovery_at, id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.catalogue_enrollments e
    SET discovery_lease_token = ${token}::uuid, discovery_lease_expires_at = ${expiry}::timestamptz,
      updated_at = ${at}::timestamptz
    FROM due
    WHERE e.id = due.id
    RETURNING e.id, e.artist_id AS "artistId", upper(e.platform::text) AS platform,
      e.external_id AS "externalId", e.canonical_url AS "canonicalUrl",
      e.discovery_lease_token AS "leaseToken", e.discovery_lease_expires_at AS "expiresAt"
  `;
  return claim;
}

async function finalizeClaim(
  db: Prisma.TransactionClient,
  claim: Claim,
  result: "active" | "review" | "retry" | "blocked",
  now: Date,
  issue: string | null,
) {
  const observed = now.toISOString();
  const next =
    result === "active" || result === "retry"
      ? new Date(
          now.valueOf() +
            (result === "active" ? discoveryIntervalMs : discoveryRetryMs),
        ).toISOString()
      : null;
  return db.$executeRaw`
    UPDATE public.catalogue_enrollments
    SET discovery_lease_token = NULL, discovery_lease_expires_at = NULL,
      next_discovery_at = ${next}::timestamptz, updated_at = ${observed}::timestamptz,
      status = CASE WHEN ${result} = 'retry' THEN status ELSE ${result} END,
      issue = ${issue},
      last_discovered_at = CASE WHEN ${result} = 'active'
        THEN ${observed}::timestamptz ELSE last_discovered_at END
    WHERE id = ${claim.id}::uuid AND discovery_lease_token = ${claim.leaseToken}::uuid
      AND discovery_lease_expires_at > ${observed}::timestamptz
      AND status IN ('scheduled', 'active')
  `;
}

/** Run bounded fixture discovery through the existing worker process. */
export async function discoverDueCatalogue(
  db: DatabaseClient,
  at: Date,
  options: {
    provider: CatalogueProvider;
    signal: AbortSignal;
    now?: () => Date;
  },
) {
  if (!(await fixtureCatalogueDiscoveryAvailable(db))) return;
  const clock = options.now ?? (() => at);
  for (
    let index = 0;
    index < maximumBatchSize && !options.signal.aborted;
    index++
  ) {
    const claim = await claimEnrollment(db, clock());
    if (!claim) break;
    if (!isFixtureArtistEnrollment(claim)) {
      await finalizeClaim(
        db,
        claim,
        "blocked",
        clock(),
        "fixture_source_unavailable",
      );
      continue;
    }
    try {
      const catalogue = await options.provider.discover({
        artist: {
          platform: claim.platform,
          externalId: claim.externalId,
          canonicalUrl: claim.canonicalUrl,
        },
        at: clock(),
        signal: AbortSignal.any([options.signal, AbortSignal.timeout(8_000)]),
      });
      if (options.signal.aborted) break;
      await db.$transaction(
        async (tx) => {
          // Use the same lock as roster capture and the chart input writer.
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(524530003::bigint)`;
          const now = clock();
          if (options.signal.aborted || claim.expiresAt <= now) return;
          const [current] = await tx.$queryRaw<{ valid: boolean }[]>`
          SELECT TRUE AS valid FROM public.catalogue_enrollments
          WHERE id = ${claim.id}::uuid AND discovery_lease_token = ${claim.leaseToken}::uuid
            AND discovery_lease_expires_at > ${now.toISOString()}::timestamptz
            AND status IN ('scheduled', 'active')
          FOR UPDATE
        `;
          if (!current?.valid) return;
          await materializeFixtureCatalogue(tx, claim, catalogue, now);
          if (
            options.signal.aborted ||
            !(await finalizeClaim(tx, claim, "active", clock(), null))
          )
            throw new Error("Catalogue discovery lease ended");
        },
        { timeout: 15_000 },
      );
    } catch (error) {
      if (options.signal.aborted) break;
      const conflict = error instanceof CatalogueConflict;
      const issue = conflict ? error.issue : "discovery_unavailable";
      await finalizeClaim(
        db,
        claim,
        conflict ? "review" : "retry",
        clock(),
        issue,
      );
      log(conflict ? "info" : "error", "catalogue_discovery_exception", {
        enrollmentId: claim.id,
        issue,
      });
    }
  }
}
