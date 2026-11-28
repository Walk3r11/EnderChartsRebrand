import { createHash } from "node:crypto";

import {
  appendObservationInTransaction,
  selectObservationInTransaction,
  type AppendObservationInput,
  type Prisma,
} from "@endercharts/database";
import { parseStreamCount } from "@endercharts/validation";
import { z } from "zod";

export const chartDate = z.iso
  .date()
  .refine((value) => !value.startsWith("0000"));
export const platform = z.enum(["SPOTIFY", "SOUNDCLOUD"]);
export const externalId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9:._-]+$/);
const timestamp = z.iso
  .datetime()
  .refine(
    (value) =>
      !value.startsWith("0000") &&
      /T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value),
  );
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]+$/u);
export const digestText = z
  .string()
  .length(64)
  .regex(/^[a-f0-9]+$/);
export const observationFields = {
  chartDate,
  observedAt: timestamp,
  effectiveAt: timestamp.optional(),
  count: z
    .string()
    .min(1)
    .max(19)
    .refine((count) => {
      try {
        parseStreamCount(count);
        return true;
      } catch {
        return false;
      }
    }),
  seriesKey: text(128),
  authorizationId: z.uuid().nullish(),
  evidenceRef: text(256),
};
export const manualInput = z.strictObject({
  ...observationFields,
  recordingId: z.uuid(),
  replace: z.boolean().optional(),
});
export const manualConfirmation = manualInput.extend({
  previewKey: digestText,
  reason: text(2048),
});
export const csvObservation = z.strictObject({
  ...observationFields,
  platform,
  externalId,
});

type Dataset = "fixture" | "authorized";
type ReadDatabase = Pick<Prisma.TransactionClient, "$queryRaw">;
type IntakeOptions = { fixtureCollection?: boolean };
type ObservationFields = z.output<z.ZodObject<typeof observationFields>>;
export type IntakeInput =
  z.output<typeof manualInput> | z.output<typeof csvObservation>;
export type Candidate = { row: number; input: IntakeInput };
export type IntakeStatus =
  | "baseline"
  | "verified"
  | "gap"
  | "regression"
  | "duplicate"
  | "conflict"
  | "invalid";
export type Warning = { code: string; message: string };
type Prior = { chartDate: string; count: string; seriesKey: string };
type ObservationRow = {
  row: number;
  recordingId: string | null;
  boundaryId: string | null;
  openingBoundaryId: string | null;
  cutoffAt: string | null;
  windowEndAt: string | null;
  withinWindow: boolean;
  enrolled: boolean;
  baseline: boolean;
  validAuthorization: boolean;
  mayPublish: boolean;
  slotId: string | null;
  currentDecisionId: string | null;
  currentObservationId: string | null;
  sameObservation: boolean;
  previousId: string | null;
  previousBoundaryId: string | null;
  previousChartDate: string | null;
  previousCount: string | null;
  previousSeries: string | null;
  nextId: string | null;
  nextCount: string | null;
  nextSeries: string | null;
};
type Review = {
  status: IntakeStatus;
  canConfirm: boolean;
  warnings: Warning[];
  dailyDelta: string | null;
};
type Decision = {
  previous: Prior | null;
  version: ObservationRow;
  review: Review;
};
export type IntakePlan = Candidate &
  Decision & {
    previewKey: string;
  };

export function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function effectiveAt(input: ObservationFields): string {
  return input.effectiveAt ?? input.observedAt;
}

