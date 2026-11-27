import assert from "node:assert/strict";
import { test } from "node:test";
import {
  historyPoints,
  projectStreams,
} from "../app/(publication)/_history/model.ts";

const streams = (date, combined, spotify, soundcloud) => ({
  date,
  editionId: date,
  editionStatus: "finalized",
  status: "verified",
  streams: { combined, spotify, soundcloud },
});

test("stream plots retain exact wire values and distinguish zero from unavailable", () => {
  const largest = "9223372036854775807";
  const data = [
    streams("2025-02-27", largest, "1", null),
    streams("2025-02-28", "0", "0", null),
  ];
  const { points, unit } = projectStreams(data);
  assert.equal(unit, "10000000000000");
  assert.equal(points[0].value.streams.combined, largest);
  assert.ok(points[0].combined < 1_000_000);
  assert.ok(points[0].spotify > 0);
  assert.equal(points[0].soundcloud, null);
  assert.equal(points[1].combined, 0);
});

test("history keeps timeline spacing and marks sparse days without data", () => {
  const points = historyPoints([
    { date: "2024-03-02" },
    { date: "2024-02-28" },
    { date: "2024-02-27" },
  ]);
  assert.deepEqual(
    points.map(({ date, end, value }) => [date, end, value !== null]),
    [
      ["2024-02-27", "2024-02-27", true],
      ["2024-02-28", "2024-02-28", true],
      ["2024-02-29", "2024-03-01", false],
      ["2024-03-02", "2024-03-02", true],
    ],
  );
});

test("stream projections preserve gaps between authoritative totals", () => {
  const { points } = projectStreams([
    streams("2026-01-06", "0", "0", null),
    streams("2026-01-09", "4", "1", "3"),
  ]);
  assert.deepEqual(
    points.map(({ date, end, combined, spotify, soundcloud }) => [
      date,
      end,
      combined,
      spotify,
      soundcloud,
    ]),
    [
      ["2026-01-06", "2026-01-06", 0, 0, null],
      ["2026-01-07", "2026-01-08", null, null, null],
      ["2026-01-09", "2026-01-09", 4, 1, 3],
    ],
  );
});
