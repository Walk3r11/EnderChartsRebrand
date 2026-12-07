import {
  calculateDaily,
  type ChartCoverage,
  type ChartKey,
  type Observation,
  type Platform,
  type ProvisionalCoveragePolicy,
  type RankedEntry,
  type RecordingInput,
  type StreamCounts,
} from "@endercharts/chart-engine";
import type {
  DatabaseClient,
  TransactionAccessCheck,
} from "@endercharts/database";
import {
  lockChartInputs,
  parseChartDate,
  type ChartDatabase,
} from "./calendar.js";
import type {
  Candidate,
  ChartStore,
  ChartTransaction,
  DayBasis,
  JsonValue,
  PublicationCommand,
  PublicationItem,
  PublicationRecord,
  StoredEdition,
} from "./ports.js";

export type ChartDataset = "authorized" | "fixture";

async function checkDataset(
  tx: ChartDatabase,
  dataset: ChartDataset,
): Promise<void> {
  const [row] = await tx.$queryRaw<
    { name: string }[]
  >`SELECT current_database()::text AS name`;
  const isFixture = row?.name.startsWith("endercharts_fixture_");
  if (!row || isFixture !== (dataset === "fixture")) {
    throw new Error("Chart dataset mode does not match this database");
  }
}

type PolicyRow = Omit<ProvisionalCoveragePolicy, "sevenDayStreamsAtLeast"> & {
  sevenDayStreamsAtLeast: string;
};
function readPolicy(
  policies: Partial<Record<ChartKey, PolicyRow>> | null,
  chart: ChartKey,
) {
  const policy = policies?.[chart];
  if (policy === undefined) return undefined;
  if (
    !/^(0|[1-9][0-9]{0,18})$/.test(policy.sevenDayStreamsAtLeast) ||
    typeof policy.sevenDayStreamsAtLeast !== "string"
  ) {
    throw new Error("Methodology has an invalid recent-gains threshold");
  }
  return {
    ...policy,
    sevenDayStreamsAtLeast: BigInt(policy.sevenDayStreamsAtLeast),
  };
}

type PeriodRow = {
  id: string;
  date: string;
  methodologyId: string;
  openingAt: string;
  closingAt: string;
  policies: Partial<Record<ChartKey, PolicyRow>> | null;
};
type MetricInputRow = {
  periodId: string;
  trackId: string;
  recordingId: string;
  platform: Platform;
  familyId: string | null;
  attributionId: string | null;
  assignmentId: string;
  baseline: boolean;
  previousId: string | null;
  previousSeries: string | null;
  previousCount: bigint | null;
  previousDecision: string | null;
  currentId: string | null;
  currentSeries: string | null;
  currentCount: bigint | null;
  currentDecision: string | null;
};
type MissingAttribution = {
  periodId: string;
  trackId: string;
  familyId: string;
};

function observation(
  id: string | null,
  series: string | null,
  count: bigint | null,
  methodology: string,
): Observation | null {
  if (!id || !series || count === null) return null;
  return { id, series: `${methodology}:${series}`, count };
}

