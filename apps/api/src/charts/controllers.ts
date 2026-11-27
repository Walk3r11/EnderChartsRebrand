import {
  BadRequestException,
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
  Res,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  ChartService,
  ChartServiceError,
  createPostgresChartStore,
  registerTrackingDay,
  toJsonValue,
} from "@endercharts/chart-service";
import type { StoredEdition } from "@endercharts/chart-service";
import { appendObservation, selectObservation } from "@endercharts/database";
import type { FastifyReply, FastifyRequest } from "fastify";

import { API_CONTEXT } from "../context.js";
import type { ApiContext } from "../context.js";
import { ApiCachedResponse, ApiJsonBody } from "../openapi.js";
import { z } from "zod";
import {
  asObject,
  bodyFields,
  bodyText,
  boundedInt,
  cachePublic,
  chartKey,
  dateValue,
  exactTimestamp,
  maybeUuid,
  rankStatistics,
  uuid,
} from "./contract.js";
import {
  publicArchive,
  publicArtistAppearances,
  publicCombinedHistory,
  publicEdition,
  publicSubjectHistory,
} from "./public.js";
import { ApiChartPage, chartRequests, chartResponses } from "./openapi.js";

type WebRequest = Pick<FastifyRequest, "headers">;
type WebReply = Pick<FastifyReply, "header" | "code">;

function cursor(value: unknown, field = "before"): string | null {
  return value === undefined ? null : dateValue(value, field);
}

function pageLimit(limit: unknown): number {
  return boundedInt(limit, 30, 1, 100, "limit");
}

@ApiTags("Public charts")
@ApiParam({ name: "chart", enum: ["ender-hot-100", "ender-200"] })
@Controller("api/v1/charts")
export class ChartPublicController {
  constructor(@Inject(API_CONTEXT) private readonly api: ApiContext) {}

  @Get(":chart/latest")
  @ApiChartPage("afterRank")
  @ApiCachedResponse(chartResponses.edition)
  async latest(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("chart") chart: string,
    @Query("afterRank") after: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicEdition(
      this.api.database,
      this.api.dataset,
      chartKey(chart),
      null,
      boundedInt(after, 0, 0, 200, "afterRank"),
      pageLimit(limit),
    );
    return cachePublic(request, response, dto);
  }

  @Get(":chart/archive")
  @ApiChartPage("before")
  @ApiCachedResponse(chartResponses.archive)
  async archive(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("chart") chart: string,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicArchive(
      this.api.database,
      this.api.dataset,
      chartKey(chart),
      cursor(before),
      pageLimit(limit),
    );
    return cachePublic(request, response, dto);
  }

  @Get(":chart/:date")
  @ApiChartPage("afterRank")
  @ApiCachedResponse(chartResponses.edition)
  async edition(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("chart") chart: string,
    @Param("date") date: string,
    @Query("afterRank") after: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicEdition(
      this.api.database,
      this.api.dataset,
      chartKey(chart),
      dateValue(date),
      boundedInt(after, 0, 0, 200, "afterRank"),
      pageLimit(limit),
    );
    return cachePublic(request, response, dto);
  }
}

@ApiTags("Public chart history")
@Controller("api/v1")
export class ChartHistoryController {
  constructor(@Inject(API_CONTEXT) private readonly api: ApiContext) {}

  @Get("tracks/:id/streaming-history")
  @ApiChartPage("before")
  @ApiCachedResponse(chartResponses.streamHistory)
  async trackStreams(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    return cachePublic(
      request,
      response,
      await publicSubjectHistory(
        this.api.database,
        this.api.dataset,
        "track-streams",
        uuid(id),
        cursor(before),
        pageLimit(limit),
      ),
    );
  }

