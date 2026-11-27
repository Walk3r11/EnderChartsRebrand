import { Controller, Get, Inject, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import { API_CONTEXT, type ApiContext } from "../context.js";

type Day = { date: string; streams: string; verifiedTracks: number };
type Overview = {
  catalog: {
    artists: number;
    tracks: number;
    trackedSongs: number;
    albums: number;
    eps: number;
  };
  history: Day[];
  coverage: {
    date: string;
    chart: string;
    expected: number;
    verified: number;
  } | null;
  pendingAnomalies: number;
  failedImports: number;
  recentPublications: {
    chart: string;
    date: string;
    status: string;
    publishedAt: string;
    editionId: string;
  }[];
  recentActivity: { action: string; entityType: string; createdAt: string }[];
};

@ApiTags("Administration: overview")
@ApiCookieAuth()
@Controller("api/v1/admin/overview")
export class OverviewController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  async read(@Req() request: FastifyRequest) {
    await this.context.authorize(request, "collection.read");
    const [row] = await this.context.database.$queryRaw<Overview[]>`
      WITH recent_heads AS (
        SELECT p.chart_date, e.metric_basis
        FROM chart_publication_heads h
        JOIN chart_definitions c ON c.id = h.chart_definition_id AND c.key = 'ender-hot-100'
        JOIN tracking_periods p ON p.id = h.period_id
        JOIN chart_editions e ON e.id = h.edition_id
        ORDER BY p.chart_date DESC LIMIT 30
      ), verified_history AS (
        SELECT to_char(h.chart_date, 'YYYY-MM-DD') AS date,
          sum((metric.value -> 1 ->> 'combined')::numeric)::text AS streams,
          count(*)::int AS "verifiedTracks"
        FROM recent_heads h
        CROSS JOIN LATERAL jsonb_array_elements(h.metric_basis #> '{dailyMetrics,tracks}') metric(value)
        WHERE metric.value -> 1 ->> 'status' = 'verified'
          AND metric.value -> 1 ->> 'combined' ~ '^[0-9]{1,100}$'
        GROUP BY h.chart_date
      ), latest_candidate AS (
        SELECT c.key AS chart, to_char(p.chart_date, 'YYYY-MM-DD') AS date, e.coverage
        FROM chart_editions e
        JOIN chart_definitions c ON c.id = e.chart_definition_id AND c.key = 'ender-hot-100'
        JOIN tracking_periods p ON p.id = e.period_id
        ORDER BY p.chart_date DESC, e.revision DESC LIMIT 1
      ), recent_publications AS (
        SELECT c.key AS chart, to_char(p.chart_date, 'YYYY-MM-DD') AS date, r.status,
          r.published_at AS "publishedAt", r.edition_id AS "editionId"
        FROM chart_publications r
        JOIN chart_definitions c ON c.id = r.chart_definition_id
        JOIN tracking_periods p ON p.id = r.period_id
        ORDER BY r.published_at DESC, r.id DESC LIMIT 8
      ), recent_activity AS (
        SELECT action, entity_type AS "entityType", created_at AS "createdAt"
        FROM admin_audit_events ORDER BY created_at DESC, id DESC LIMIT 12
      )
      SELECT jsonb_build_object(
        'artists', (SELECT count(*)::int FROM artists WHERE archived_at IS NULL),
        'tracks', (SELECT count(*)::int FROM tracks WHERE archived_at IS NULL),
        'trackedSongs', (SELECT count(DISTINCT a.track_id)::int FROM track_recording_assignments a
          JOIN tracks t ON t.id = a.track_id AND t.archived_at IS NULL
          JOIN platform_recordings r ON r.id = a.recording_id AND r.archived_at IS NULL
          WHERE a.is_primary AND (now() AT TIME ZONE 'UTC')::date <@ daterange(a.effective_from, a.effective_until)),
        'albums', (SELECT count(*)::int FROM releases WHERE kind = 'album' AND archived_at IS NULL),
        'eps', (SELECT count(*)::int FROM releases WHERE kind = 'ep' AND archived_at IS NULL)
      ) AS catalog,
      coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.date DESC) FROM verified_history h), '[]'::jsonb) AS history,
      (SELECT jsonb_build_object('chart', chart, 'date', date,
        'expected', coverage #> '{recordings,expected}', 'verified', coverage #> '{recordings,verified}'
      ) FROM latest_candidate) AS coverage,
      coalesce((SELECT jsonb_array_length(coverage -> 'blockingAnomalies') FROM latest_candidate), 0) AS "pendingAnomalies",
      (SELECT count(*)::int FROM stream_import_batches WHERE status = 'invalid') AS "failedImports",
      coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."publishedAt" DESC) FROM recent_publications r), '[]'::jsonb) AS "recentPublications",
      coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a."createdAt" DESC) FROM recent_activity a), '[]'::jsonb) AS "recentActivity"
    `;
    if (!row) throw new Error("Overview was unavailable.");
    return {
      ...row,
      latest: row.history[0] ?? null,
      failedCollectionJobs: null,
    };
  }
}