async function readDays(
  tx: ChartDatabase,
  dataset: ChartDataset,
  chart: ChartKey,
  through: string | undefined,
): Promise<DayBasis[]> {
  if (through !== undefined) parseChartDate(through);
  const periods = await tx.$queryRaw<PeriodRow[]>`
    SELECT p.id, p.chart_date::text AS date, m.id AS "methodologyId",
           to_char(ob.cutoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "openingAt",
           to_char(cb.cutoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "closingAt",
           m.provisional_policy AS policies
    FROM chart_definitions c
    JOIN tracking_periods p ON p.calendar_id = c.calendar_id
    JOIN methodology_versions m ON m.id = p.methodology_version_id AND m.approved_at IS NOT NULL
    JOIN tracking_boundaries ob ON ob.id = p.opening_boundary_id
    JOIN tracking_boundaries cb ON cb.id = p.closing_boundary_id
    WHERE c.key = ${chart} AND (${through ?? null}::date IS NULL OR p.chart_date <= ${through ?? null}::date)
    ORDER BY p.chart_date
  `;
  if (!periods.length) return [];

  const inputs = await tx.$queryRaw<MetricInputRow[]>`
    WITH days AS (
      SELECT p.*, cb.cutoff_at AS closes_at
      FROM tracking_periods p
      JOIN chart_definitions c ON c.calendar_id = p.calendar_id AND c.key = ${chart}
      JOIN tracking_boundaries cb ON cb.id = p.closing_boundary_id
      WHERE (${through ?? null}::date IS NULL OR p.chart_date <= ${through ?? null}::date)
    )
    SELECT p.id AS "periodId", a.id AS "assignmentId", a.track_id AS "trackId",
           a.recording_id AS "recordingId", a.platform::text AS platform,
           f.id AS "familyId", attr.id AS "attributionId",
           (a.effective_from = p.chart_date OR (p0.id IS NOT NULL AND
             p0.methodology_version_id <> p.methodology_version_id)) AS baseline,
           previous.observation_id AS "previousId", previous.series_key AS "previousSeries",
           previous.count AS "previousCount", previous.decision_id AS "previousDecision",
           current.observation_id AS "currentId", current.series_key AS "currentSeries",
           current.count AS "currentCount", current.decision_id AS "currentDecision"
    FROM days p
    LEFT JOIN tracking_periods p0 ON p0.calendar_id = p.calendar_id AND p0.chart_date = p.chart_date - 1
    JOIN track_recording_assignments a ON a.is_primary AND a.effective_from <= p.chart_date
         AND (a.effective_until IS NULL OR p.chart_date < a.effective_until)
    JOIN tracks t ON t.id = a.track_id AND (t.archived_at IS NULL OR t.archived_at >= p.closes_at)
    JOIN platform_recordings r ON r.id = a.recording_id
         AND (r.archived_at IS NULL OR r.archived_at >= p.closes_at)
    LEFT JOIN release_track_attributions attr ON attr.track_id = t.id AND attr.effective_from <= p.chart_date
         AND (attr.effective_until IS NULL OR p.chart_date < attr.effective_until)
    LEFT JOIN release_families f ON f.id = attr.family_id
         AND (f.archived_at IS NULL OR f.archived_at >= p.closes_at)
         AND EXISTS (SELECT 1 FROM releases e JOIN release_tracks l ON l.release_id = e.id AND l.track_id = t.id
           WHERE e.family_id = f.id AND e.kind IN ('album', 'ep') AND e.release_date <= p.chart_date
           AND (e.archived_at IS NULL OR e.archived_at >= p.closes_at))
    LEFT JOIN LATERAL (
      SELECT d.id AS decision_id, s.id AS observation_id, s.count, s.series_key
      FROM snapshot_slots slot
      CROSS JOIN LATERAL (
        SELECT id, observation_id FROM snapshot_decisions
        WHERE slot_id = slot.id ORDER BY sequence DESC LIMIT 1
      ) d
      LEFT JOIN stream_snapshots s ON s.id = d.observation_id AND s.validation_status = 'valid'
      LEFT JOIN source_authorization_versions g ON g.id = s.authorization_id AND g.may_publish
        AND NOT EXISTS (
          SELECT 1 FROM collection_source_revocations revoked WHERE revoked.authorization_id = g.id
        )
      WHERE slot.recording_id = a.recording_id AND slot.boundary_id = p.opening_boundary_id
        AND ((${dataset} = 'fixture' AND s.source = 'fixture') OR
             (${dataset} = 'authorized' AND s.source <> 'fixture' AND g.id IS NOT NULL))
    ) previous ON true
    LEFT JOIN LATERAL (
      SELECT d.id AS decision_id, s.id AS observation_id, s.count, s.series_key
      FROM snapshot_slots slot
      CROSS JOIN LATERAL (
        SELECT id, observation_id FROM snapshot_decisions
        WHERE slot_id = slot.id ORDER BY sequence DESC LIMIT 1
      ) d
      LEFT JOIN stream_snapshots s ON s.id = d.observation_id AND s.validation_status = 'valid'
      LEFT JOIN source_authorization_versions g ON g.id = s.authorization_id AND g.may_publish
        AND NOT EXISTS (
          SELECT 1 FROM collection_source_revocations revoked WHERE revoked.authorization_id = g.id
        )
      WHERE slot.recording_id = a.recording_id AND slot.boundary_id = p.closing_boundary_id
        AND ((${dataset} = 'fixture' AND s.source = 'fixture') OR
             (${dataset} = 'authorized' AND s.source <> 'fixture' AND g.id IS NOT NULL))
    ) current ON true
    ORDER BY p.chart_date, a.track_id, a.recording_id
  `;

  const missing =
    chart === "ender-200"
      ? await tx.$queryRaw<MissingAttribution[]>`
    SELECT DISTINCT p.id AS "periodId", a.track_id AS "trackId", f.id AS "familyId"
    FROM tracking_periods p
    JOIN chart_definitions c ON c.calendar_id = p.calendar_id AND c.key = ${chart}
    JOIN tracking_boundaries cb ON cb.id = p.closing_boundary_id
    JOIN track_recording_assignments a ON a.is_primary AND a.effective_from <= p.chart_date
         AND (a.effective_until IS NULL OR p.chart_date < a.effective_until)
    JOIN tracks t ON t.id = a.track_id AND (t.archived_at IS NULL OR t.archived_at >= cb.cutoff_at)
    JOIN platform_recordings r ON r.id = a.recording_id
         AND (r.archived_at IS NULL OR r.archived_at >= cb.cutoff_at)
    JOIN release_tracks l ON l.track_id = a.track_id
    JOIN releases e ON e.id = l.release_id AND e.kind IN ('album','ep')
         AND e.release_date <= p.chart_date AND (e.archived_at IS NULL OR e.archived_at >= cb.cutoff_at)
    JOIN release_families f ON f.id = e.family_id
         AND (f.archived_at IS NULL OR f.archived_at >= cb.cutoff_at)
    WHERE (${through ?? null}::date IS NULL OR p.chart_date <= ${through ?? null}::date)
    ORDER BY "periodId", "trackId", "familyId"
  `
      : [];

  const inputByPeriod = Map.groupBy(inputs, (input) => input.periodId);
  const missingByPeriod = Map.groupBy(missing, (item) => item.periodId);
  const now = Date.now();
  return periods.map((period) => {
    const rows = inputByPeriod.get(period.id) ?? [];
    const tracks = [...Map.groupBy(rows, (input) => input.trackId)].map(
      ([id, items]) => {
        const recordings: RecordingInput[] = items.map((row) => ({
          id: row.recordingId,
          platform: row.platform,
          baseline: row.baseline,
          previous: observation(
            row.previousId,
            row.previousSeries,
            row.previousCount,
            period.methodologyId,
          ),
          current: observation(
            row.currentId,
            row.currentSeries,
            row.currentCount,
            period.methodologyId,
          ),
        }));
        return { id, releaseFamilyId: items[0]?.familyId ?? null, recordings };
      },
    );

    const unresolvedReleaseAssignments = (
      missingByPeriod.get(period.id) ?? []
    ).map(({ trackId, familyId }) => ({ trackId, familyId }));
    return {
      periodId: period.id,
      date: period.date,
      result: calculateDaily({
        date: period.date,
        tracks,
        unresolvedReleaseAssignments,
      }),
      mayPublish: Date.parse(period.closingAt) <= now,
      policy: readPolicy(period.policies, chart),
      lineage: {
        methodologyId: period.methodologyId,
        openingAt: period.openingAt,
        closingAt: period.closingAt,
        dataset,
        rows: rows.map((row) => ({
          assignmentId: row.assignmentId,
          attributionId: row.attributionId,
          previousDecision: row.previousDecision,
          currentDecision: row.currentDecision,
        })),
      },
    };
  });
}