  @Get("tracks/:id/chart-performance")
  @ApiChartPage("before")
  @ApiCachedResponse(chartResponses.rankHistory)
  async trackRanks(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    return cachePublic(
      request,
      response,
      await publicSubjectHistory(
        this.api.database,
        this.api.dataset,
        "track-ranks",
        uuid(id),
        cursor(before),
        pageLimit(limit),
      ),
    );
  }

  @Get("releases/:id/streaming-history")
  @ApiChartPage("before")
  @ApiCachedResponse(chartResponses.streamHistory)
  async releaseStreams(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    return cachePublic(
      request,
      response,
      await publicSubjectHistory(
        this.api.database,
        this.api.dataset,
        "release-streams",
        uuid(id),
        cursor(before),
        pageLimit(limit),
      ),
    );
  }
  @Get("releases/:id/chart-performance")
  @ApiChartPage("before")
  @ApiCachedResponse(chartResponses.rankHistory)
  async releaseRanks(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    return cachePublic(
      request,
      response,
      await publicSubjectHistory(
        this.api.database,
        this.api.dataset,
        "release-ranks",
        uuid(id),
        cursor(before),
        pageLimit(limit),
      ),
    );
  }

  @Get("tracks/:id/history")
  @ApiChartPage(["streamsBefore", "ranksBefore"])
  @ApiCachedResponse(chartResponses.combinedHistory)
  async trackHistory(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("streamsBefore") streamsBefore: unknown,
    @Query("ranksBefore") ranksBefore: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicCombinedHistory(
      this.api.database,
      this.api.dataset,
      "track",
      uuid(id),
      cursor(streamsBefore, "streamsBefore"),
      cursor(ranksBefore, "ranksBefore"),
      pageLimit(limit),
    );
    return cachePublic(request, response, dto);
  }

  @Get("releases/:id/history")
  @ApiChartPage(["streamsBefore", "ranksBefore"])
  @ApiCachedResponse(chartResponses.combinedHistory)
  async releaseHistory(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("streamsBefore") streamsBefore: unknown,
    @Query("ranksBefore") ranksBefore: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicCombinedHistory(
      this.api.database,
      this.api.dataset,
      "release",
      uuid(id),
      cursor(streamsBefore, "streamsBefore"),
      cursor(ranksBefore, "ranksBefore"),
      pageLimit(limit),
    );
    return cachePublic(request, response, dto);
  }

  @Get("artists/:id/chart-appearances")
  @ApiQuery({
    name: "chart",
    enum: ["ender-hot-100", "ender-200"],
    required: true,
  })
  @ApiChartPage("before", { default: 10, maximum: 20 })
  @ApiCachedResponse(chartResponses.artistAppearances)
  async artistAppearances(
    @Req() request: WebRequest,
    @Res({ passthrough: true }) response: WebReply,
    @Param("id") id: string,
    @Query("chart") chart: unknown,
    @Query("before") before: unknown,
    @Query("limit") limit: unknown,
  ) {
    const dto = await publicArtistAppearances(
      this.api.database,
      this.api.dataset,
      uuid(id),
      chartKey(chart),
      cursor(before),
      boundedInt(limit, 10, 1, 20, "limit"),
    );
    return cachePublic(request, response, dto);
  }
}

function privateEdition(
  edition: StoredEdition,
  titles?: ReadonlyMap<string, string>,
) {
  return {
    editionId: edition.id,
    chart: edition.chartKey,
    date: edition.date,
    status: edition.state === "finalizable" ? "draft" : edition.state,
    coverage: toJsonValue(edition.coverage),
    items: edition.entries.map((entry) => ({
      rank: entry.rank,
      subjectId: entry.subjectId,
      title: titles?.get(entry.subjectId) ?? null,
      ...rankStatistics(entry),
    })),
  };
}

