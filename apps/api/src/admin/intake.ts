import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  appendObservationInTransaction,
  selectObservationInTransaction,
  type AppendObservationInput,
} from "@endercharts/database";
import { parseStreamCount } from "@endercharts/validation";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import {
  API_CONTEXT,
  audit,
  mutate,
  page,
  pageQuery,
  parse,
  type ApiContext,
  type ApiTransaction,
} from "../context.js";
import { ApiJsonBody, ApiOffsetPage } from "../openapi.js";
import {
  maximumImportBytes,
  observationColumns,
  readCsv,
  reportRow,
  summarize,
  type ImportRow,
} from "./intake-csv.js";
import {
  buildPlans,
  chartDate,
  csvObservation,
  digestText,
  effectiveAt,
  hash,
  manualConfirmation,
  manualInput,
  manualResult,
  normalize,
  type IntakePlan,
} from "./intake-preview.js";

const optionsQuery = pageQuery.extend({
  chartDate: chartDate.optional(),
  q: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^%_\\]*$/u)
    .optional(),
});
const dryRunInput = z.strictObject({
  csv: z.string().min(1).max(maximumImportBytes),
  requestKey: z.uuid().optional(),
});
const commitInput = z.strictObject({ confirmed: z.literal(true) });
const storedRow = z.strictObject({
  input: csvObservation,
  previewKey: digestText,
});

type OptionRow = {
  id: string;
  platform: "SPOTIFY" | "SOUNDCLOUD";
  externalId: string;
  trackId: string;
  title: string;
  authorizations: { id: string; seriesKey: string }[];
};
type Batch = {
  id: string;
  status: "invalid" | "ready" | "committed";
  summary: ReturnType<typeof summarize>;
  result: CommitResult | null;
  createdAt: string;
  committedAt: string | null;
};
type CommitResult = {
  id: string;
  status: "committed";
  imported: number;
  duplicates: number;
  replayed: boolean;
};
type Confirmation = {
  id: string;
  slotId: string;
  decisionId: string | null;
  status: "selected" | "quarantined";
  replayed: boolean;
};
type Receipt = Omit<Confirmation, "replayed"> & { payloadDigest: string };

async function importReport(
  tx: Pick<ApiTransaction, "$queryRaw">,
  batch: Batch,
) {
  const rows = await tx.$queryRaw<{ report: ImportRow }[]>`
    SELECT report FROM stream_import_rows WHERE batch_id = ${batch.id}::uuid ORDER BY row_number
  `;
  return { ...batch, rows: rows.map(({ report }) => report) };
}

async function recordObservation(
  tx: ApiTransaction,
  context: ApiContext,
  actorId: string,
  plan: IntakePlan,
  sourceKey: string,
  reason: string,
): Promise<Confirmation> {
  const { input, version, review } = plan;
  if (!version.recordingId || !version.boundaryId || !review.canConfirm)
    throw new UnprocessableEntityException();

  const observedAt = new Date(input.observedAt);
  const effective = new Date(effectiveAt(input));
  const quarantined = review.status === "regression";
  const write: AppendObservationInput = {
    recordingId: version.recordingId,
    boundaryId: version.boundaryId,
    source: context.dataset === "fixture" ? "fixture" : "manual",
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
    authorizationId: input.authorizationId ?? null,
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
    status: quarantined ? "quarantined" : "selected",
    replayed: observation.replayed,
  };
}

