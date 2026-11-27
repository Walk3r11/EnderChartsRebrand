import type { DatabaseClient, TransactionAccessCheck } from "./index.js";

type ObservationSource = "spotify" | "soundcloud" | "manual" | "fixture";
type ObservationTimeBasis = "observed" | "source_as_of";
type ObservationStatus = "valid" | "invalid" | "stale" | "unavailable";

export interface AppendObservationInput {
  recordingId: string;
  boundaryId: string;
  source: ObservationSource;
  sourceKey: string;
  count: bigint | null;
  seriesKey: string;
  observedAt: Date;
  effectiveAt: Date;
  timeBasis: ObservationTimeBasis;
  validationStatus: ObservationStatus;
  actor: string;
  evidenceRef: string;
  authorizationId: string | null;
}

export interface AppendObservationResult {
  id: string;
  slotId: string;
  replayed: boolean;
}

export interface SelectObservationInput {
  slotId: string;
  observationId: string | null;
  expectedDecisionId: string | null;
  actor: string;
  reason: string;
}

export interface ObservationDecision {
  id: string;
  slotId: string;
  sequence: number;
  observationId: string | null;
}

interface CurrentDecision extends ObservationDecision {
  previousDecisionId: string | null;
  actor: string;
  reason: string;
}

type ObservationTransaction = Pick<DatabaseClient, "$queryRaw" | "$executeRaw">;

export async function appendObservation(
  database: DatabaseClient,
  input: AppendObservationInput,
  checkAccess?: TransactionAccessCheck,
): Promise<AppendObservationResult> {
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
    await checkAccess?.(tx);
    return appendObservationInTransaction(tx, input);
  });
}

/** The caller holds the chart input lock and has checked access in this transaction. */
export async function appendObservationInTransaction(
  tx: ObservationTransaction,
  input: AppendObservationInput,
): Promise<AppendObservationResult> {
  // Preserve the instant in raw queries regardless of the server's time zone.
  const observedAt = input.observedAt.toISOString();
  const effectiveAt = input.effectiveAt.toISOString();
  const [existing] = await tx.$queryRaw<
    { id: string; slotId: string; matches: boolean }[]
  >`
    SELECT observation.id, observation.slot_id AS "slotId",
      slot.recording_id = ${input.recordingId}::uuid AND slot.boundary_id = ${input.boundaryId}::uuid
        AND (observation.count IS NOT DISTINCT FROM ${input.count}::bigint)
        AND observation.series_key = ${input.seriesKey}
        AND observation.observed_at = ${observedAt}::timestamptz
        AND observation.effective_at = ${effectiveAt}::timestamptz
        AND observation.time_basis = ${input.timeBasis}
        AND observation.validation_status = ${input.validationStatus}
        AND observation.actor = ${input.actor}
        AND observation.evidence_ref = ${input.evidenceRef}
        AND (observation.authorization_id IS NOT DISTINCT FROM ${input.authorizationId}::uuid)
        AS matches
    FROM public.stream_snapshots observation
    JOIN public.snapshot_slots slot ON slot.id = observation.slot_id
    WHERE observation.source = ${input.source} AND observation.source_key = ${input.sourceKey}
  `;

  if (existing) {
    if (!existing.matches) {
      throw new Error(
        "Observation source key is already associated with different input",
      );
    }
    return { id: existing.id, slotId: existing.slotId, replayed: true };
  }

  await tx.$executeRaw`
    INSERT INTO public.snapshot_slots (recording_id, boundary_id)
    VALUES (${input.recordingId}::uuid, ${input.boundaryId}::uuid)
    ON CONFLICT (recording_id, boundary_id) DO NOTHING
  `;

  const [created] = await tx.$queryRaw<{ id: string; slotId: string }[]>`
    INSERT INTO public.stream_snapshots (
      slot_id, source, source_key, count, series_key, observed_at, effective_at,
      time_basis, ingested_at, validation_status, actor, evidence_ref, authorization_id
    )
    SELECT id, ${input.source}, ${input.sourceKey}, ${input.count}::bigint, ${input.seriesKey},
      ${observedAt}::timestamptz, ${effectiveAt}::timestamptz, ${input.timeBasis}, clock_timestamp(),
      ${input.validationStatus}, ${input.actor}, ${input.evidenceRef}, ${input.authorizationId}::uuid
    FROM public.snapshot_slots
    WHERE recording_id = ${input.recordingId}::uuid AND boundary_id = ${input.boundaryId}::uuid
    RETURNING id, slot_id AS "slotId"
  `;

  if (!created) {
    throw new Error("Observation slot could not be resolved");
  }
  return { ...created, replayed: false };
}

export async function selectObservation(
  database: DatabaseClient,
  input: SelectObservationInput,
  checkAccess?: TransactionAccessCheck,
): Promise<ObservationDecision> {
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
    await checkAccess?.(tx);
    return selectObservationInTransaction(tx, input);
  });
}

/** The caller holds the chart input lock and has checked access in this transaction. */
export async function selectObservationInTransaction(
  tx: ObservationTransaction,
  input: SelectObservationInput,
): Promise<ObservationDecision> {
  const [current] = await tx.$queryRaw<CurrentDecision[]>`
    SELECT id, slot_id AS "slotId", sequence, observation_id AS "observationId",
      previous_decision_id AS "previousDecisionId", actor, reason
    FROM public.snapshot_decisions
    WHERE slot_id = ${input.slotId}::uuid
    ORDER BY sequence DESC
    LIMIT 1
  `;

  if (
    current?.previousDecisionId === input.expectedDecisionId &&
    current.observationId === input.observationId &&
    current.actor === input.actor &&
    current.reason === input.reason
  ) {
    return {
      id: current.id,
      slotId: current.slotId,
      sequence: current.sequence,
      observationId: current.observationId,
    };
  }

  if ((current?.id ?? null) !== input.expectedDecisionId) {
    throw new Error("Observation decision head has changed");
  }

  const [decision] = await tx.$queryRaw<ObservationDecision[]>`
    INSERT INTO public.snapshot_decisions (
      slot_id, sequence, observation_id, previous_decision_id, actor, reason
    ) VALUES (
      ${input.slotId}::uuid, ${(current?.sequence ?? 0) + 1}::integer, ${input.observationId}::uuid,
      ${input.expectedDecisionId}::uuid, ${input.actor}, ${input.reason}
    )
    RETURNING id, slot_id AS "slotId", sequence, observation_id AS "observationId"
  `;

  if (!decision) {
    throw new Error("Observation decision was not created");
  }
  return decision;
}