async function editionTitles(
  api: ApiContext,
  key: ReturnType<typeof chartKey>,
  editions: readonly StoredEdition[],
) {
  const subjects = [
    ...new Set(
      editions.flatMap(({ entries }) =>
        entries.map(({ subjectId }) => subjectId),
      ),
    ),
  ];
  const where = { id: { in: subjects } };
  const select = { id: true, title: true } as const;
  const rows =
    key === "ender-hot-100"
      ? await api.database.track.findMany({ where, select })
      : await api.database.releaseFamily.findMany({ where, select });
  return new Map(rows.map(({ id, title }) => [id, title]));
}

function mapChartError(error: unknown): never {
  if (error instanceof ChartServiceError) {
    if (error.code === "invalid_input")
      throw new BadRequestException(error.message);
    if (error.code === "not_found") throw new NotFoundException(error.message);
    if (error.code === "conflict") throw new ConflictException(error.message);
    throw new UnprocessableEntityException(error.message);
  }
  if (
    error instanceof RangeError &&
    error.message === "Chart date must be an ISO calendar date"
  ) {
    throw new BadRequestException(
      "Date must support a complete chart tracking day.",
    );
  }
  return mapLedgerError(error);
}

function errorCode(error: unknown, key: string): unknown {
  return error && typeof error === "object"
    ? Reflect.get(error, key)
    : undefined;
}

function mapLedgerError(error: unknown): never {
  const metadata = errorCode(error, "meta");
  const adapterCause = errorCode(
    errorCode(metadata, "driverAdapterError"),
    "cause",
  );
  const postgresCode =
    errorCode(metadata, "code") ?? errorCode(adapterCause, "originalCode");
  const prismaCode = errorCode(error, "code");
  const message = error instanceof Error ? error.message : "";
  if (
    postgresCode === "23505" ||
    postgresCode === "23P01" ||
    prismaCode === "P2002" ||
    message === "Observation decision head has changed" ||
    message ===
      "Observation source key is already associated with different input" ||
    message ===
      "Calendar already has a different cutoff or observation window" ||
    message === "Chart day already uses a different methodology"
  ) {
    throw new ConflictException(
      "The requested operation conflicts with a newer record.",
    );
  }
  if (
    prismaCode === "P2003" ||
    prismaCode === "P2004" ||
    postgresCode === "23503" ||
    postgresCode === "23514" ||
    postgresCode === "22003"
  ) {
    throw new UnprocessableEntityException(
      "The requested operation failed a ledger constraint.",
    );
  }
  throw error;
}

@ApiTags("Chart administration")
@ApiCookieAuth()
@ApiParam({ name: "chart", enum: ["ender-hot-100", "ender-200"] })
@Controller("api/v1/admin/charts")
export class ChartAdminController {
  constructor(@Inject(API_CONTEXT) private readonly api: ApiContext) {}

  @Get(":chart/workbench")
  async workbench(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Query("date") date: unknown,
  ) {
    await this.api.authorize(request, "charts.preview");
    const key = chartKey(chart);
    const selected = date === undefined ? null : dateValue(date);
    const [row] = await this.api.database.$queryRaw<
      {
        title: string;
        methodologies: { id: string; version: number; timeZone: string }[];
        dates: string[];
        revisions: {
          id: string;
          revision: number;
          status: string;
          isCurrent: boolean;
          createdAt: string;
        }[];
      }[]
    >`
      SELECT c.name AS title,
        coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.version DESC) FROM (
          SELECT id, version, time_zone AS "timeZone" FROM methodology_versions
          WHERE calendar_id = c.calendar_id AND approved_at <= statement_timestamp()
          ORDER BY version DESC LIMIT 20
        ) m), '[]'::jsonb) AS methodologies,
        coalesce((SELECT jsonb_agg(d.date ORDER BY d.date DESC) FROM (
          SELECT to_char(chart_date, 'YYYY-MM-DD') AS date FROM tracking_periods
          WHERE calendar_id = c.calendar_id ORDER BY chart_date DESC LIMIT 90
        ) d), '[]'::jsonb) AS dates,
        coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.revision DESC) FROM (
          SELECT e.id, e.revision, coalesce(pub.status, e.state) AS status,
            (h.edition_id IS NOT NULL) AS "isCurrent", e.created_at AS "createdAt"
          FROM chart_editions e
          JOIN tracking_periods p ON p.id = e.period_id
          LEFT JOIN chart_publications pub ON pub.edition_id = e.id
          LEFT JOIN chart_publication_heads h ON h.edition_id = e.id
          WHERE e.chart_definition_id = c.id AND p.chart_date = ${selected}::date
          ORDER BY e.revision DESC LIMIT 50
        ) r), '[]'::jsonb) AS revisions
      FROM chart_definitions c WHERE c.key = ${key}
    `;
    if (!row) throw new NotFoundException();
    return row;
  }