@ApiTags("Administration: streaming intake")
@ApiCookieAuth()
@Controller("api/v1/admin/intake")
export class IntakeController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get("options")
  @ApiOffsetPage()
  @ApiQuery({
    name: "q",
    required: false,
    schema: { type: "string", maxLength: 100 },
  })
  @ApiQuery({
    name: "chartDate",
    required: false,
    schema: { type: "string", format: "date" },
  })
  async options(@Req() request: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(request, "observations.read");
    const {
      q = "",
      chartDate: date = null,
      limit = 20,
      offset = 0,
    } = parse(optionsQuery, query);
    const { database, dataset } = this.context;
    const [recordings, dates] = await Promise.all([
      database.$queryRaw<OptionRow[]>`
        WITH requested AS (
          SELECT boundary.cutoff_at, boundary.window_end_at
          FROM chart_definitions definition
          JOIN tracking_periods period ON (period.calendar_id, period.chart_date) = (definition.calendar_id, ${date}::date)
          JOIN tracking_boundaries boundary ON boundary.id = period.closing_boundary_id
          WHERE definition.key = 'ender-hot-100'
        )
        SELECT recording.id, upper(recording.platform::text) AS platform,
          recording.external_id AS "externalId", track.id AS "trackId", track.title,
          COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', rights.id, 'seriesKey', rights.series_key)
              ORDER BY rights.valid_from DESC, rights.id)
            FROM (
              SELECT id, series_key, valid_from
              FROM source_authorization_versions rights
              WHERE ${dataset} = 'authorized' AND rights.recording_id = recording.id AND rights.source = 'manual'
                AND (rights.valid_until IS NULL OR statement_timestamp() < rights.valid_until)
                AND (requested.window_end_at IS NULL OR rights.valid_from < requested.window_end_at)
              ORDER BY rights.valid_from DESC, rights.id
              LIMIT 25
            ) rights
          ), '[]'::jsonb) AS authorizations
        FROM platform_recordings recording
        JOIN track_recording_assignments mapping ON mapping.recording_id = recording.id AND mapping.is_primary
        JOIN tracks track ON track.id = mapping.track_id
        LEFT JOIN requested ON true
        WHERE mapping.effective_from <= COALESCE(${date}::date, timezone('UTC', statement_timestamp())::date)
          AND (mapping.effective_until IS NULL OR mapping.effective_until > COALESCE(${date}::date, timezone('UTC', statement_timestamp())::date))
          AND (track.archived_at IS NULL OR track.archived_at >= requested.cutoff_at)
          AND (recording.archived_at IS NULL OR recording.archived_at >= requested.cutoff_at)
          AND (${q} = '' OR track.title ILIKE '%' || ${q} || '%' OR recording.external_id ILIKE '%' || ${q} || '%')
        ORDER BY track.title, recording.platform, recording.id
        LIMIT ${limit + 1} OFFSET ${offset}
      `,
      database.$queryRaw<{ date: string }[]>`
        SELECT to_char(period.chart_date, 'YYYY-MM-DD') AS date
        FROM tracking_periods period
        JOIN chart_definitions definition ON definition.calendar_id = period.calendar_id AND definition.key = 'ender-hot-100'
        ORDER BY period.chart_date DESC LIMIT 60
      `,
    ]);
    const results = page(recordings, limit, offset);
    return {
      dataset,
      dates: dates.map(({ date }) => date),
      recordings: results.items,
      nextOffset: results.nextOffset,
    };
  }

  @Post("preview")
  @HttpCode(200)
  @ApiJsonBody(manualInput)
  async preview(@Req() request: FastifyRequest, @Body() body: unknown) {
    const input = parse(manualInput, body);
    const actor = await this.context.authorize(
      request,
      input.replace ? "observations.correct" : "observations.write",
    );
    const [plan] = await buildPlans(
      this.context.database,
      this.context.dataset,
      actor.id,
      [{ row: 1, input }],
    );
    if (!plan)
      throw new Error("The requested observation could not be evaluated.");
    return manualResult(plan);
  }

  @Post("confirm")
  @ApiJsonBody(manualConfirmation)
  async confirm(@Req() request: FastifyRequest, @Body() body: unknown) {
    const { previewKey, reason, ...input } = parse(manualConfirmation, body);
    const payloadDigest = hash(JSON.stringify([normalize(input), reason]));
    const sourceKey = `admin-manual:${previewKey}`;
    return mutate(
      this.context,
      request,
      input.replace ? "observations.correct" : "observations.write",
      async (tx, actor) => {
        const [receipt] = await tx.$queryRaw<Receipt[]>`
        SELECT snapshot.id, snapshot.slot_id AS "slotId", event.details->>'decisionId' AS "decisionId",
          event.details->>'status' AS status, event.details->>'payloadDigest' AS "payloadDigest"
        FROM stream_snapshots snapshot
        JOIN admin_audit_events event ON event.entity_type = 'stream_snapshot' AND event.entity_id = snapshot.id::text
          AND event.action = 'observation.confirm' AND event.actor_id = ${actor.id}
        WHERE snapshot.source = ${this.context.dataset === "fixture" ? "fixture" : "manual"}
          AND snapshot.source_key = ${sourceKey} AND snapshot.actor = ${actor.id}
        LIMIT 1
      `;
        if (receipt) {
          const { payloadDigest: stored, ...previous } = receipt;
          if (stored !== payloadDigest) throw new ConflictException();
          return { ...previous, replayed: true };
        }
        const [plan] = await buildPlans(tx, this.context.dataset, actor.id, [
          { row: 1, input },
        ]);
        if (!plan || plan.previewKey !== previewKey)
          throw new ConflictException();
        const result = await recordObservation(
          tx,
          this.context,
          actor.id,
          plan,
          sourceKey,
          reason,
        );
        await audit(
          tx,
          actor.id,
          "observation.confirm",
          "stream_snapshot",
          result.id,
          {
            payloadDigest,
            decisionId: result.decisionId,
            status: result.status,
            reason,
          },
        );
        return result;
      },
    );
  }

  @Get("imports/template")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="observations.csv"')
  async template(@Req() request: FastifyRequest) {
    await this.context.authorize(request, "observations.read");
    return `${observationColumns.join(",")}\r\n`;
  }

  @Get("imports")
  @ApiOffsetPage()
  async imports(@Req() request: FastifyRequest, @Query() query: unknown) {
    const actor = await this.context.authorize(request, "observations.read");
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const rows = await this.context.database.$queryRaw<Batch[]>`
      SELECT id, status, summary, result, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "committedAt"
      FROM stream_import_batches WHERE actor_id = ${actor.id}
      ORDER BY created_at DESC, id DESC LIMIT ${limit + 1} OFFSET ${offset}
    `;
    return page(rows, limit, offset);
  }

  @Get("imports/:id")
  async import(@Req() request: FastifyRequest, @Param("id") value: string) {
    const actor = await this.context.authorize(request, "observations.read");
    const id = parse(z.uuid(), value);
    const [batch] = await this.context.database.$queryRaw<Batch[]>`
      SELECT id, status, summary, result, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "committedAt"
      FROM stream_import_batches WHERE actor_id = ${actor.id} AND id = ${id}::uuid
    `;
    if (!batch) throw new NotFoundException();
    return importReport(this.context.database, batch);
  }

  @Post("imports/dry-run")
  @ApiJsonBody(dryRunInput)
  async dryRun(@Req() request: FastifyRequest, @Body() body: unknown) {
    return mutate(
      this.context,
      request,
      "observations.write",
      async (tx, actor) => {
        const { csv, requestKey } = parse(dryRunInput, body);
        const digest = hash(JSON.stringify([csv, requestKey ?? null]));
        const [existing] = await tx.$queryRaw<Batch[]>`
        SELECT id, status, summary, result, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "committedAt"
        FROM stream_import_batches WHERE actor_id = ${actor.id} AND content_digest = ${digest}
      `;
        if (existing) return importReport(tx, existing);

        const { candidates, invalid } = readCsv(csv);
        const plans = await buildPlans(
          tx,
          this.context.dataset,
          actor.id,
          candidates,
        );
        const rows = [
          ...invalid.map((report) => ({ report, normalized: null })),
          ...plans.map((plan) => ({
            report: reportRow(plan),
            normalized:
              plan.review.canConfirm || plan.review.status === "duplicate"
                ? { input: plan.input, previewKey: plan.previewKey }
                : null,
          })),
        ].sort((left, right) => left.report.row - right.report.row);
        const summary = summarize(rows.map(({ report }) => report));
        const status = summary.invalid ? "invalid" : "ready";
        const [batch] = await tx.$queryRaw<Batch[]>`
        INSERT INTO stream_import_batches (actor_id, content_digest, status, summary)
        VALUES (${actor.id}, ${digest}, ${status}, ${JSON.stringify(summary)}::jsonb)
        RETURNING id, status, summary, result, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "committedAt"
      `;
        if (!batch) throw new Error("The dry-run report could not be saved.");
        const persisted = rows.map(({ report, normalized }) => ({
          row_number: report.row,
          report,
          normalized,
        }));
        await tx.$executeRaw`
        INSERT INTO stream_import_rows (batch_id, row_number, report, normalized)
        SELECT ${batch.id}::uuid, row_number, report, normalized
        FROM jsonb_to_recordset(${JSON.stringify(persisted)}::jsonb)
          AS entry(row_number integer, report jsonb, normalized jsonb)
      `;
        await audit(
          tx,
          actor.id,
          "stream_import.preview",
          "stream_import_batch",
          batch.id,
          {
            status,
            total: String(summary.total),
            invalid: String(summary.invalid),
          },
        );
        return { ...batch, rows: rows.map(({ report }) => report) };
      },
    );
  }

  @Post("imports/:id/commit")
  @HttpCode(200)
  @ApiJsonBody(commitInput)
  async commit(
    @Req() request: FastifyRequest,
    @Param("id") value: string,
    @Body() body: unknown,
  ) {
    return mutate(
      this.context,
      request,
      "observations.write",
      async (tx, actor) => {
        const id = parse(z.uuid(), value);
        parse(commitInput, body);
        const [batch] = await tx.$queryRaw<Batch[]>`
        SELECT id, status, summary, result, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        to_char(committed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "committedAt"
        FROM stream_import_batches WHERE actor_id = ${actor.id} AND id = ${id}::uuid
      `;
        if (!batch) throw new NotFoundException();
        if (batch.status === "committed" && batch.result)
          return { ...batch.result, replayed: true };
        if (batch.status !== "ready") throw new UnprocessableEntityException();
        const rows = await tx.$queryRaw<{ row: number; normalized: unknown }[]>`
        SELECT row_number AS row, normalized FROM stream_import_rows WHERE batch_id = ${id}::uuid ORDER BY row_number
      `;
        if (rows.length !== batch.summary.total) throw new ConflictException();
        const stored = rows.map(({ row, normalized }) => {
          const parsed = storedRow.safeParse(normalized);
          if (!parsed.success) throw new ConflictException();
          return { row, ...parsed.data };
        });
        const plans = await buildPlans(
          tx,
          this.context.dataset,
          actor.id,
          stored,
        );
        const expected = new Map(
          stored.map(({ row, previewKey }) => [row, previewKey]),
        );
        if (
          plans.some(
            ({ row, previewKey, review }) =>
              expected.get(row) !== previewKey ||
              (!review.canConfirm && review.status !== "duplicate") ||
              review.status === "regression",
          )
        ) {
          throw new ConflictException();
        }
        const accepted = plans
          .filter(({ review }) => review.status !== "duplicate")
          .sort(
            (left, right) =>
              left.input.chartDate.localeCompare(right.input.chartDate) ||
              left.row - right.row,
          );
        for (const plan of accepted) {
          await recordObservation(
            tx,
            this.context,
            actor.id,
            plan,
            `admin-csv:${id}:${plan.row}`,
            `Confirmed observation CSV import ${id}, row ${plan.row}`,
          );
        }
        const result: CommitResult = {
          id,
          status: "committed",
          imported: accepted.length,
          duplicates: plans.length - accepted.length,
          replayed: false,
        };
        const updated = await tx.$executeRaw`
        UPDATE stream_import_batches SET status = 'committed', result = ${JSON.stringify(result)}::jsonb,
          committed_at = statement_timestamp()
        WHERE id = ${id}::uuid AND status = 'ready'
      `;
        if (updated !== 1) throw new ConflictException();
        await audit(
          tx,
          actor.id,
          "stream_import.commit",
          "stream_import_batch",
          id,
          {
            imported: String(result.imported),
            duplicates: String(result.duplicates),
          },
        );
        return result;
      },
    );
  }
}
