"use client";

import { useState } from "react";

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ExactStreams } from "../../../lib/public-api";
import { formatChartDate, formatStreams } from "../../../lib/public-format";
import {
  historyPoints,
  projectStreams,
  streamKeys,
  type RankPoint,
  type StreamPoint,
} from "./model";

const lines = {
  combined: { name: "Combined", color: "#59172c", dash: undefined },
  spotify: { name: "Spotify", color: "#185e4d", dash: "7 4" },
  soundcloud: { name: "SoundCloud", color: "#a73c23", dash: "2 4" },
};

function dayLabel(time: number) {
  const date = new Date(time);
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function timestamp(date: string) {
  return Date.parse(date + "T00:00:00Z");
}

export function StreamPlot({ rows }: { rows: readonly StreamPoint[] }) {
  const { points, unit } = projectStreams(rows);
  const displayed = streamKeys.filter((key) =>
    points.some((point) => point[key] !== null),
  );
  if (displayed.length === 0) return null;

  return (
    <div className="pub-history-plot">
      <ul className="pub-plot-key" aria-label="Streaming totals plotted">
        {displayed.map((key) => (
          <li key={key}>
            <span data-series={key} aria-hidden="true" />
            {lines[key].name}
          </li>
        ))}
      </ul>
      <div className="pub-history-canvas" aria-hidden="true">
        <ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
          minHeight={0}
        >
          <LineChart
            data={points}
            accessibilityLayer={false}
            margin={{ left: 2, right: 12, bottom: 6 }}
          >
            <CartesianGrid
              stroke="#d7cdc5"
              strokeDasharray="2 4"
              vertical={false}
            />
            <XAxis
              type="number"
              dataKey="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={dayLabel}
              minTickGap={30}
              tick={{ fontSize: 11, fill: "#645963" }}
            />
            <YAxis
              tick={{ fontSize: 11, fill: "#645963" }}
              tickFormatter={(value: number) =>
                new Intl.NumberFormat("en", { notation: "compact" }).format(
                  value,
                )
              }
              width={46}
            />
            <Tooltip
              content={({ active, label }) => {
                const point = points.find(
                  ({ time }) => time === Number(label),
                )?.value;
                if (!active || !point) return null;
                return (
                  <div className="pub-history-tooltip">
                    <strong>{formatChartDate(point.date)}</strong>
                    {displayed.map((key) => (
                      <span key={key}>
                        {lines[key].name} · {formatStreams(point.streams[key])}
                      </span>
                    ))}
                  </div>
                );
              }}
            />
            {displayed.map((key) => (
              <Line
                key={key}
                type="linear"
                dataKey={key}
                stroke={lines[key].color}
                {...(lines[key].dash === undefined
                  ? {}
                  : { strokeDasharray: lines[key].dash })}
                strokeWidth={key === "combined" ? 2.7 : 2}
                dot={{ r: 2 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {unit !== "1" && (
        <p className="pub-history-scale">
          One axis unit represents {formatStreams(unit)} streams. View exact
          counts below.
        </p>
      )}
    </div>
  );
}

export function RankPlot({
  rows,
  rankLimit,
}: {
  rows: readonly RankPoint[];
  rankLimit: number;
}) {
  if (!rows.some(({ rank }) => rank !== null)) return null;
  const points = historyPoints(rows).map((point) => ({
    ...point,
    rank: point.value?.rank ?? null,
  }));
  return (
    <div className="pub-history-plot">
      <p className="pub-history-scale">Chart position. Rank 1 is at the top.</p>
      <div className="pub-history-canvas" aria-hidden="true">
        <ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
          minHeight={0}
        >
          <LineChart
            data={points}
            accessibilityLayer={false}
            margin={{ left: 2, right: 12, bottom: 6 }}
          >
            <CartesianGrid
              stroke="#d7cdc5"
              strokeDasharray="2 4"
              vertical={false}
            />
            <XAxis
              type="number"
              dataKey="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={dayLabel}
              minTickGap={30}
              tick={{ fontSize: 11, fill: "#645963" }}
            />
            <YAxis
              reversed
              domain={[1, rankLimit]}
              ticks={[
                1,
                rankLimit / 4,
                rankLimit / 2,
                (rankLimit * 3) / 4,
                rankLimit,
              ]}
              allowDecimals={false}
              width={37}
              tick={{ fontSize: 11, fill: "#645963" }}
            />
            <Tooltip
              content={({ active, label }) => {
                const value = rows.find(
                  ({ date }) => timestamp(date) === Number(label),
                );
                return active && value ? (
                  <div className="pub-history-tooltip">
                    <strong>{formatChartDate(value.date)}</strong>
                    <span>Rank {value.rank ?? "unavailable"}</span>
                  </div>
                ) : null;
              }}
            />
            <Line
              type="linear"
              dataKey="rank"
              stroke={lines.combined.color}
              strokeWidth={2.7}
              dot={{ r: 2.5 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function RankTrends({
  rows,
  rankLimit,
}: {
  rows: readonly (RankPoint & { gained: ExactStreams })[];
  rankLimit: number;
}) {
  const [view, setView] = useState<"rank" | "gains">("rank");
  return (
    <>
      <div
        className="pub-history-view"
        role="group"
        aria-label="Chart history view"
      >
        <button
          type="button"
          aria-pressed={view === "rank"}
          onClick={() => setView("rank")}
        >
          Chart position
        </button>
        <button
          type="button"
          aria-pressed={view === "gains"}
          onClick={() => setView("gains")}
        >
          Cumulative gains
        </button>
      </div>
      {view === "rank" ? (
        <RankPlot rows={rows} rankLimit={rankLimit} />
      ) : (
        <>
          <p className="pub-history-scale">
            Cumulative verified gains through each ranked date.
          </p>
          <StreamPlot
            rows={rows.map((row) => ({
              ...row,
              streams: row.gained,
              status: "verified",
            }))}
          />
        </>
      )}
    </>
  );
}
