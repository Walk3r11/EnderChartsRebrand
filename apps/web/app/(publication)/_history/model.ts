import type { EditionStatus, ExactStreams } from "../../../lib/public-api";

export const streamKeys = ["combined", "spotify", "soundcloud"] as const;
export type StreamKey = (typeof streamKeys)[number];

export type StreamPoint = {
  date: string;
  editionId: string;
  editionStatus: EditionStatus;
  status: "baseline" | "verified" | "unavailable";
  streams: ExactStreams;
};

export type RankPoint = {
  date: string;
  editionId: string;
  editionStatus: EditionStatus;
  rank: number | null;
};

type Dated = { date: string };
export type HistoryPoint<T extends Dated> = {
  date: string;
  time: number;
  value: T | null;
  end: string;
};

const oneDay = 86_400_000;

export function historyPoints<T extends Dated>(
  rows: readonly T[],
): HistoryPoint<T>[] {
  const ordered = rows.toSorted((left, right) =>
    left.date.localeCompare(right.date),
  );
  const result: HistoryPoint<T>[] = [];
  for (const value of ordered) {
    const time = Date.parse(value.date + "T00:00:00Z");
    const prior = result.at(-1);
    if (prior && time - prior.time > oneDay) {
      const gap = prior.time + oneDay;
      result.push({
        date: new Date(gap).toISOString().slice(0, 10),
        time: gap,
        value: null,
        end: new Date(time - oneDay).toISOString().slice(0, 10),
      });
    }
    result.push({ date: value.date, time, value, end: value.date });
  }
  return result;
}

const countPattern = /^(?:0|[1-9]\d{0,99})$/;

function exactCount(value: string | null): bigint | null {
  return value !== null && countPattern.test(value) ? BigInt(value) : null;
}

/**
 * Recharts positions use a six-digit integer window and six fractional
 * places. The wire values are retained for the tooltip and the exact table.
 */
export function projectStreams(rows: readonly StreamPoint[]) {
  let maximum = 0n;
  for (const row of rows) {
    for (const key of streamKeys) {
      const count = exactCount(row.streams[key]);
      if (count !== null && count > maximum) maximum = count;
    }
  }
  const shift = Math.max(0, maximum.toString().length - 6);
  const unit = 10n ** BigInt(shift);
  const precision = 1_000_000n;

  function position(value: string | null): number | null {
    const exact = exactCount(value);
    if (exact === null) return null;
    const scaled =
      Number(exact / unit) +
      Number(((exact % unit) * precision) / unit) / Number(precision);
    // The smallest plotted increment still denotes a positive reading.
    return exact > 0n && scaled === 0 ? 1 / Number(precision) : scaled;
  }

  return {
    unit: unit.toString(),
    points: historyPoints(rows).map((point) => ({
      ...point,
      combined: position(point.value?.streams.combined ?? null),
      spotify: position(point.value?.streams.spotify ?? null),
      soundcloud: position(point.value?.streams.soundcloud ?? null),
    })),
  };
}
