import type {
  DatabaseClient,
  TransactionAccessCheck,
} from "@endercharts/database";

const hour = 3_600_000;
const chartLock = 524_530_003;
export type ChartDatabase = Pick<DatabaseClient, "$queryRaw" | "$executeRaw">;

export async function lockChartInputs(db: ChartDatabase): Promise<void> {
  await db.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${chartLock}::bigint)`;
}

export function parseChartDate(date: string): number {
  const value = Date.parse(`${date}T00:00:00.000Z`);
  if (
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) ||
    date.startsWith("0000") ||
    !Number.isFinite(value) ||
    new Date(value).toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError("Chart date must be an ISO calendar date");
  }
  return value;
}

export function nextChartDate(date: string): string {
  const next = new Date(parseChartDate(date) + 24 * hour)
    .toISOString()
    .slice(0, 10);
  parseChartDate(next);
  return next;
}

function zonedWallTime(format: Intl.DateTimeFormat, epoch: number): number {
  const values = Object.fromEntries(
    format.formatToParts(epoch).map(({ type, value }) => [type, value]),
  );
  return Date.parse(
    `${values["year"]?.padStart(4, "0")}-${values["month"]}-${values["day"]}T${values["hour"]}:${values["minute"]}:${values["second"]}Z`,
  );
}

function firstOffsetChange(
  offsetAt: (value: number) => number,
  left: number,
  right: number,
  offset: number,
): number {
  // Boundaries are second-aligned, including historical IANA offsets.
  while (right - left > 1_000) {
    const middle = Math.floor((left + right) / 2_000) * 1_000;
    if (offsetAt(middle) === offset) left = middle;
    else right = middle;
  }
  return right;
}

export function resolveCutoff(
  date: string,
  cutoff: string,
  timeZone: string,
): Date {
  parseChartDate(date);
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/.test(cutoff)) {
    throw new RangeError("Invalid local collection cutoff");
  }
  const secondsCutoff = cutoff.length === 5 ? `${cutoff}:00` : cutoff;
  const target = Date.parse(`${date}T${secondsCutoff}Z`);
  if (timeZone === "UTC") return new Date(target);
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    calendar: "iso8601",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offsetAt = (instant: number) =>
    zonedWallTime(format, instant) - instant;
  const offsets = new Set<number>();
  const gapCandidates: number[] = [];
  let left = target - 36 * hour;
  let previous = offsetAt(left);
  offsets.add(previous);
  for (
    let right = left + 6 * hour;
    right <= target + 36 * hour;
    right += 6 * hour
  ) {
    const offset = offsetAt(right);
    offsets.add(offset);
    if (offset > previous) {
      const transition = firstOffsetChange(offsetAt, left, right, previous);
      if (transition + previous <= target && transition + offset > target) {
        gapCandidates.push(transition);
      }
    }
    left = right;
    previous = offset;
  }
  const matches = [...offsets]
    .map((offset) => target - offset)
    .filter((instant) => zonedWallTime(format, instant) === target);
  const instant = Math.min(...(matches.length ? matches : gapCandidates));
  if (!Number.isFinite(instant))
    throw new RangeError("Unable to resolve chart cutoff");
  return new Date(instant);
}

type Methodology = {
  calendarId: string;
  zone: string;
  cutoff: string;
  tolerance: number;
};
type Boundary = { id: string; matches: boolean };
export type TrackingDay = {
  id: string;
  date: string;
  openingBoundaryId: string;
  closingBoundaryId: string;
  openingAt: Date;
  closingAt: Date;
};

async function ensureBoundary(
  tx: ChartDatabase,
  calendar: string,
  date: string,
  cutoff: Date,
  tolerance: number,
): Promise<Boundary> {
  const until = new Date(cutoff.valueOf() + tolerance * 60_000);
  await tx.$executeRaw`
    INSERT INTO tracking_boundaries (calendar_id, boundary_date, cutoff_at, window_end_at)
    VALUES (${calendar}::uuid, ${date}::date, ${cutoff.toISOString()}::timestamptz, ${until.toISOString()}::timestamptz)
    ON CONFLICT (calendar_id, boundary_date) DO NOTHING
  `;
  const [boundary] = await tx.$queryRaw<Boundary[]>`
    SELECT id, cutoff_at = ${cutoff.toISOString()}::timestamptz
      AND window_end_at = ${until.toISOString()}::timestamptz AS matches
    FROM tracking_boundaries WHERE calendar_id = ${calendar}::uuid AND boundary_date = ${date}::date
  `;
  if (!boundary?.matches) {
    throw new Error(
      "Calendar already has a different cutoff or observation window",
    );
  }
  return boundary;
}

export async function registerTrackingDay(
  db: DatabaseClient,
  date: string,
  methodologyId: string,
  checkAccess?: TransactionAccessCheck,
): Promise<TrackingDay> {
  const tomorrow = nextChartDate(date);
  return db.$transaction(async (tx) => {
    await lockChartInputs(tx);
    await checkAccess?.(tx);
    const [methodology] = await tx.$queryRaw<Methodology[]>`
      SELECT calendar_id AS "calendarId", time_zone AS zone, cutoff_local_time::text AS cutoff,
             observation_tolerance_minutes AS tolerance
      FROM methodology_versions WHERE id = ${methodologyId}::uuid AND approved_at IS NOT NULL
    `;
    if (!methodology) throw new Error("An approved methodology is required");
    const openingAt = resolveCutoff(date, methodology.cutoff, methodology.zone);
    const closingAt = resolveCutoff(
      tomorrow,
      methodology.cutoff,
      methodology.zone,
    );
    if (closingAt <= openingAt)
      throw new Error("Chart boundaries must increase");
    const opening = await ensureBoundary(
      tx,
      methodology.calendarId,
      date,
      openingAt,
      methodology.tolerance,
    );
    const closing = await ensureBoundary(
      tx,
      methodology.calendarId,
      tomorrow,
      closingAt,
      methodology.tolerance,
    );
    await tx.$executeRaw`
      INSERT INTO tracking_periods
        (calendar_id, methodology_version_id, chart_date, opening_boundary_id, closing_boundary_id)
      VALUES (${methodology.calendarId}::uuid, ${methodologyId}::uuid, ${date}::date,
              ${opening.id}::uuid, ${closing.id}::uuid)
      ON CONFLICT (calendar_id, chart_date) DO NOTHING
    `;
    const [period] = await tx.$queryRaw<
      { id: string; methodologyId: string }[]
    >`
      SELECT id, methodology_version_id AS "methodologyId" FROM tracking_periods
      WHERE calendar_id = ${methodology.calendarId}::uuid AND chart_date = ${date}::date
    `;
    if (!period || period.methodologyId !== methodologyId) {
      throw new Error("Chart day already uses a different methodology");
    }
    return {
      id: period.id,
      date,
      openingBoundaryId: opening.id,
      closingBoundaryId: closing.id,
      openingAt,
      closingAt,
    };
  });
}
