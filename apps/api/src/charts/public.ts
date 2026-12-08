import { NotFoundException } from "@nestjs/common";
import { Prisma, type DatabaseClient } from "@endercharts/database";

import {
  coverageTotals,
  historyMetrics,
  rankStatistics,
  type ChartKey,
} from "./contract.js";

type Dataset = "authorized" | "fixture";
type PublishedStatus = "finalized" | "corrected";

// The earliest affected boundary per calendar is enough to hold later editions.
// Compute it once per statement in the same snapshot as the publication heads.
const withdrawnBoundaries = Prisma.sql`
  withdrawn_boundaries AS MATERIALIZED (
    SELECT evidence.calendar_id, min(evidence.cutoff_at) AS first_cutoff
    FROM collection_source_revocations revoked
    JOIN stream_snapshots snapshot ON snapshot.authorization_id = revoked.authorization_id
    JOIN snapshot_decisions decision ON decision.observation_id = snapshot.id
    JOIN snapshot_slots slot ON slot.id = snapshot.slot_id
    JOIN tracking_boundaries evidence ON evidence.id = slot.boundary_id
    GROUP BY evidence.calendar_id
  )
`;

// All public projections use the same visibility gate and transaction clock.
const publishedHead = Prisma.sql`
  pub.status IN ('finalized', 'corrected')
  AND NOT EXISTS (
    SELECT 1
    FROM tracking_periods period
    JOIN tracking_boundaries closing ON closing.id = period.closing_boundary_id
    JOIN withdrawn_boundaries withdrawn ON withdrawn.calendar_id = period.calendar_id
    WHERE period.id = head.period_id AND withdrawn.first_cutoff <= closing.cutoff_at
  )
  AND NOT EXISTS (
    SELECT 1 FROM chart_entries entry
    LEFT JOIN tracks track ON track.id = entry.track_id
    LEFT JOIN release_families family ON family.id = entry.release_family_id
    WHERE entry.edition_id = head.edition_id AND (
      (entry.track_id IS NOT NULL AND (
        track.published_at IS NULL OR track.published_at > transaction_timestamp() OR track.archived_at IS NOT NULL
      ))
      OR (entry.release_family_id IS NOT NULL AND (
        family.published_at IS NULL OR family.published_at > transaction_timestamp() OR family.archived_at IS NOT NULL
      ))
    )
  )
`;

// Prefer a standard edition available by the chart date, then the earliest dated
// alternative. The rank and streams still belong to the family.
const representativeRelease = Prisma.sql`
  SELECT r.id, r.slug
  FROM releases r
  WHERE r.family_id = family.id AND r.kind IN ('album', 'ep')
    AND r.release_date <= period.chart_date
    AND r.published_at <= transaction_timestamp() AND r.archived_at IS NULL
  ORDER BY (r.edition = 'standard') DESC, r.release_date, r.id
  LIMIT 1
`;

interface PublicationRow {
  id: string;
  date: string;
  status: PublishedStatus;
  revision: number;
  methodologyVersion: number;
}

interface EditionRow extends PublicationRow {
  chart: ChartKey;
  publishedAt: string;
  previousDate: string | null;
  nextDate: string | null;
  coverage: unknown;
  entries: {
    rank: number;
    subject: {
      id: string;
      type: "track" | "release-family";
      slug: string;
      title: string;
      artworkRef?: string;
      artworkWidth?: number;
      artists: {
        id: string;
        slug: string;
        displayName: string;
        role: string;
      }[];
      release: { id: string; slug: string } | null;
    };
    metrics: unknown;
  }[];
}