function dayBefore(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export function normalize(input: IntakeInput): IntakeInput {
  const shared = {
    chartDate: input.chartDate,
    observedAt: new Date(input.observedAt).toISOString(),
    effectiveAt: new Date(effectiveAt(input)).toISOString(),
    count: input.count,
    seriesKey: input.seriesKey,
    authorizationId: input.authorizationId?.toLowerCase() ?? null,
    evidenceRef: input.evidenceRef,
  };
  return "recordingId" in input
    ? {
        ...shared,
        recordingId: input.recordingId.toLowerCase(),
        replace: input.replace ?? false,
      }
    : { ...shared, platform: input.platform, externalId: input.externalId };
}

async function observations(
  database: ReadDatabase,
  dataset: Dataset,
  candidates: Candidate[],
  fixtureCollection: boolean,
): Promise<ObservationRow[]> {
  if (!candidates.length) return [];
  const keys = candidates.map(({ row, input }) => ({
    row_number: row,
    chart_date: input.chartDate,
    recording_id: "recordingId" in input ? input.recordingId : null,
    platform: "platform" in input ? input.platform.toLowerCase() : null,
    external_id: "externalId" in input ? input.externalId : null,
    authorization_id: input.authorizationId ?? null,
    effective_at: effectiveAt(input),
    observed_at: input.observedAt,
    cumulative_count: input.count,
    series_key: input.seriesKey,
    evidence_ref: input.evidenceRef,
  }));
  return database.$queryRaw<ObservationRow[]>`
    SELECT input.row_number AS row, recording.id AS "recordingId", closing.id AS "boundaryId",
      opening.id AS "openingBoundaryId",
      to_char(closing.cutoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "cutoffAt",
      to_char(closing.window_end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "windowEndAt",
      COALESCE(input.effective_at >= closing.cutoff_at AND input.effective_at < closing.window_end_at, false) AS "withinWindow",
      (assignment.id IS NOT NULL) AS enrolled,
      COALESCE(assignment.effective_from = period.chart_date OR
        prior_period.methodology_version_id <> period.methodology_version_id, false) AS baseline,
      (grant_version.id IS NOT NULL) AS "validAuthorization",
      COALESCE(grant_version.may_publish, false) AS "mayPublish",
      current_slot.id AS "slotId", current_head.id AS "currentDecisionId",
      current_head.observation_id AS "currentObservationId",
      COALESCE(existing.count = input.cumulative_count AND existing.series_key = input.series_key
        AND existing.observed_at = input.observed_at AND existing.effective_at = input.effective_at
        AND existing.source = CASE WHEN ${dataset} = 'fixture' THEN 'fixture' ELSE 'manual' END
        AND existing.authorization_id IS NOT DISTINCT FROM
          CASE WHEN ${fixtureCollection} THEN NULL ELSE input.authorization_id END
        AND existing.evidence_ref = input.evidence_ref, false) AS "sameObservation",
      prior.observation_id AS "previousId", prior.boundary_id AS "previousBoundaryId",
      prior.chart_date AS "previousChartDate", prior.count AS "previousCount", prior.series_key AS "previousSeries",
      later.id AS "nextId", later.count::text AS "nextCount", later.series_key AS "nextSeries"
    FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS input(
      row_number integer, chart_date date, recording_id uuid, platform streaming_platform, external_id text,
      authorization_id uuid, effective_at timestamptz, observed_at timestamptz,
      cumulative_count bigint, series_key text, evidence_ref text
    )
    LEFT JOIN chart_definitions chart ON chart.key = 'ender-hot-100'
    LEFT JOIN tracking_periods period ON (period.calendar_id, period.chart_date) = (chart.calendar_id, input.chart_date)
    LEFT JOIN methodology_versions policy ON policy.id = period.methodology_version_id AND policy.approved_at IS NOT NULL
    LEFT JOIN tracking_periods prior_period ON (prior_period.calendar_id, prior_period.chart_date) = (period.calendar_id, period.chart_date - 1)
    LEFT JOIN tracking_boundaries opening ON opening.id = period.opening_boundary_id AND policy.id IS NOT NULL
    LEFT JOIN tracking_boundaries closing ON closing.id = period.closing_boundary_id AND policy.id IS NOT NULL
    LEFT JOIN platform_recordings recording ON recording.id = input.recording_id OR
      (recording.platform, recording.external_id) = (input.platform, input.external_id)
    LEFT JOIN LATERAL (
      SELECT mapping.id, mapping.effective_from
      FROM track_recording_assignments mapping
      JOIN tracks track ON track.id = mapping.track_id
      WHERE mapping.recording_id = recording.id AND mapping.is_primary
        AND mapping.effective_from <= input.chart_date
        AND (mapping.effective_until IS NULL OR input.chart_date < mapping.effective_until)
        AND (track.archived_at IS NULL OR track.archived_at >= closing.cutoff_at)
        AND (recording.archived_at IS NULL OR recording.archived_at >= closing.cutoff_at)
      LIMIT 1
    ) assignment ON true
    LEFT JOIN source_authorization_versions grant_version ON grant_version.id = input.authorization_id
      AND grant_version.recording_id = recording.id AND grant_version.series_key = input.series_key
      AND grant_version.source = 'manual' AND grant_version.valid_from <= input.effective_at
      AND (grant_version.valid_until IS NULL OR
        (input.effective_at < grant_version.valid_until AND statement_timestamp() < grant_version.valid_until))
      AND NOT EXISTS (SELECT 1 FROM collection_source_revocations revoked
        WHERE revoked.authorization_id = grant_version.id)
    LEFT JOIN snapshot_slots current_slot ON (current_slot.recording_id, current_slot.boundary_id) = (recording.id, closing.id)
    LEFT JOIN LATERAL (
      SELECT id, observation_id FROM snapshot_decisions
      WHERE slot_id = current_slot.id ORDER BY sequence DESC LIMIT 1
    ) current_head ON true
    LEFT JOIN stream_snapshots existing ON existing.id = current_head.observation_id
    LEFT JOIN LATERAL (
      SELECT snapshot.id AS observation_id, boundary.id AS boundary_id,
        to_char(boundary.boundary_date - 1, 'YYYY-MM-DD') AS chart_date,
        snapshot.count::text, snapshot.series_key
      FROM snapshot_slots slot
      JOIN tracking_boundaries boundary ON boundary.id = slot.boundary_id
      CROSS JOIN LATERAL (
        SELECT observation_id FROM snapshot_decisions
        WHERE slot_id = slot.id ORDER BY sequence DESC LIMIT 1
      ) head
      JOIN stream_snapshots snapshot ON snapshot.id = head.observation_id AND snapshot.validation_status = 'valid'
      LEFT JOIN source_authorization_versions rights ON rights.id = snapshot.authorization_id AND rights.may_publish
      WHERE slot.recording_id = recording.id AND boundary.calendar_id = period.calendar_id
        AND boundary.boundary_date <= opening.boundary_date
        AND ((${dataset} = 'fixture' AND snapshot.source = 'fixture') OR
          (${dataset} = 'authorized' AND snapshot.source <> 'fixture' AND rights.id IS NOT NULL))
      ORDER BY boundary.boundary_date DESC
      LIMIT 1
    ) prior ON true
    LEFT JOIN tracking_periods next_period ON (next_period.calendar_id, next_period.chart_date) =
      (period.calendar_id, period.chart_date + 1) AND next_period.methodology_version_id = period.methodology_version_id
    LEFT JOIN LATERAL (
      SELECT snapshot.id, snapshot.count, snapshot.series_key
      FROM snapshot_slots slot
      CROSS JOIN LATERAL (
        SELECT observation_id FROM snapshot_decisions
        WHERE slot_id = slot.id ORDER BY sequence DESC LIMIT 1
      ) head
      JOIN stream_snapshots snapshot ON snapshot.id = head.observation_id AND snapshot.validation_status = 'valid'
      LEFT JOIN source_authorization_versions rights ON rights.id = snapshot.authorization_id AND rights.may_publish
      WHERE (slot.recording_id, slot.boundary_id) = (recording.id, next_period.closing_boundary_id)
        AND ((${dataset} = 'fixture' AND snapshot.source = 'fixture') OR
          (${dataset} = 'authorized' AND snapshot.source <> 'fixture' AND rights.id IS NOT NULL))
      LIMIT 1
    ) later ON true
  `;
}

function issue(
  status: IntakeStatus,
  code: string,
  message: string,
  canConfirm = false,
): Review {
  return {
    status,
    warnings: [{ code, message }],
    dailyDelta: null,
    canConfirm,
  };
}

function reviewObservation(
  input: IntakeInput,
  version: ObservationRow,
  previous: Prior | null,
  adjacent: boolean,
  dataset: Dataset,
  { fixtureCollection }: IntakeOptions,
): Review {
  if (!version.recordingId)
    return issue(
      "invalid",
      "unknown_recording",
      "No platform recording matches the submitted identifier.",
    );
  if (!version.cutoffAt || !version.windowEndAt)
    return issue(
      "invalid",
      "unregistered_date",
      "Register this chart date before entering a count.",
    );
  if (!version.enrolled)
    return issue(
      "invalid",
      "inactive_recording",
      "This recording is outside its primary tracking assignment for the chart date.",
    );

  const observed = new Date(input.observedAt).valueOf();
  const effective = new Date(effectiveAt(input)).valueOf();
  if (observed > Date.now() || effective > observed)
    return issue(
      "invalid",
      "invalid_timestamp",
      "Both timestamps must be in the past, with the effective time at or before the observation time.",
    );
  if (!version.withinWindow)
    return issue(
      "invalid",
      "outside_window",
      "The effective time falls outside the registered collection window.",
    );
  if (
    dataset === "fixture" && !fixtureCollection
      ? input.authorizationId != null
      : !version.validAuthorization
  )
    return issue(
      "invalid",
      "invalid_authorization",
      dataset === "fixture" && !fixtureCollection
        ? "Fictional observations use no source authorization ID."
        : "Choose a valid manual-rights record for this recording, time and counter series.",
    );
  if (version.sameObservation)
    return issue(
      "duplicate",
      "duplicate_observation",
      "The same observation is already selected.",
    );

  const replace = "replace" in input && input.replace === true;
  if (version.currentDecisionId && !replace)
    return issue(
      "conflict",
      "existing_selection",
      "This date already has a decision. Review it before recording a replacement.",
    );
  if (!version.currentDecisionId && replace)
    return issue(
      "conflict",
      "missing_selection",
      "There is no selection decision to replace.",
    );
  if ((dataset === "authorized" || fixtureCollection) && !version.mayPublish)
    return issue(
      "gap",
      "private_rights",
      "This evidence may be retained privately. It cannot supply a public chart metric.",
      !fixtureCollection,
    );

  const count = parseStreamCount(input.count);
  if (
    version.nextCount !== null &&
    version.nextSeries === input.seriesKey &&
    parseStreamCount(version.nextCount) < count
  )
    return issue(
      "regression",
      "next_day_regression",
      "This reading is greater than the next comparable day's accepted count. Record it for review without selecting it.",
      true,
    );
  if (version.baseline || previous === null)
    return issue(
      "baseline",
      "baseline",
      "This reading establishes a cumulative baseline. There is no daily gain to calculate.",
      true,
    );
  if (!adjacent)
    return issue(
      "gap",
      "missing_previous",
      "The immediately preceding chart day has no accepted count. The daily gain stays unavailable.",
      true,
    );
  if (previous.seriesKey !== input.seriesKey)
    return issue(
      "gap",
      "incompatible_series",
      "The preceding reading describes a different counter series. The daily gain stays unavailable.",
      true,
    );
  const delta = count - parseStreamCount(previous.count);
  if (delta < 0n)
    return issue(
      "regression",
      "negative_delta",
      "The current count is below the prior comparable value. Record it for review without selecting it.",
      true,
    );
  return {
    status: "verified",
    canConfirm: true,
    dailyDelta: delta.toString(),
    warnings: [],
  };
}

function priorObservation(version: ObservationRow): Prior | null {
  const { previousChartDate, previousCount, previousSeries } = version;
  return previousChartDate && previousCount !== null && previousSeries
    ? {
        chartDate: previousChartDate,
        count: previousCount,
        seriesKey: previousSeries,
      }
    : null;
}

export async function buildPlans(
  database: ReadDatabase,
  dataset: Dataset,
  actorId: string,
  candidates: Candidate[],
  options: IntakeOptions = {},
): Promise<IntakePlan[]> {
  const normalized = candidates.map(({ row, input }) => ({
    row,
    input: normalize(input),
  }));
  const versions = new Map(
    (
      await observations(
        database,
        dataset,
        normalized,
        options.fixtureCollection === true,
      )
    ).map((version) => [version.row, version]),
  );
  const staged = new Map<string, IntakePlan>();
  const seen = new Map<string, IntakePlan>();
  return normalized
    .sort(
      (left, right) =>
        left.input.chartDate.localeCompare(right.input.chartDate) ||
        left.row - right.row,
    )
    .map(({ row, input }) => {
      const version = versions.get(row);
      if (!version) throw new Error("An intake plan could not be evaluated.");
      const previousDate = dayBefore(input.chartDate);
      const slotKey = `${version.recordingId}:${input.chartDate}`;
      const recorded = priorObservation(version);
      const lastStaged = staged.get(version.recordingId ?? "");
      const preceding =
        lastStaged &&
        lastStaged.input.chartDate < input.chartDate &&
        (!recorded || lastStaged.input.chartDate >= recorded.chartDate)
          ? lastStaged
          : undefined;
      const competing = seen.get(slotKey);
      const previous = preceding
        ? {
            chartDate: preceding.input.chartDate,
            count: preceding.input.count,
            seriesKey: preceding.input.seriesKey,
          }
        : recorded;
      const adjacent = preceding
        ? preceding.input.chartDate === previousDate
        : version.previousBoundaryId !== null &&
          version.previousBoundaryId === version.openingBoundaryId;
      const review = competing
        ? hash(JSON.stringify(competing.input)) === hash(JSON.stringify(input))
          ? issue(
              "duplicate",
              "duplicate_row",
              "This CSV repeats an identical observation for the recording and date.",
            )
          : issue(
              "conflict",
              "conflicting_rows",
              "Multiple rows submit different evidence for the same recording and date.",
            )
        : reviewObservation(
            input,
            version,
            previous,
            adjacent,
            dataset,
            options,
          );
      const plan = {
        row,
        input,
        version,
        review,
        previous,
        previewKey: hash(
          JSON.stringify({
            actorId,
            dataset,
            input,
            version,
            predecessor: preceding?.previewKey,
            competing: competing?.previewKey,
            status: review.status,
            dailyDelta: review.dailyDelta,
          }),
        ),
      };
      if (version.recordingId && !competing) seen.set(slotKey, plan);
      if (
        version.recordingId &&
        review.canConfirm &&
        review.status !== "regression" &&
        (dataset === "fixture" || version.mayPublish)
      )
        staged.set(version.recordingId, plan);
      return plan;
    })
    .sort((left, right) => left.row - right.row);
}

export function manualResult(plan: IntakePlan) {
  return {
    ...plan.review,
    previous: plan.previous,
    previewKey: plan.previewKey,
    cutoffAt: plan.version.cutoffAt,
    windowEndAt: plan.version.windowEndAt,
    slotId: plan.version.slotId,
    currentDecisionId: plan.version.currentDecisionId,
    currentObservationId: plan.version.currentObservationId,
  };
}

/** The caller holds the chart input lock and checked authorization before planning. */
export async function recordIntakeObservation(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">,
  dataset: Dataset,
  actorId: string,
  plan: IntakePlan,
  sourceKey: string,
  reason: string,
  quarantine = false,
) {
  const { input, version, review } = plan;
  if (!version.recordingId || !version.boundaryId || !review.canConfirm) {
    throw new Error("The intake plan cannot be recorded.");
  }
  const observedAt = new Date(input.observedAt);
  const effective = new Date(effectiveAt(input));
  const quarantined = quarantine || review.status === "regression";
  const write: AppendObservationInput = {
    recordingId: version.recordingId,
    boundaryId: version.boundaryId,
    source: dataset === "fixture" ? "fixture" : "manual",
    sourceKey,
    count: parseStreamCount(input.count),
    seriesKey: input.seriesKey,
    observedAt,
    effectiveAt: effective,
    timeBasis:
      effective.valueOf() === observedAt.valueOf()
        ? "observed"
        : "source_as_of",
    validationStatus: quarantined ? "invalid" : "valid",
    actor: actorId,
    evidenceRef: input.evidenceRef,
    // Fictional source permissions are retained on the collection job.
    authorizationId:
      dataset === "fixture" ? null : (input.authorizationId ?? null),
  };
  const observation = await appendObservationInTransaction(tx, write);
  const decision = quarantined
    ? null
    : await selectObservationInTransaction(tx, {
        slotId: observation.slotId,
        observationId: observation.id,
        expectedDecisionId: version.currentDecisionId,
        actor: actorId,
        reason,
      });
  return {
    id: observation.id,
    slotId: observation.slotId,
    decisionId: decision?.id ?? null,
    status: quarantined ? ("quarantined" as const) : ("selected" as const),
    replayed: observation.replayed,
  };
}
