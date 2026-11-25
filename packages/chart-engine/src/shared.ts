import type {
  ChartKey,
  DailyResult,
  StreamCounts,
  SubjectMetric,
} from "./types.js";

export const maxStreamCount = 9_223_372_036_854_775_807n;
export const millisecondsPerDay = 86_400_000;

const encoder = new TextEncoder();

export function compareIds(first: string, second: string): number {
  if (first === second) return 0;
  const firstBytes = encoder.encode(first);
  const secondBytes = encoder.encode(second);
  for (const [index, firstByte] of firstBytes.entries()) {
    const secondByte = secondBytes[index];
    if (secondByte === undefined) return 1;
    if (firstByte !== secondByte) return firstByte - secondByte;
  }
  if (firstBytes.length !== secondBytes.length) return -1;
  return first < second ? -1 : 1;
}

export function dateTimestamp(date: string): number {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(
      "Chart dates must be real calendar dates in YYYY-MM-DD format",
    );
  }
  const value = new Date(date + "T00:00:00.000Z");
  if (
    !Number.isFinite(value.getTime()) ||
    value.toISOString().slice(0, 10) !== date
  ) {
    throw new Error(
      "Chart dates must be real calendar dates in YYYY-MM-DD format",
    );
  }
  return value.getTime();
}

export function indexDailyHistory(
  throughDate: string,
  history: readonly DailyResult[],
): Map<string, DailyResult> {
  dateTimestamp(throughDate);
  const byDate = new Map<string, DailyResult>();
  for (const daily of history) {
    dateTimestamp(daily.date);
    if (daily.date > throughDate) continue;
    if (byDate.has(daily.date))
      throw new Error("Expected one daily metric revision per date");
    byDate.set(daily.date, daily);
  }
  return byDate;
}

export function subjects(
  daily: DailyResult,
  chart: ChartKey,
): ReadonlyMap<string, SubjectMetric> {
  return chart === "ender-hot-100" ? daily.tracks : daily.releases;
}

export function emptyCounts(): StreamCounts {
  return { spotify: null, soundcloud: null, combined: null };
}