  @Post(":chart/correction-preview")
  @HttpCode(200)
  @ApiJsonBody(
    z.strictObject({
      fromDate: z.iso.date(),
      expectedEditionId: z.uuid(),
    }),
  )
  async previewCorrection(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Body() input: unknown,
  ) {
    const principal = await this.api.authorize(request, "charts.preview");
    const fields = bodyFields(input, ["fromDate", "expectedEditionId"]);
    const store = createPostgresChartStore(
      this.api.database,
      this.api.dataset,
      this.api.recheck(principal, "charts.preview"),
    );
    try {
      const key = chartKey(chart);
      const result = await new ChartService(store).previewCorrection(
        key,
        dateValue(fields.fromDate, "fromDate"),
        uuid(fields.expectedEditionId, "expectedEditionId"),
      );
      const titles = await editionTitles(
        this.api,
        key,
        result.review.flatMap(({ prior, candidate }) => [prior, candidate]),
      );
      return {
        previewDigest: result.previewDigest,
        blockedDate: result.blockedDate,
        changes: result.review.map(({ prior, candidate, blocked }) => ({
          prior: privateEdition(prior, titles),
          candidate: privateEdition(candidate, titles),
          blocked,
        })),
      };
    } catch (error) {
      return mapChartError(error);
    }
  }

