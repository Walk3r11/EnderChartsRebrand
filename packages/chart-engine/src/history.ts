import {
  dateTimestamp,
  emptyCounts,
  indexDailyHistory,
  millisecondsPerDay,
  subjects,
} from "./shared.js";
import type {
  DailyResult,
  HistoryInput,
  StreamCounts,
  SubjectHistory,
} from "./types.js";

export function calculateHistory(input: HistoryInput): SubjectHistory {
  const byDate = indexDailyHistory(input.throughDate, input.dailyHistory);
  return historyFromIndex(input, byDate);
}

export function historyFromIndex(
  input: Omit<HistoryInput, "dailyHistory">,
  byDate: ReadonlyMap<string, DailyResult>,
): SubjectHistory {
  const { chart, subjectId, throughDate } = input;
  const result: SubjectHistory = {
    chart,
    subjectId,
    throughDate,
    lifetimeDate: null,
    lifetime: emptyCounts(),
    lifetimeOverflow: [],
    gained: emptyCounts(),
    coverage: {
      firstDate: null,
      lastDate: null,
      calendarDays: 0,
      availableDays: 0,
      spotifyVerifiedDays: 0,
      soundcloudVerifiedDays: 0,
      combinedVerifiedDays: 0,
    },
  };
  const fields = [
    "spotify",
    "soundcloud",
    "combined",
  ] satisfies (keyof StreamCounts)[];

  for (const [date, daily] of byDate) {
    const metric = subjects(daily, chart).get(subjectId);
    if (!metric || metric.status === "inapplicable") continue;

    const coverage = result.coverage;
    if (coverage.firstDate === null || date < coverage.firstDate)
      coverage.firstDate = date;
    if (coverage.lastDate === null || date > coverage.lastDate)
      coverage.lastDate = date;
    coverage.availableDays++;

    const hasLifetime = fields.some((field) => metric.lifetime[field] !== null);
    if (
      (hasLifetime || metric.lifetimeOverflow.length > 0) &&
      (result.lifetimeDate === null || date > result.lifetimeDate)
    ) {
      result.lifetimeDate = date;
      result.lifetime = { ...metric.lifetime };
      result.lifetimeOverflow = metric.lifetimeOverflow;
    }

    for (const field of fields) {
      const count = metric[field];
      if (count === null) continue;
      coverage[`${field}VerifiedDays`]++;
      result.gained[field] = (result.gained[field] ?? 0n) + count;
    }
  }

  if (result.coverage.firstDate !== null) {
    result.coverage.calendarDays =
      (dateTimestamp(throughDate) - dateTimestamp(result.coverage.firstDate)) /
        millisecondsPerDay +
      1;
  }

  return result;
}
