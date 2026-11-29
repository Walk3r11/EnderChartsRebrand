import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { isRecentPrincipal, type Principal } from "@endercharts/auth";
import { Prisma } from "@endercharts/database";
import {
  isFixtureArtistEnrollment,
  parseArtistEnrollmentUrl,
} from "@endercharts/streaming-providers";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import {
  API_CONTEXT,
  audit,
  found,
  mutate,
  page,
  pageQuery,
  parse,
  uuid,
  type ApiContext,
  type ApiTransaction,
} from "../context.js";
import { ApiJsonBody, ApiOffsetPage } from "../openapi.js";
import {
  ApiCollectionResponse,
  collectionRequest,
  collectionResponses,
  confirmation,
  enrollment,
  enrollmentPage,
  enrollmentRequest,
  jobKind,
  jobQuery,
  jobStatus,
  providerKey,
  retryRequest,
  newSchedule,
  sourceQuery,
  revokeSource,
  type CollectionAuthorization,
} from "./collection-contract.js";
import {
  collectionAttempts,
  collectionDispatch,
  collectionJobs,
  collectionOverview,
  eligibleCancel,
  eligibleRetry,
  fixtureCollectionEligible,
} from "./collection-read.js";

const switchAction = z.enum(["pause", "resume"]);
const manualBatchSize = 100;
const enrollmentFields = {
  id: true,
  platform: true,
  canonicalUrl: true,
  status: true,
  nextDiscoveryAt: true,
  lastDiscoveredAt: true,
  issue: true,
  artistId: true,
} as const;

function artistTarget(url: string) {
  try {
    return parseArtistEnrollmentUrl(url);
  } catch {
    throw new BadRequestException(
      "Use a Spotify artist or SoundCloud profile URL",
    );
  }
}

function isFixture(context: ApiContext) {
  return context.dataset === "fixture" && !context.secure;
}

async function isFixtureDatabase(
  tx: ApiTransaction,
  prefix = "endercharts_fixture_",
) {
  const [dataset] = await tx.$queryRaw<{ fixture: boolean }[]>`
    SELECT starts_with(current_database(), ${prefix}) AS fixture
  `;
  return dataset?.fixture === true;
}

async function requireFixture(tx: ApiTransaction, context: ApiContext) {
  if (!isFixture(context) || !(await isFixtureDatabase(tx)))
    throw new ForbiddenException();
}

function mayManage(context: ApiContext, actor: Principal) {
  return isFixture(context) && actor.permissions.includes("collection.manage");
}

function jobIds(values: readonly string[]) {
  return Prisma.join(values.map((id) => Prisma.sql`${id}::uuid`));
}

async function reopenDispatch(
  tx: ApiTransaction,
  rows: readonly { id: string }[],
) {
  await tx.$executeRaw`
    INSERT INTO collection_outbox (event_key, kind, job_id, next_attempt_at)
    SELECT 'job:' || id::text, 'job.ready', id, available_at
    FROM collection_jobs WHERE id IN (${jobIds(rows.map(({ id }) => id))})
    ON CONFLICT (event_key) DO UPDATE
      SET next_attempt_at = EXCLUDED.next_attempt_at, dispatched_at = NULL,
          failed_at = NULL, last_failure_code = NULL, attempt_count = 0
  `;
}