  @Post(":chart/periods")
  @ApiJsonBody(chartRequests.methodologyPeriod)
  @Header("Cache-Control", "no-store")
  async registerPeriod(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Body() input: unknown,
  ) {
    const principal = await this.api.authorize(request, "charts.generate");
    const key = chartKey(chart);
    const fields = bodyFields(input, ["date", "methodologyId"]);
    const methodologyId = uuid(fields.methodologyId, "methodologyId");
    const date = dateValue(fields.date);
    const recheck = this.api.recheck(principal, "charts.generate");
    try {
      return await registerTrackingDay(
        this.api.database,
        date,
        methodologyId,
        async (tx) => {
          await recheck(tx);
          const [row] = await tx.$queryRaw<{ belongs: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM chart_definitions c JOIN methodology_versions m ON m.calendar_id = c.calendar_id
            WHERE c.key = ${key} AND m.id = ${methodologyId}::uuid AND m.approved_at IS NOT NULL
          ) AS belongs
        `;
          if (!row?.belongs)
            throw new NotFoundException(
              "Approved chart methodology not found.",
            );
        },
      );
    } catch (error) {
      return mapChartError(error);
    }
  }

  @Post(":chart/generate")
  @ApiJsonBody(chartRequests.generate)
  @Header("Cache-Control", "no-store")
  async generate(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Body() input: unknown,
  ) {
    const principal = await this.api.authorize(request, "charts.generate");
    const fields = bodyFields(input, ["date"]);
    const store = createPostgresChartStore(
      this.api.database,
      this.api.dataset,
      this.api.recheck(principal, "charts.generate"),
    );
    try {
      const key = chartKey(chart);
      const edition = await new ChartService(store).generate(
        key,
        dateValue(fields.date),
      );
      return privateEdition(
        edition,
        await editionTitles(this.api, key, [edition]),
      );
    } catch (error) {
      return mapChartError(error);
    }
  }

  @Get(":chart/preview/:id")
  @Header("Cache-Control", "no-store")
  async preview(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Param("id") id: string,
  ) {
    const principal = await this.api.authorize(request, "charts.preview");
    const key = chartKey(chart);
    const editionId = uuid(id);
    const store = createPostgresChartStore(
      this.api.database,
      this.api.dataset,
      this.api.recheck(principal, "charts.preview"),
    );
    const edition = await store.transaction((tx) => tx.getEdition(editionId));
    if (!edition || edition.chartKey !== key)
      throw new NotFoundException("Chart edition not found.");
    return privateEdition(
      edition,
      await editionTitles(this.api, key, [edition]),
    );
  }

  @Post(":chart/publish")
  @ApiJsonBody(chartRequests.publish)
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async publish(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Body() input: unknown,
  ) {
    const principal = await this.api.authorize(request, "charts.publish");
    const fields = bodyFields(input, [
      "date",
      "editionId",
      "requestKey",
      "reason",
      "expectedEditionId",
    ]);
    const editionId = uuid(fields.editionId, "editionId");
    const store = createPostgresChartStore(
      this.api.database,
      this.api.dataset,
      this.api.recheck(principal, "charts.publish"),
    );
    try {
      const result = await new ChartService(store).publish(
        chartKey(chart),
        dateValue(fields.date),
        editionId,
        {
          actor: principal.id,
          requestKey: bodyText(fields.requestKey, "requestKey", 128),
          reason: bodyText(fields.reason, "reason", 2048),
          expectedEditionId:
            fields.expectedEditionId === undefined
              ? null
              : maybeUuid(fields.expectedEditionId, "expectedEditionId"),
        },
      );
      return {
        chart: result.chartKey,
        editions: result.editions.map(({ date, editionId, state }) => ({
          date,
          editionId,
          status: state,
        })),
      };
    } catch (error) {
      return mapChartError(error);
    }
  }

  @Post([":chart/correct", ":chart/reviewed-correction"])
  @ApiJsonBody(
    chartRequests.correct.extend({
      expectedPreviewDigest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async correct(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Body() input: unknown,
  ) {
    const principal = await this.api.authorize(request, "charts.correct");
    const fields = bodyFields(input, [
      "fromDate",
      "requestKey",
      "reason",
      "expectedEditionId",
      "expectedPreviewDigest",
    ]);
    const expectedPreviewDigest = fields.expectedPreviewDigest;
    if (
      typeof expectedPreviewDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(expectedPreviewDigest)
    )
      throw new BadRequestException(
        "Review the exact correction candidate before publishing.",
      );
    const store = createPostgresChartStore(
      this.api.database,
      this.api.dataset,
      this.api.recheck(principal, "charts.correct"),
    );
    try {
      const result = await new ChartService(store).correct(
        chartKey(chart),
        dateValue(fields.fromDate, "fromDate"),
        {
          actor: principal.id,
          requestKey: bodyText(fields.requestKey, "requestKey", 128),
          reason: bodyText(fields.reason, "reason", 2048),
          expectedPreviewDigest,
          expectedEditionId: uuid(
            fields.expectedEditionId,
            "expectedEditionId",
          ),
        },
      );
      return {
        chart: result.chartKey,
        editions: result.editions.map(({ date, editionId, state }) => ({
          date,
          editionId,
          status: state,
        })),
      };
    } catch (error) {
      return mapChartError(error);
    }
  }

  @Get(":chart/anomalies")
  @ApiChartPage("before")
  @Header("Cache-Control", "no-store")
  async anomalies(
    @Req() request: WebRequest,
    @Param("chart") chart: string,
    @Query("before") beforeValue: unknown,
    @Query("limit") limitValue: unknown,
  ) {
    await this.api.authorize(request, "anomalies.read");
    const key = chartKey(chart);
    const before = cursor(beforeValue);
    const limit = pageLimit(limitValue);
    const rows = await this.api.database.$queryRaw<
      {
        editionId: string;
        date: string;
        status: string;
        anomalies: unknown;
      }[]
    >`
      SELECT page.* FROM (
        SELECT DISTINCT ON (p.chart_date) e.id AS "editionId", p.chart_date::text AS date,
          e.state AS status, e.coverage -> 'blockingAnomalies' AS anomalies
        FROM chart_editions e
        JOIN chart_definitions c ON c.id = e.chart_definition_id
        JOIN tracking_periods p ON p.id = e.period_id
        WHERE c.key = ${key} AND (${before}::date IS NULL OR p.chart_date < ${before}::date)
        ORDER BY p.chart_date DESC, e.revision DESC
        LIMIT ${limit + 1}
      ) page
      ORDER BY page.date DESC
    `;
    return {
      chart: key,
      items: rows.slice(0, limit),
      nextBefore: rows.length > limit ? (rows[limit - 1]?.date ?? null) : null,
    };
  }
}

function inputCount(value: unknown): bigint | null {
  if (value === null) return null;
  if (typeof value === "string" && /^(0|[1-9]\d{0,18})$/.test(value)) {
    const count = BigInt(value);
    if (count <= 9_223_372_036_854_775_807n) return count;
  }
  throw new BadRequestException(
    "count must be a nonnegative BIGINT decimal string or null.",
  );
}

function validationStatus(value: unknown) {
  if (value === undefined || value === "valid") return "valid";
  if (value === "invalid" || value === "stale" || value === "unavailable")
    return value;
  throw new BadRequestException("Unknown observation validation status.");
}

function timeBasis(value: unknown) {
  if (value === undefined || value === "observed") return "observed";
  if (value === "source_as_of") return value;
  throw new BadRequestException("Unknown observation time basis.");
}

@ApiTags("Observation ledger")
@ApiCookieAuth()
@Controller("api/v1/admin/observations")
export class ObservationAdminController {
  constructor(@Inject(API_CONTEXT) private readonly api: ApiContext) {}

  @Post()
  @ApiJsonBody(chartRequests.append)
  @Header("Cache-Control", "no-store")
  async append(@Req() request: WebRequest, @Body() input: unknown) {
    const principal = await this.api.authorize(request, "observations.write");
    const fields = bodyFields(input, [
      "recordingId",
      "boundaryId",
      "source",
      "sourceKey",
      "count",
      "seriesKey",
      "observedAt",
      "effectiveAt",
      "timeBasis",
      "validationStatus",
      "evidenceRef",
      "authorizationId",
    ]);
    const source = fields.source === undefined ? "manual" : fields.source;
    if (
      source !== "manual" &&
      !(source === "fixture" && this.api.dataset === "fixture")
    ) {
      throw new BadRequestException(
        "This endpoint accepts manual observations.",
      );
    }
    const observedAt = exactTimestamp(fields.observedAt, "observedAt");
    const basis = timeBasis(fields.timeBasis);
    const effectiveAt =
      fields.effectiveAt === undefined && basis === "observed"
        ? observedAt
        : exactTimestamp(fields.effectiveAt, "effectiveAt");
    if (
      effectiveAt > observedAt ||
      (basis === "observed" && effectiveAt.getTime() !== observedAt.getTime())
    ) {
      throw new BadRequestException(
        "Effective time must match the observation time basis.",
      );
    }
    if (source === "fixture" && fields.authorizationId != null) {
      throw new BadRequestException(
        "Fixture observations do not have source authorizations.",
      );
    }
    const status = validationStatus(fields.validationStatus);
    const count = inputCount(fields.count);
    if (status === "valid" && count === null) {
      throw new BadRequestException("A valid observation must have a count.");
    }
    if (observedAt.getTime() > Date.now())
      throw new BadRequestException("Observed time cannot be in the future.");
    try {
      return await appendObservation(
        this.api.database,
        {
          recordingId: uuid(fields.recordingId, "recordingId"),
          boundaryId: uuid(fields.boundaryId, "boundaryId"),
          source,
          sourceKey: bodyText(fields.sourceKey, "sourceKey", 128),
          seriesKey: bodyText(fields.seriesKey, "seriesKey", 128),
          count,
          observedAt,
          effectiveAt,
          timeBasis: basis,
          validationStatus: status,
          actor: principal.id,
          evidenceRef: bodyText(fields.evidenceRef, "evidenceRef", 256),
          authorizationId:
            source === "fixture"
              ? null
              : uuid(fields.authorizationId, "authorizationId"),
        },
        this.api.recheck(principal, "observations.write"),
      );
    } catch (error) {
      return mapLedgerError(error);
    }
  }

  @Post("authorizations")
  @ApiJsonBody(chartRequests.authorizeSource)
  @Header("Cache-Control", "no-store")
  async authorizeSource(@Req() request: WebRequest, @Body() input: unknown) {
    const principal = await this.api.authorize(request, "sources.manage");
    const fields = bodyFields(input, [
      "recordingId",
      "seriesKey",
      "validFrom",
      "validUntil",
      "evidenceRef",
      "mayPublish",
    ]);
    const recording = uuid(fields.recordingId, "recordingId");
    const series = bodyText(fields.seriesKey, "seriesKey", 128);
    const start = exactTimestamp(fields.validFrom, "validFrom");
    const end =
      fields.validUntil == null
        ? null
        : exactTimestamp(fields.validUntil, "validUntil");
    if (end && end <= start)
      throw new BadRequestException("validUntil must follow validFrom.");
    const evidence = bodyText(fields.evidenceRef, "evidenceRef", 256);
    if (typeof fields.mayPublish !== "boolean")
      throw new BadRequestException("mayPublish must be a boolean.");
    const mayPublish = fields.mayPublish;
    try {
      return await this.api.database.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
        await this.api.recheck(principal, "sources.manage")(tx);
        const [created] = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO source_authorization_versions
            (recording_id, source, series_key, valid_from, valid_until, approved_by, evidence_ref, may_publish)
          VALUES
            (${recording}::uuid, 'manual', ${series}, ${start.toISOString()}::timestamptz,
             ${end?.toISOString() ?? null}::timestamptz, ${principal.id}, ${evidence}, ${mayPublish})
          RETURNING id
        `;
        if (!created)
          throw new Error("Source authorization could not be persisted.");
        return created;
      });
    } catch (error) {
      return mapLedgerError(error);
    }
  }