function publicationDetails({
  revision,
  methodologyVersion,
  status,
}: PublicationRow) {
  return {
    revision,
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
    WITH ${withdrawnBoundaries}, visible_heads AS MATERIALIZED (
      SELECT pub.edition_id AS id, pub.status, e.revision,
        to_char(pub.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt",
        c.key AS chart, period.chart_date, e.coverage,
        methodology.version AS "methodologyVersion"
      FROM chart_publication_heads head
      JOIN chart_definitions c ON c.id = head.chart_definition_id
      JOIN tracking_periods period ON period.id = head.period_id
      JOIN methodology_versions methodology ON methodology.id = period.methodology_version_id
      JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
        AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
      JOIN chart_editions e ON e.id = head.edition_id
      WHERE c.key = ${chart} AND ${publishedHead}
        AND starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
    ), approved AS (
      SELECT * FROM visible_heads
      WHERE (${date}::date IS NULL OR chart_date = ${date}::date)
      ORDER BY chart_date DESC
      LIMIT 1
    )
    SELECT period.*, to_char(period.chart_date, 'YYYY-MM-DD') AS date,
      (
        SELECT to_char(chart_date, 'YYYY-MM-DD') FROM visible_heads
        WHERE chart_date < period.chart_date
        ORDER BY chart_date DESC LIMIT 1
      ) AS "previousDate",
      (
        SELECT to_char(chart_date, 'YYYY-MM-DD') FROM visible_heads
        WHERE chart_date > period.chart_date
        ORDER BY chart_date LIMIT 1
      ) AS "nextDate",
      coalesce((
      SELECT jsonb_agg(page.body ORDER BY page.rank)
      FROM (
        SELECT entry.rank, jsonb_build_object(
          'rank', entry.rank,
          'subject', jsonb_build_object(
            'id', coalesce(track.id, family.id),
            'type', CASE WHEN track.id IS NOT NULL THEN 'track' ELSE 'release-family' END,
            'slug', coalesce(track.slug, family.slug),
            'title', coalesce(track.title, family.title),
            'artists', coalesce(artists.credits, '[]'::jsonb),
            'release', CASE WHEN release.id IS NOT NULL THEN
              jsonb_build_object('id', release.id, 'slug', release.slug)
            END
          ) || CASE WHEN media.id IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('artworkRef', media.id, 'artworkWidth', media.width) END,
          'metrics', entry.metrics
        ) AS body
        FROM (
          SELECT rank, track_id, release_family_id, metrics
          FROM chart_entries
          WHERE edition_id = period.id AND rank > ${after}
          ORDER BY rank
          LIMIT ${limit + 1}
        ) entry
        LEFT JOIN tracks track ON track.id = entry.track_id
        LEFT JOIN release_families family ON family.id = entry.release_family_id
        LEFT JOIN LATERAL (
          ${representativeRelease}
        ) release ON true
        LEFT JOIN LATERAL (
          SELECT f.id FROM release_track_attributions a
          JOIN release_families f ON f.id = a.family_id
          WHERE a.track_id = track.id
            AND a.effective_from <= period.chart_date
            AND (a.effective_until IS NULL OR a.effective_until > period.chart_date)
            AND f.archived_at IS NULL AND f.published_at <= transaction_timestamp()
          ORDER BY a.effective_from DESC, a.id LIMIT 1
        ) credited_family ON true
        LEFT JOIN LATERAL (
          SELECT r.id FROM releases r
          WHERE r.family_id = credited_family.id
            AND r.archived_at IS NULL AND r.published_at <= transaction_timestamp()
          ORDER BY (r.edition = 'standard') DESC, r.release_date, r.id LIMIT 1
        ) credited_release ON true
        LEFT JOIN LATERAL (
          SELECT image.id, image.width FROM artwork_assets image
          WHERE image.slot = 'cover' AND image.status = 'active' AND (
            image.track_id = track.id OR image.release_family_id = family.id
            OR image.release_family_id = credited_family.id
            OR image.release_id = release.id OR image.release_id = credited_release.id
          )
          ORDER BY (image.track_id IS NULL), (image.release_family_id IS NULL), image.id
          LIMIT 1
        ) media ON true
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object(
            'id', credit.id, 'slug', credit.slug, 'displayName', credit.display_name, 'role', credit.role
          ) ORDER BY credit.position) AS credits
          FROM (
            SELECT a.id, a.slug, a.display_name, c.position, c.role
            FROM (
              SELECT artist_id, position, role FROM track_artist_credits WHERE track_id = track.id
              UNION ALL
              SELECT artist_id, position, role FROM release_artist_credits WHERE release_id = release.id
            ) c
            JOIN artists a ON a.id = c.artist_id
            WHERE a.published_at <= transaction_timestamp() AND a.archived_at IS NULL
            ORDER BY c.position
            LIMIT 32
          ) credit
        ) artists ON true
      ) page
    ), '[]'::jsonb) AS entries
    FROM approved period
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
    previousDate: edition.previousDate,
    nextDate: edition.nextDate,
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
    WITH ${withdrawnBoundaries}
    SELECT head.edition_id AS id, to_char(period.chart_date, 'YYYY-MM-DD') AS date, pub.status, e.revision,
      methodology.version AS "methodologyVersion"
    FROM chart_publication_heads head
    JOIN chart_definitions c ON c.id = head.chart_definition_id
    JOIN tracking_periods period ON period.id = head.period_id
    JOIN methodology_versions methodology ON methodology.id = period.methodology_version_id
    JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
      AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
    JOIN chart_editions e ON e.id = head.edition_id
    WHERE c.key = ${chart} AND ${publishedHead}
      AND starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
      AND (${before}::date IS NULL OR period.chart_date < ${before}::date)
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
type HistoryKind =
  "track-streams" | "track-ranks" | "release-streams" | "release-ranks";

/**
 * Feed all historical results from one chart per subject type, using the
 * edition's frozen metric basis for tracks that did not obtain a rank.
 */
export async function publicSubjectHistory(
  db: Pick<DatabaseClient, "$queryRaw">,
  dataset: Dataset,
  kind: HistoryKind,
  subjectId: string,
  before: string | null,
  limit: number,
) {
  const release = kind === "release-streams" || kind === "release-ranks";
  const chart = release ? "ender-200" : "ender-hot-100";
  const metricsKey = release ? "releases" : "tracks";
  const ranks = kind === "track-ranks" || kind === "release-ranks";
  const [result] = await db.$queryRaw<{ entries: HistoryRow[] }[]>`
    WITH ${withdrawnBoundaries}, subject AS (
      SELECT r.family_id AS id
      FROM releases r JOIN release_families f ON f.id = r.family_id
      WHERE ${release} AND r.id = ${subjectId}::uuid AND r.kind IN ('album', 'ep')
        AND r.published_at <= transaction_timestamp() AND r.archived_at IS NULL
        AND f.published_at <= transaction_timestamp() AND f.archived_at IS NULL
      UNION ALL
      SELECT t.id FROM tracks t
      WHERE NOT ${release} AND t.id = ${subjectId}::uuid
        AND t.published_at <= transaction_timestamp() AND t.archived_at IS NULL
    )
    SELECT coalesce((
      SELECT jsonb_agg(to_jsonb(page) ORDER BY page.date DESC)
      FROM (
        SELECT head.edition_id AS id, to_char(p.chart_date, 'YYYY-MM-DD') AS date, pub.status, e.revision, entry.rank,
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
          ON ${ranks} AND entry.edition_id = head.edition_id
          AND (
            (${release} AND entry.release_family_id = subject.id)
            OR (NOT ${release} AND entry.track_id = subject.id)
          )
        LEFT JOIN LATERAL (
          SELECT pair.value -> 1 AS metrics
          FROM jsonb_array_elements(coalesce(e.metric_basis -> 'dailyMetrics' -> ${metricsKey}::text, '[]'::jsonb)) pair(value)
          WHERE NOT ${ranks} AND pair.value ->> 0 = subject.id::text
          LIMIT 1
        ) streams ON true
        WHERE c.key = ${chart} AND ${publishedHead}
          AND (${before}::date IS NULL OR p.chart_date < ${before}::date)
          AND ((${ranks} AND entry.rank IS NOT NULL) OR (NOT ${ranks} AND streams.metrics IS NOT NULL))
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

export function publicCombinedHistory(
  db: DatabaseClient,
  dataset: Dataset,
  subject: "track" | "release",
  subjectId: string,
  streamsBefore: string | null,
  ranksBefore: string | null,
  limit: number,
) {
  // Both projections must see the same heads if a correction commits mid-read.
  return db.$transaction(
    async (snapshot) => {
      const streams = await publicSubjectHistory(
        snapshot,
        dataset,
        `${subject}-streams`,
        subjectId,
        streamsBefore,
        limit,
      );
      const ranks = await publicSubjectHistory(
        snapshot,
        dataset,
        `${subject}-ranks`,
        subjectId,
        ranksBefore,
        limit,
      );
      return { streams, ranks };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

interface ArtistAppearance {
  editionId: string;
  date: string;
  status: PublishedStatus;
  entries: {
    rank: number;
    subject: {
      id: string;
      type: "track" | "release-family";
      slug: string;
      title: string;
      release: { id: string; slug: string } | null;
    };
  }[];
}

/** The artist index groups existing chart positions and retains the chart's ranks. */
export async function publicArtistAppearances(
  db: DatabaseClient,
  dataset: Dataset,
  artistId: string,
  chart: ChartKey,
  before: string | null,
  limit: number,
) {
  const [result] = await db.$queryRaw<{ items: ArtistAppearance[] }[]>`
    WITH ${withdrawnBoundaries}, public_artist AS (
      SELECT id
      FROM artists
      WHERE id = ${artistId}::uuid
        AND published_at <= transaction_timestamp() AND archived_at IS NULL
        AND starts_with(current_database(), 'endercharts_fixture_') = ${dataset === "fixture"}
    )
    SELECT coalesce((
      SELECT jsonb_agg(to_jsonb(page) ORDER BY page.date DESC)
      FROM (
        SELECT head.edition_id AS "editionId", to_char(period.chart_date, 'YYYY-MM-DD') AS date,
          pub.status, matches.entries
        FROM chart_publication_heads head
        JOIN chart_definitions c ON c.id = head.chart_definition_id
        JOIN tracking_periods period ON period.id = head.period_id
        JOIN chart_publications pub ON pub.chart_definition_id = head.chart_definition_id
          AND pub.period_id = head.period_id AND pub.edition_id = head.edition_id
        JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object(
            'rank', entry.rank,
            'subject', jsonb_build_object(
              'id', coalesce(track.id, family.id),
              'type', CASE WHEN track.id IS NOT NULL THEN 'track' ELSE 'release-family' END,
              'slug', coalesce(track.slug, family.slug),
              'title', coalesce(track.title, family.title),
              'release', CASE WHEN release.id IS NOT NULL THEN
                jsonb_build_object('id', release.id, 'slug', release.slug)
              END
            )
          ) ORDER BY entry.rank) AS entries
          FROM chart_entries entry
          LEFT JOIN tracks track ON track.id = entry.track_id
          LEFT JOIN release_families family ON family.id = entry.release_family_id
          LEFT JOIN LATERAL (
            ${representativeRelease}
          ) release ON true
          WHERE entry.edition_id = head.edition_id AND (
            EXISTS (
              SELECT 1 FROM track_artist_credits credit
              WHERE credit.track_id = track.id AND credit.artist_id = public_artist.id
            ) OR EXISTS (
              SELECT 1 FROM release_artist_credits credit
              WHERE credit.release_id = release.id AND credit.artist_id = public_artist.id
            )
          )
        ) matches ON matches.entries IS NOT NULL
        WHERE c.key = ${chart} AND ${publishedHead}
          AND (${before}::date IS NULL OR period.chart_date < ${before}::date)
        ORDER BY period.chart_date DESC
        LIMIT ${limit + 1}
      ) page
    ), '[]'::jsonb) AS items
    FROM public_artist
  `;
  if (!result) throw new NotFoundException("Published artist not found.");
  const items = result.items.slice(0, limit);
  return {
    artistId,
    chart,
    items,
    nextBefore:
      result.items.length > limit ? (items.at(-1)?.date ?? null) : null,
  };
}
