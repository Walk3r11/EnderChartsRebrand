import type { Prisma } from "@endercharts/database";
import {
  fixtureMetricVersion,
  fixtureSourceVersion,
  inCollectionWindow,
  type CollectionSuccess,
} from "@endercharts/streaming-providers";
import {
  buildPlans,
  manualInput,
  recordIntakeObservation,
} from "@endercharts/streaming-providers/intake";

type CollectionIntake = {
  id: string;
  recordingId: string;
  authorizationId: string;
  seriesKey: string;
  boundaryId: string;
  chartDate: string;
  windowOpensAt: Date;
  windowClosesAt: Date;
};

type IntakeResult = {
  observationId: string | null;
  status: "successful" | "review" | "failed" | "expired";
  failureCode?: string;
};

/** Call under the Phase 3 chart inputs lock, in the job completion transaction. */
export async function ingestCollectionObservation(
  tx: Prisma.TransactionClient,
  job: CollectionIntake,
  outcome: CollectionSuccess,
): Promise<IntakeResult> {
  if (
    !inCollectionWindow(
      outcome.observedAt,
      job.windowOpensAt,
      job.windowClosesAt,
    ) ||
    !inCollectionWindow(
      outcome.effectiveAt,
      job.windowOpensAt,
      job.windowClosesAt,
    )
  ) {
    return {
      observationId: null,
      status: "expired",
      failureCode: "window_expired",
    };
  }

  if (
    job.seriesKey !== fixtureMetricVersion ||
    outcome.metricVersion !== fixtureMetricVersion ||
    outcome.sourceVersion !== fixtureSourceVersion
  ) {
    return {
      observationId: null,
      status: "review",
      failureCode: "incompatible_series",
    };
  }

  const evidence = manualInput.safeParse({
    chartDate: job.chartDate,
    recordingId: job.recordingId,
    authorizationId: job.authorizationId,
    evidenceRef: outcome.evidenceRef,
    seriesKey: job.seriesKey,
    count: outcome.count,
    observedAt: outcome.observedAt.toISOString(),
    effectiveAt: outcome.effectiveAt.toISOString(),
  });
  if (!evidence.success) {
    return {
      observationId: null,
      status: "review",
      failureCode: "invalid_response",
    };
  }

  const [access] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT starts_with(current_database(), 'endercharts_fixture_') AND EXISTS (
      SELECT 1 FROM source_authorization_versions grant_version
      WHERE grant_version.id = ${job.authorizationId}::uuid
        AND grant_version.recording_id = ${job.recordingId}::uuid
        AND grant_version.source = 'manual' AND grant_version.series_key = ${job.seriesKey}
        AND grant_version.may_publish
        AND grant_version.valid_from <= statement_timestamp()
        AND grant_version.valid_from <= ${evidence.data.effectiveAt}::timestamptz
        AND (grant_version.valid_until IS NULL OR (
          ${evidence.data.observedAt}::timestamptz < grant_version.valid_until
          AND statement_timestamp() < grant_version.valid_until
        ))
        AND NOT EXISTS (
          SELECT 1 FROM collection_source_revocations revocation
          WHERE revocation.authorization_id = grant_version.id
        )
    ) AS allowed
  `;
  if (!access?.allowed) {
    return {
      observationId: null,
      status: "failed",
      failureCode: "permission_denied",
    };
  }

  const actor = "collection-worker";
  const [plan] = await buildPlans(
    tx,
    "fixture",
    actor,
    [{ row: 1, input: evidence.data }],
    {
      fixtureCollection: true,
    },
  );
  if (
    !plan ||
    plan.version.boundaryId !== job.boundaryId ||
    plan.version.recordingId !== job.recordingId
  ) {
    return {
      observationId: null,
      status: "review",
      failureCode: "collection_scope_changed",
    };
  }

  if (!plan.review.canConfirm) {
    return {
      observationId: null,
      status: "review",
      failureCode: plan.review.warnings[0]?.code ?? "intake_rejected",
    };
  }

  const incompatible = plan.review.warnings.some(
    ({ code }) => code === "incompatible_series",
  );
  const result = await recordIntakeObservation(
    tx,
    "fixture",
    actor,
    plan,
    `collection:${job.id}`,
    "Automated verified collection",
    incompatible,
  );
  return result.status === "selected"
    ? { observationId: result.id, status: "successful" }
    : {
        observationId: result.id,
        status: "review",
        failureCode: plan.review.warnings[0]?.code ?? "intake_quarantined",
      };
}