  @Get("collection")
  @ApiQuery({ name: "boundaryId", schema: { type: "string", format: "uuid" } })
  @Header("Cache-Control", "no-store")
  async collection(
    @Req() request: WebRequest,
    @Query("boundaryId") boundary: unknown,
  ) {
    await this.api.authorize(request, "collection.read");
    const boundaryId = uuid(boundary, "boundaryId");
    const rows = await this.api.database.$queryRaw<
      { status: string; observations: bigint }[]
    >`
      SELECT snapshot.validation_status AS status, count(*)::bigint AS observations
      FROM snapshot_slots slot
      JOIN stream_snapshots snapshot ON snapshot.slot_id = slot.id
      WHERE slot.boundary_id = ${boundaryId}::uuid
      GROUP BY snapshot.validation_status ORDER BY snapshot.validation_status
    `;
    return {
      boundaryId,
      items: rows.map((row) => ({
        status: row.status,
        observations: row.observations.toString(),
      })),
    };
  }

  @Get()
  @ApiQuery({ name: "slotId", schema: { type: "string", format: "uuid" } })
  @ApiQuery({
    name: "afterId",
    required: false,
    schema: { type: "string", format: "uuid" },
  })
  @ApiQuery({
    name: "limit",
    required: false,
    schema: { type: "integer", minimum: 1, maximum: 100, default: 30 },
  })
  @Header("Cache-Control", "no-store")
  async inspect(
    @Req() request: WebRequest,
    @Query("slotId") slot: unknown,
    @Query("afterId") after: unknown,
    @Query("limit") limitValue: unknown,
  ) {
    await this.api.authorize(request, "observations.read");
    const slotId = uuid(slot, "slotId");
    const afterId = after === undefined ? null : uuid(after, "afterId");
    const limit = pageLimit(limitValue);
    const rows = await this.api.database.$queryRaw<
      {
        id: string;
        source: string;
        status: string;
        count: string | null;
        observedAt: string;
        effectiveAt: string;
      }[]
    >`
      SELECT s.id, s.source, s.validation_status AS status, s.count::text AS count,
        to_char(s.observed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "observedAt",
        to_char(s.effective_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "effectiveAt"
      FROM stream_snapshots s
      WHERE s.slot_id = ${slotId}::uuid AND (${afterId}::uuid IS NULL OR s.id > ${afterId}::uuid)
      ORDER BY s.id LIMIT ${limit + 1}
    `;
    return {
      slotId,
      items: rows.slice(0, limit),
      nextAfterId: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
    };
  }