type CountsJson = { [Field in keyof StreamCounts]: string | null };
type EntryJson = Omit<
  RankedEntry,
  keyof StreamCounts | "sevenDayStreams" | "lifetime" | "gained"
> &
  CountsJson & {
    sevenDayStreams: string | null;
    lifetime: CountsJson;
    gained: CountsJson;
  };
type CoverageJson = Omit<ChartCoverage, "significance"> & {
  significance: readonly (Omit<
    ChartCoverage["significance"][number],
    "knownSevenDayStreams"
  > & { knownSevenDayStreams: string | null })[];
};

type EditionRow = {
  id: string;
  chartKey: ChartKey;
  date: string;
  periodId: string;
  inputDigest: string;
  state: "draft" | "incomplete" | "provisional" | "finalized" | "corrected";
  entries: EntryJson[];
  coverage: CoverageJson;
  basis: JsonValue;
};
type QueryOfEdition = { id?: string; chart?: ChartKey; through?: string };

function count(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

function counts(data: CountsJson): StreamCounts {
  return {
    spotify: count(data.spotify),
    soundcloud: count(data.soundcloud),
    combined: count(data.combined),
  };
}

function hydrate(row: EditionRow): StoredEdition {
  return {
    ...row,
    state: row.state === "draft" ? "finalizable" : row.state,
    entries: row.entries.map((entry) => ({
      ...entry,
      ...counts(entry),
      sevenDayStreams: count(entry.sevenDayStreams),
      lifetime: counts(entry.lifetime),
      gained: counts(entry.gained),
    })),
    coverage: {
      ...row.coverage,
      significance: row.coverage.significance.map((signal) => ({
        ...signal,
        knownSevenDayStreams: count(signal.knownSevenDayStreams),
      })),
    },
  };
}

function json(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item,
  );
}