@ApiTags("Administration: collection and jobs")
@ApiCookieAuth()
@Controller("api/v1/admin/collection")
export class CollectionController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  @ApiCollectionResponse(collectionResponses.overview)
  async overview(@Req() request: FastifyRequest) {
    const actor = await this.context.authorize(request, "collection.read");
    const { database, dataset } = this.context;
    return {
      ...(await collectionOverview(database, dataset)),
      dataset,
      capabilities: {
        manage: mayManage(this.context, actor),
        manageProviders:
          isFixture(this.context) &&
          actor.permissions.includes("sources.manage") &&
          isRecentPrincipal(actor),
      },
    };
  }

  @Get("enrollments")
  @ApiOffsetPage()
  @ApiCollectionResponse(enrollmentPage)
  async enrollments(@Req() request: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(request, "collection.read");
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const rows = await this.context.database.catalogueEnrollment.findMany({
      select: enrollmentFields,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: offset,
      take: limit + 1,
    });
    return page(rows, limit, offset);
  }

  @Post("enrollments")
  @HttpCode(200)
  @ApiJsonBody(enrollmentRequest)
  @ApiCollectionResponse(enrollment)
  async enrollArtist(@Req() request: FastifyRequest, @Body() body: unknown) {
    const target = artistTarget(parse(enrollmentRequest, body).url);
    return mutate(
      this.context,
      request,
      "collection.manage",
      async (tx, actor) => {
        const { platform, externalId, canonicalUrl } = target;
        const existing = await tx.catalogueEnrollment.findUnique({
          where: { platform_externalId: { platform, externalId } },
          select: enrollmentFields,
        });
        if (existing) return existing;

        const fixture =
          isFixture(this.context) &&
          (await isFixtureDatabase(
            tx,
            "endercharts_fixture_collection_phase71_",
          ));
        const scheduled = fixture && isFixtureArtistEnrollment(target);
        const issue = scheduled
          ? null
          : fixture
            ? "fixture_artist_required"
            : "live_source_disabled";
        const [created] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO catalogue_enrollments (
          platform, external_id, canonical_url, status, next_discovery_at, issue
        )
        VALUES (
          ${platform.toLowerCase()}::streaming_platform, ${externalId}, ${canonicalUrl},
          ${scheduled ? "scheduled" : "blocked"},
          CASE WHEN ${scheduled} THEN statement_timestamp() END,
          ${issue}
        )
        RETURNING id
      `;
        const row = await tx.catalogueEnrollment.findUniqueOrThrow({
          where: { id: found(created).id },
          select: enrollmentFields,
        });
        await audit(
          tx,
          actor.id,
          "collection.enrollment.create",
          "catalogue_enrollment",
          row.id,
          {
            platform,
            scheduled,
          },
        );
        return row;
      },
    );
  }

  @Get("jobs")
  @ApiOffsetPage()
  @ApiQuery({ name: "status", required: false, enum: jobStatus.options })
  @ApiQuery({ name: "provider", required: false, enum: providerKey.options })
  @ApiQuery({ name: "kind", required: false, enum: jobKind.options })
  @ApiQuery({
    name: "date",
    required: false,
    schema: { type: "string", format: "date" },
  })
  @ApiCollectionResponse(collectionResponses.jobs)
  async jobs(@Req() request: FastifyRequest, @Query() query: unknown) {
    const actor = await this.context.authorize(request, "collection.read");
    const options = parse(jobQuery, query);
    const rows = await collectionJobs(this.context.database, {
      ...options,
      enabled: mayManage(this.context, actor),
    });
    return page(rows, options.limit ?? 20, options.offset ?? 0);
  }

  @Get("jobs/:id")
  @ApiParam({ name: "id", schema: { type: "string", format: "uuid" } })
  @ApiCollectionResponse(collectionResponses.job)
  async job(@Req() request: FastifyRequest, @Param("id") rawId: string) {
    const actor = await this.context.authorize(request, "collection.read");
    const id = parse(uuid, rawId);
    return this.context.database.$transaction(
      async (tx) => {
        const [job] = await collectionJobs(tx, {
          id,
          limit: 1,
          enabled: mayManage(this.context, actor),
        });
        if (!job) throw new NotFoundException();
        const [attempts, dispatch] = await Promise.all([
          collectionAttempts(tx, id),
          collectionDispatch(tx, id),
        ]);
        return { ...job, attempts, dispatch };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Post("jobs/retry")
  @HttpCode(200)
  @ApiJsonBody(retryRequest)
  @ApiCollectionResponse(collectionResponses.jobIds)
  async retryJobs(@Req() request: FastifyRequest, @Body() body: unknown) {
    const input = parse(retryRequest, body);
    return mutate(
      this.context,
      request,
      "collection.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE collection_jobs job
        SET status = 'retrying', available_at = CASE WHEN job.kind = 'prepare' THEN statement_timestamp()
          ELSE GREATEST(statement_timestamp(), provider.backoff_until) END,
          finished_at = NULL, failure_code = NULL, lease_token = NULL, lease_expires_at = NULL,
          updated_at = statement_timestamp()
        FROM collection_runs run
        JOIN collection_schedules schedule ON schedule.id = run.schedule_id
        LEFT JOIN collection_providers provider ON provider.key = 'fixture'
        WHERE job.run_id = run.id AND job.id IN (${jobIds(input.jobIds)})
          AND (${eligibleRetry})
        RETURNING job.id
      `;
        if (rows.length !== input.jobIds.length) throw new ConflictException();
        await reopenDispatch(tx, rows);
        for (const { id } of rows)
          await audit(
            tx,
            actor.id,
            "collection.job.retry",
            "collection_job",
            id,
          );
        return { jobIds: input.jobIds };
      },
    );
  }

  @Post("jobs/:id/cancel")
  @HttpCode(200)
  @ApiParam({ name: "id", schema: { type: "string", format: "uuid" } })
  @ApiJsonBody(confirmation)
  @ApiCollectionResponse(collectionResponses.cancelled)
  async cancelJob(
    @Req() request: FastifyRequest,
    @Param("id") rawId: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, rawId);
    parse(confirmation, body);
    return mutate(
      this.context,
      request,
      "collection.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        const [changed] = await tx.$queryRaw<{ id: string }[]>`
        UPDATE collection_jobs job
        SET status = 'cancelled', finished_at = statement_timestamp(), updated_at = statement_timestamp(),
          lease_token = NULL, lease_expires_at = NULL
        WHERE job.id = ${id}::uuid AND (${eligibleCancel})
        RETURNING job.id
      `;
        if (!changed) {
          found(
            await tx.collectionJob.findUnique({
              where: { id },
              select: { id: true },
            }),
          );
          throw new ConflictException();
        }
        await tx.$executeRaw`
        UPDATE collection_outbox SET dispatched_at = statement_timestamp()
        WHERE event_key = ${"job:" + id} AND dispatched_at IS NULL AND failed_at IS NULL
      `;
        await audit(
          tx,
          actor.id,
          "collection.job.cancel",
          "collection_job",
          id,
        );
        return { id, status: "cancelled" as const };
      },
    );
  }

  @Post("request")
  @HttpCode(200)
  @ApiJsonBody(collectionRequest)
  @ApiCollectionResponse(collectionResponses.jobIds)
  async requestCollection(
    @Req() request: FastifyRequest,
    @Body() body: unknown,
  ) {
    const input = parse(collectionRequest, body);
    const recordingId = input.recordingId ?? null;
    return mutate(
      this.context,
      request,
      "collection.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        const rows = await tx.$queryRaw<{ id: string; runId: string }[]>`
        WITH eligible AS (
          SELECT job.id, run.id AS run_id, GREATEST(statement_timestamp(), provider.backoff_until,
            CASE WHEN job.status = 'retrying' THEN job.available_at ELSE statement_timestamp() END
          ) AS available_at
          FROM collection_jobs job
          JOIN collection_runs run ON job.run_id = run.id
          JOIN collection_schedules schedule ON schedule.id = run.schedule_id
          JOIN collection_providers provider ON provider.key = job.provider_key
          WHERE job.status IN ('scheduled', 'retrying') AND run.chart_date = ${input.date}::date
            AND (${recordingId}::uuid IS NULL OR job.recording_id = ${recordingId}::uuid)
            AND (${fixtureCollectionEligible})
            AND (job.status <> 'retrying' OR job.available_at < run.window_closes_at)
          ORDER BY job.available_at, job.id
          LIMIT ${manualBatchSize} FOR UPDATE OF job SKIP LOCKED
        )
        UPDATE collection_jobs job SET available_at = eligible.available_at, updated_at = statement_timestamp()
        FROM eligible WHERE job.id = eligible.id RETURNING job.id, eligible.run_id AS "runId"
      `;
        if (!rows.length) throw new ConflictException();
        await reopenDispatch(tx, rows);
        for (const { id, runId } of rows)
          await audit(
            tx,
            actor.id,
            "collection.job.request",
            "collection_job",
            id,
            { runId },
          );
        return { jobIds: rows.map(({ id }) => id) };
      },
    );
  }

  @Post("providers/:key/:action")
  @HttpCode(200)
  @ApiParam({ name: "key", enum: providerKey.options })
  @ApiParam({ name: "action", enum: switchAction.options })
  @ApiJsonBody(confirmation)
  @ApiCollectionResponse(collectionResponses.provider)
  async updateProvider(
    @Req() request: FastifyRequest,
    @Param("key") rawKey: string,
    @Param("action") rawAction: string,
    @Body() body: unknown,
  ) {
    const key = parse(providerKey, rawKey);
    const action = parse(switchAction, rawAction);
    parse(confirmation, body);
    return mutate(
      this.context,
      request,
      "sources.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        if (key !== "fixture") throw new ForbiddenException();
        const status = action === "pause" ? "paused" : "enabled";
        const changed = await tx.collectionProvider.updateMany({
          where: {
            key,
            status: {
              in: action === "pause" ? ["enabled"] : ["paused", "disabled"],
            },
          },
          data: {
            status,
            ...(action === "resume" ? { consecutiveAuthFailures: 0 } : {}),
            updatedAt: new Date(),
          },
        });
        if (!changed.count) throw new ConflictException();
        await audit(
          tx,
          actor.id,
          "collection.provider." + action,
          "collection_provider",
          null,
          { key, status },
        );
        return { key, status };
      },
    );
  }

  @Post("schedules")
  @HttpCode(200)
  @ApiJsonBody(newSchedule)
  @ApiCollectionResponse(collectionResponses.schedule)
  async createSchedule(@Req() request: FastifyRequest, @Body() body: unknown) {
    const { methodologyVersionId } = parse(newSchedule, body);
    return mutate(
      this.context,
      request,
      "sources.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        const [methodology] = await tx.$queryRaw<{ calendarId: string }[]>`
        SELECT version.calendar_id AS "calendarId"
        FROM methodology_versions version
        WHERE version.id = ${methodologyVersionId}::uuid
          AND version.approved_at <= statement_timestamp()
          AND NOT EXISTS (
            SELECT 1 FROM methodology_versions newer WHERE newer.calendar_id = version.calendar_id
              AND newer.version > version.version AND newer.approved_at <= statement_timestamp()
          )
      `;
        if (!methodology) throw new ConflictException();
        const previous = await tx.collectionSchedule.findMany({
          where: { calendarId: methodology.calendarId, enabled: true },
          select: { id: true },
        });
        const created = await tx.collectionSchedule.create({
          data: {
            calendarId: methodology.calendarId,
            methodologyVersionId,
            enabled: true,
          },
          select: { id: true, enabled: true },
        });
        await tx.collectionSchedule.updateMany({
          where: {
            calendarId: methodology.calendarId,
            enabled: true,
            id: { not: created.id },
          },
          data: { enabled: false },
        });
        for (const { id } of previous)
          await audit(
            tx,
            actor.id,
            "collection.schedule.supersede",
            "collection_schedule",
            id,
            {
              replacementId: created.id,
            },
          );
        await audit(
          tx,
          actor.id,
          "collection.schedule.create",
          "collection_schedule",
          created.id,
          {
            methodologyVersionId,
          },
        );
        return created;
      },
    );
  }

  @Get("authorizations")
  @ApiOffsetPage()
  @ApiQuery({ name: "recordingId", schema: { type: "string", format: "uuid" } })
  @ApiCollectionResponse(collectionResponses.authorizations)
  async authorizations(
    @Req() request: FastifyRequest,
    @Query() query: unknown,
  ) {
    await this.context.authorize(request, "sources.manage");
    const { recordingId, limit = 20, offset = 0 } = parse(sourceQuery, query);
    const rows = await this.context.database.$queryRaw<
      CollectionAuthorization[]
    >`
      SELECT rights.id, rights.recording_id AS "recordingId", rights.source,
        rights.valid_from AS "validFrom", rights.valid_until AS "validUntil",
        revocation.revoked_at AS "revokedAt"
      FROM source_authorization_versions rights
      LEFT JOIN collection_source_revocations revocation ON revocation.authorization_id = rights.id
      WHERE rights.recording_id = ${recordingId}::uuid
      ORDER BY rights.valid_from DESC, rights.id
      LIMIT ${limit + 1} OFFSET ${offset}
    `;
    return page(rows, limit, offset);
  }

  @Post("authorizations/:id/revoke")
  @HttpCode(200)
  @ApiParam({ name: "id", schema: { type: "string", format: "uuid" } })
  @ApiJsonBody(revokeSource)
  @ApiCollectionResponse(collectionResponses.revoked)
  async revokeAuthorization(
    @Req() request: FastifyRequest,
    @Param("id") rawId: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, rawId);
    const { reason } = parse(revokeSource, body);
    return mutate(
      this.context,
      request,
      "sources.manage",
      async (tx, actor) => {
        const authorization = found(
          await tx.sourceAuthorizationVersion.findUnique({
            where: { id },
            select: { id: true, source: true },
          }),
        );
        const revoked = await tx.collectionSourceRevocation.create({
          data: { authorizationId: id, actorId: actor.id, reason },
          select: { revokedAt: true },
        });
        await audit(
          tx,
          actor.id,
          "collection.authorization.revoke",
          "source_authorization",
          id,
          {
            source: authorization.source,
          },
        );
        return { id, revokedAt: revoked.revokedAt };
      },
    );
  }

  @Post("schedules/:id/:action")
  @HttpCode(200)
  @ApiParam({ name: "id", schema: { type: "string", format: "uuid" } })
  @ApiParam({ name: "action", enum: switchAction.options })
  @ApiJsonBody(confirmation)
  @ApiCollectionResponse(collectionResponses.schedule)
  async updateSchedule(
    @Req() request: FastifyRequest,
    @Param("id") rawId: string,
    @Param("action") rawAction: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, rawId);
    const action = parse(switchAction, rawAction);
    parse(confirmation, body);
    return mutate(
      this.context,
      request,
      "collection.manage",
      async (tx, actor) => {
        await requireFixture(tx, this.context);
        const enabled = action === "resume";
        const changed = await tx.$executeRaw`
          UPDATE collection_schedules schedule SET enabled = ${enabled}
          FROM methodology_versions version
          WHERE schedule.id = ${id}::uuid AND NOT schedule.enabled = ${enabled}
            AND version.id = schedule.methodology_version_id
            AND (NOT ${enabled} OR (
              version.approved_at <= statement_timestamp() AND NOT EXISTS (
                SELECT 1 FROM methodology_versions newer WHERE newer.calendar_id = version.calendar_id
                  AND newer.version > version.version AND newer.approved_at <= statement_timestamp()
              )
            ))
        `;
        if (!changed) {
          found(
            await tx.collectionSchedule.findUnique({
              where: { id },
              select: { id: true },
            }),
          );
          throw new ConflictException();
        }
        await audit(
          tx,
          actor.id,
          "collection.schedule." + action,
          "collection_schedule",
          id,
          { enabled },
        );
        return { id, enabled };
      },
    );
  }
}
