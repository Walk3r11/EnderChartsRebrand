import { NotFoundException } from "@nestjs/common";
import type { DatabaseClient } from "@endercharts/database";

import {
  coverageTotals,
  historyMetrics,
  rankStatistics,
  type ChartKey,
} from "./contract.js";

type Dataset = "authorized" | "fixture";
type PublishedStatus = "finalized" | "corrected";

interface PublicationRow {
  id: string;
  date: string;
  status: PublishedStatus;
  methodologyVersion: number;
}

interface EditionRow extends PublicationRow {
  chart: ChartKey;
  publishedAt: string;
  coverage: unknown;
  entries: {
    rank: number;
    subject: {
      id: string;
      type: "track" | "release-family";
      slug: string;
      title: string;
    };
    metrics: unknown;
  }[];
}

function publicationDetails({ methodologyVersion, status }: PublicationRow) {
  return {
    methodologyVersion,
    correctionReason:
      status === "corrected"
        ? "The edition was recalculated after a change to its chart inputs."
        : null,
  };
}

/** Query the authoritative pointer and its page in one PostgreSQL snapshot. */
export async function publicEdition(
  db: DatabaseClient,
  dataset: Dataset,
  chart: ChartKey,
  date: string | null,
  after: number,
  limit: number,
) {
  const [edition] = await db.$queryRaw<EditionRow[]>`
    WITH approved AS (
      SELECT pub.edition_id AS id, pub.status,
        to_char(pub.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt",
        c.key AS chart, to_char(period.chart_date, 'YYYY-MM-DD') AS date, e.coverage,
        methodology.version AS "methodologyVersion"
      FROM chart_publication_heads head
      JOIN chart_definitions c ON c.id = head.chart_definition_id
      JOIN tracking_periods period ON period.id = head.period_id
      JOIN methodology_versions methodology ON methodology.id = period.methodology_version_id
      JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
        AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
      JOIN chart_editions e ON e.id = head.edition_id
      WHERE c.key = ${chart} AND pub.status IN ('finalized', 'corrected')
        AND starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
        AND (${date}::date IS NULL OR period.chart_date = ${date}::date)
        AND NOT EXISTS (
          SELECT 1 FROM chart_entries k
          LEFT JOIN tracks t ON t.id = k.track_id
          LEFT JOIN release_families r ON r.id = k.release_family_id
          WHERE k.edition_id = e.id AND (
            (k.track_id IS NOT NULL AND (
              t.published_at IS NULL OR t.published_at > statement_timestamp() OR t.archived_at IS NOT NULL
            ))
            OR (k.release_family_id IS NOT NULL AND (
              r.published_at IS NULL OR r.published_at > statement_timestamp() OR r.archived_at IS NOT NULL
            ))
          )
        )
      ORDER BY period.chart_date DESC
      LIMIT 1
    )
    SELECT approved.*, coalesce((
      SELECT jsonb_agg(page.body ORDER BY page.rank)
      FROM (
        SELECT entry.rank, jsonb_build_object(
          'rank', entry.rank,
          'subject', jsonb_build_object(
            'id', coalesce(track.id, family.id),
            'type', CASE WHEN track.id IS NOT NULL THEN 'track' ELSE 'release-family' END,
            'slug', coalesce(track.slug, family.slug),
            'title', coalesce(track.title, family.title)
          ),
          'metrics', entry.metrics
        ) AS body
        FROM chart_entries entry
        LEFT JOIN tracks track ON track.id = entry.track_id
        LEFT JOIN release_families family ON family.id = entry.release_family_id
        WHERE entry.edition_id = approved.id AND entry.rank > ${after}
        ORDER BY entry.rank
        LIMIT ${limit + 1}
      ) page
    ), '[]'::jsonb) AS entries
    FROM approved
  `;
  if (!edition) throw new NotFoundException("Published edition not found.");
  const items = edition.entries
    .slice(0, limit)
    .map(({ rank, subject, metrics }) => ({
      rank,
      subject,
      ...rankStatistics(metrics),
    }));
  return {
    chart: edition.chart,
    date: edition.date,
    editionId: edition.id,
    status: edition.status,
    ...publicationDetails(edition),
    publishedAt: edition.publishedAt,
    coverage: coverageTotals(edition.coverage),
    items,
    nextAfterRank:
      edition.entries.length > limit ? (items.at(-1)?.rank ?? null) : null,
  };
}