async function readEditions(
  tx: ChartDatabase,
  query: QueryOfEdition,
): Promise<StoredEdition[]> {
  const rows = await tx.$queryRaw<EditionRow[]>`
    SELECT e.id, c.key AS "chartKey", p.chart_date::text AS date, p.id AS "periodId",
           e.input_digest AS "inputDigest", COALESCE(pub.status, e.state) AS state,
           e.coverage, e.metric_basis AS basis,
           COALESCE((SELECT jsonb_agg(ent.metrics ORDER BY ent.rank)
                     FROM chart_entries ent WHERE ent.edition_id = e.id), '[]'::jsonb) AS entries
    FROM chart_editions e
    JOIN chart_definitions c ON c.id = e.chart_definition_id
    JOIN tracking_periods p ON p.id = e.period_id
    LEFT JOIN chart_publication_heads h ON h.chart_definition_id = c.id AND h.period_id = p.id
         AND h.edition_id = e.id
    LEFT JOIN chart_publications pub ON pub.edition_id = e.id
    WHERE (${query.id ?? null}::uuid IS NOT NULL AND e.id = ${query.id ?? null}::uuid)
       OR (${query.chart ?? null}::text IS NOT NULL AND c.key = ${query.chart ?? null}
           AND h.edition_id IS NOT NULL AND
           (${query.through ?? null}::date IS NULL OR p.chart_date <= ${query.through ?? null}::date))
    ORDER BY p.chart_date
  `;
  return rows.map(hydrate);
}

async function saveEdition(
  tx: ChartDatabase,
  candidate: Candidate,
): Promise<StoredEdition> {
  const state = candidate.state === "finalizable" ? "draft" : candidate.state;
  const [inserted] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO chart_editions (chart_definition_id, period_id, revision, input_digest, state, coverage, metric_basis)
    SELECT c.id, p.id, COALESCE((SELECT max(e.revision) FROM chart_editions e
      WHERE e.chart_definition_id = c.id AND e.period_id = p.id), 0) + 1,
      ${candidate.inputDigest}, ${state}, ${json(candidate.coverage)}::jsonb, ${json(candidate.basis)}::jsonb
    FROM chart_definitions c JOIN tracking_periods p ON p.calendar_id = c.calendar_id
    WHERE c.key = ${candidate.chartKey} AND p.id = ${candidate.periodId}::uuid AND p.chart_date = ${candidate.date}::date
    ON CONFLICT (chart_definition_id, period_id, input_digest) DO NOTHING
    RETURNING id
  `;
  if (inserted) {
    await tx.$executeRaw`
      INSERT INTO chart_entries (edition_id, rank, track_id, release_family_id, metrics)
      SELECT ${inserted.id}::uuid, (item->>'rank')::integer,
             CASE WHEN ${candidate.chartKey} = 'ender-hot-100' THEN (item->>'subjectId')::uuid END,
             CASE WHEN ${candidate.chartKey} = 'ender-200' THEN (item->>'subjectId')::uuid END, item
      FROM jsonb_array_elements(${json(candidate.entries)}::jsonb) item
    `;
    return { ...candidate, id: inserted.id };
  }
  const [existing] = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM chart_editions e JOIN chart_definitions c ON c.id = e.chart_definition_id
    WHERE c.key = ${candidate.chartKey} AND e.period_id = ${candidate.periodId}::uuid
      AND e.input_digest = ${candidate.inputDigest}
  `;
  const [edition] = existing ? await readEditions(tx, { id: existing.id }) : [];
  if (!edition)
    throw new Error("Missing chart definition, tracking date or saved edition");
  return edition;
}