  @Get(":slotId/decisions")
  @ApiQuery({
    name: "afterSequence",
    required: false,
    schema: { type: "integer", minimum: 0, maximum: 2147483647, default: 0 },
  })
  @ApiQuery({
    name: "limit",
    required: false,
    schema: { type: "integer", minimum: 1, maximum: 100, default: 30 },
  })
  @Header("Cache-Control", "no-store")
  async decisions(
    @Req() request: WebRequest,
    @Param("slotId") slot: string,
    @Query("afterSequence") after: unknown,
    @Query("limit") limitValue: unknown,
  ) {
    await this.api.authorize(request, "observations.read");
    const slotId = uuid(slot, "slotId");
    const sequence = boundedInt(after, 0, 0, 2_147_483_647, "afterSequence");
    const limit = pageLimit(limitValue);
    const rows = await this.api.database.$queryRaw<
      {
        id: string;
        sequence: number;
        observationId: string | null;
        previousDecisionId: string | null;
        actor: string;
        reason: string;
        createdAt: string;
      }[]
    >`
      SELECT id, sequence, observation_id AS "observationId", previous_decision_id AS "previousDecisionId",
        actor, reason, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM snapshot_decisions
      WHERE slot_id = ${slotId}::uuid AND sequence > ${sequence}::integer
      ORDER BY sequence LIMIT ${limit + 1}
    `;
    return {
      slotId,
      items: rows.slice(0, limit),
      nextAfterSequence:
        rows.length > limit ? (rows[limit - 1]?.sequence ?? null) : null,
    };
  }

  @Post(":slotId/selection")
  @ApiJsonBody(chartRequests.selection)
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async select(
    @Req() request: WebRequest,
    @Param("slotId") slot: string,
    @Body() input: unknown,
  ) {
    const submitted = asObject(input);
    const permission =
      submitted.expectedDecisionId === null && submitted.observationId !== null
        ? "observations.write"
        : "observations.correct";
    const principal = await this.api.authorize(request, permission);
    const fields = bodyFields(input, [
      "observationId",
      "expectedDecisionId",
      "reason",
    ]);
    const head = maybeUuid(fields.expectedDecisionId, "expectedDecisionId");
    const observationId = maybeUuid(fields.observationId, "observationId");
    try {
      return await selectObservation(
        this.api.database,
        {
          slotId: uuid(slot, "slotId"),
          observationId,
          expectedDecisionId: head,
          actor: principal.id,
          reason: bodyText(fields.reason, "reason", 2048),
        },
        this.api.recheck(principal, permission),
      );
    } catch (error) {
      return mapLedgerError(error);
    }
  }
}