export async function publicArchive(
  db: DatabaseClient,
  dataset: Dataset,
  chart: ChartKey,
  before: string | null,
  limit: number,
) {
  const rows = await db.$queryRaw<PublicationRow[]>`
    SELECT head.edition_id AS id, to_char(period.chart_date, 'YYYY-MM-DD') AS date, pub.status,
      methodology.version AS "methodologyVersion"
    FROM chart_publication_heads head
    JOIN chart_definitions c ON c.id = head.chart_definition_id
    JOIN tracking_periods period ON period.id = head.period_id
    JOIN methodology_versions methodology ON methodology.id = period.methodology_version_id
    JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
      AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
    WHERE c.key = ${chart} AND pub.status IN ('finalized', 'corrected')
      AND starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
      AND (${before}::date IS NULL OR period.chart_date < ${before}::date)
      AND NOT EXISTS (
        SELECT 1 FROM chart_entries k
        LEFT JOIN tracks t ON t.id = k.track_id
        LEFT JOIN release_families r ON r.id = k.release_family_id
        WHERE k.edition_id = head.edition_id AND (
          (k.track_id IS NOT NULL AND (
            t.published_at IS NULL OR t.published_at > statement_timestamp() OR t.archived_at IS NOT NULL
          ))
          OR (k.release_family_id IS NOT NULL AND (
            r.published_at IS NULL OR r.published_at > statement_timestamp() OR r.archived_at IS NOT NULL
          ))
        )
      )
    ORDER BY period.chart_date DESC
    LIMIT ${limit + 1}
  `;
  return {
    chart,
    items: rows.slice(0, limit).map((row) => ({
      editionId: row.id,
      date: row.date,
      status: row.status,
      ...publicationDetails(row),
    })),
    nextBefore: rows.length > limit ? (rows[limit - 1]?.date ?? null) : null,
  };
}

interface HistoryRow extends PublicationRow {
  metrics: unknown;
  rank: number | null;
}
type HistoryKind = "track-streams" | "track-ranks" | "release-streams";

/**
 * Feed all historical results from one chart per subject type, using the
 * edition's frozen metric basis for tracks that did not obtain a rank.
 */
export async function publicSubjectHistory(
  db: DatabaseClient,
  dataset: Dataset,
  kind: HistoryKind,
  subjectId: string,
  before: string | null,
  limit: number,
) {
  const release = kind === "release-streams";
  const chart = release ? "ender-200" : "ender-hot-100";
  const metricsKey = release ? "releases" : "tracks";
  const ranks = kind === "track-ranks";
  const [result] = await db.$queryRaw<{ entries: HistoryRow[] }[]>`
    WITH subject AS (
      SELECT r.family_id AS id
      FROM releases r JOIN release_families f ON f.id = r.family_id
      WHERE ${release} AND r.id = ${subjectId}::uuid AND r.kind IN ('album', 'ep')
        AND r.published_at <= statement_timestamp() AND r.archived_at IS NULL
        AND f.published_at <= statement_timestamp() AND f.archived_at IS NULL
      UNION ALL
      SELECT t.id FROM tracks t
      WHERE NOT ${release} AND t.id = ${subjectId}::uuid
        AND t.published_at <= statement_timestamp() AND t.archived_at IS NULL
    )
    SELECT coalesce((
      SELECT jsonb_agg(to_jsonb(page) ORDER BY page.date DESC)
      FROM (
        SELECT head.edition_id AS id, to_char(p.chart_date, 'YYYY-MM-DD') AS date, pub.status, entry.rank,
          methodology.version AS "methodologyVersion",
          CASE WHEN ${ranks} THEN entry.metrics ELSE streams.metrics END AS metrics
        FROM chart_publication_heads head
        JOIN chart_definitions c ON c.id = head.chart_definition_id
        JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
          AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
        JOIN tracking_periods p ON p.id = head.period_id
        JOIN methodology_versions methodology ON methodology.id = p.methodology_version_id
        JOIN chart_editions e ON e.id = head.edition_id
        LEFT JOIN chart_entries entry
          ON ${ranks} AND entry.edition_id = head.edition_id AND entry.track_id = subject.id
        LEFT JOIN LATERAL (
          SELECT pair.value -> 1 AS metrics
          FROM jsonb_array_elements(coalesce(e.metric_basis -> 'dailyMetrics' -> ${metricsKey}::text, '[]'::jsonb)) pair(value)
          WHERE NOT ${ranks} AND pair.value ->> 0 = subject.id::text
          LIMIT 1
        ) streams ON true
        WHERE c.key = ${chart} AND pub.status IN ('finalized', 'corrected')
          AND (${before}::date IS NULL OR p.chart_date < ${before}::date)
          AND ((${ranks} AND entry.rank IS NOT NULL) OR (NOT ${ranks} AND streams.metrics IS NOT NULL))
          AND NOT EXISTS (
            SELECT 1 FROM chart_entries k
            LEFT JOIN tracks t ON t.id = k.track_id
            LEFT JOIN release_families r ON r.id = k.release_family_id
            WHERE k.edition_id = head.edition_id AND (
              (k.track_id IS NOT NULL AND (
                t.published_at IS NULL OR t.published_at > statement_timestamp() OR t.archived_at IS NOT NULL
              ))
              OR (k.release_family_id IS NOT NULL AND (
                r.published_at IS NULL OR r.published_at > statement_timestamp() OR r.archived_at IS NOT NULL
              ))
            )
          )
        ORDER BY p.chart_date DESC
        LIMIT ${limit + 1}
      ) page
    ), '[]'::jsonb) AS entries
    FROM subject
    WHERE starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
  `;
  if (!result) throw new NotFoundException("Published subject not found.");
  const rows = result.entries;

  const items = rows.slice(0, limit).map((row) => ({
    editionId: row.id,
    date: row.date,
    editionStatus: row.status,
    ...publicationDetails(row),
    ...(ranks
      ? { rank: row.rank, ...rankStatistics(row.metrics) }
      : historyMetrics(row.metrics)),
  }));
  return {
    subjectId,
    chart,
    items,
    nextBefore: rows.length > limit ? (rows[limit - 1]?.date ?? null) : null,
  };
}