async function publishBatch(
  tx: ChartDatabase,
  items: readonly PublicationItem[],
  command: PublicationCommand,
): Promise<PublicationRecord> {
  const heads = await tx.$queryRaw<{ periodId: string; editionId: string }[]>`
    SELECT h.period_id AS "periodId", h.edition_id AS "editionId"
    FROM chart_publication_heads h JOIN chart_definitions c ON c.id = h.chart_definition_id
    WHERE c.key = ${command.chartKey}
  `;
  const currentHeads = new Map(
    heads.map((head) => [head.periodId, head.editionId]),
  );
  for (const expected of command.expectedHeads) {
    if ((currentHeads.get(expected.periodId) ?? null) !== expected.editionId) {
      throw new Error("Publication head has changed");
    }
  }

  for (const item of items) {
    const previous = currentHeads.get(item.periodId) ?? null;
    const modified = await tx.$executeRaw`
      INSERT INTO chart_publications
        (chart_definition_id, period_id, edition_id, previous_edition_id, status, request_key, actor, reason)
      SELECT c.id, p.id, ${item.editionId}::uuid, ${previous}::uuid, ${item.state},
             ${`${command.requestKey}:${item.periodId}`}, ${command.actor}, ${command.reason}
      FROM chart_definitions c JOIN tracking_periods p ON p.calendar_id = c.calendar_id
      WHERE c.key = ${command.chartKey} AND p.id = ${item.periodId}::uuid AND p.chart_date = ${item.date}::date
    `;
    if (modified !== 1) throw new Error("Publication period is missing");
    await tx.$executeRaw`
      INSERT INTO chart_publication_heads (chart_definition_id, period_id, edition_id)
      SELECT c.id, ${item.periodId}::uuid, ${item.editionId}::uuid FROM chart_definitions c
      WHERE c.key = ${command.chartKey}
      ON CONFLICT (chart_definition_id, period_id) DO UPDATE SET edition_id = excluded.edition_id
    `;
  }

  const record = {
    chartKey: command.chartKey,
    fromDate: command.fromDate,
    kind: command.kind,
    actor: command.actor,
    reason: command.reason,
    requestKey: command.requestKey,
    requestDigest: command.requestDigest,
    editions: items,
  };
  await tx.$executeRaw`
    INSERT INTO chart_publication_requests (request_key, request_digest, result)
    VALUES (${command.requestKey}, ${command.requestDigest}, ${json(record)}::jsonb)
  `;
  return record;
}

export function createPostgresChartStore(
  db: DatabaseClient,
  dataset: ChartDataset = "authorized",
  checkAccess?: TransactionAccessCheck,
): ChartStore {
  return {
    transaction: <Result>(
      run: (transaction: ChartTransaction) => Promise<Result>,
    ) =>
      db.$transaction(
        async (tx) => {
          await lockChartInputs(tx);
          await checkAccess?.(tx);
          await checkDataset(tx, dataset);
          return run({
            loadTimeline: async (chart, through) => ({
              days: await readDays(tx, dataset, chart, through),
              published: await readEditions(
                tx,
                through === undefined ? { chart } : { chart, through },
              ),
            }),
            saveEdition: (candidate) => saveEdition(tx, candidate),
            getEdition: async (id) =>
              (await readEditions(tx, { id }))[0] ?? null,
            getPublicationByRequest: async (key) => {
              const [record] = await tx.$queryRaw<
                { result: PublicationRecord }[]
              >`
            SELECT result FROM chart_publication_requests WHERE request_key = ${key}
          `;
              return record?.result ?? null;
            },
            publishBatch: (items, command) => publishBatch(tx, items, command),
          });
        },
        { maxWait: 5_000, timeout: 60_000 },
      ),
  };
}
