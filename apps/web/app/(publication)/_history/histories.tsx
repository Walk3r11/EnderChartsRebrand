import Link from "next/link";
import { formatChartDate, formatStreams } from "../../../lib/public-format";
import type {
  PublicRankHistory,
  PublicResult,
  PublicStreamHistory,
  PublicSubjectHistory,
} from "../../../lib/public-api";
import { EditionStatus } from "../_components/publication";
import {
  historyPoints,
  type HistoryPoint,
  type RankPoint,
  type StreamPoint,
} from "./model";
import { RankTrends, StreamPlot } from "./plots";
import { chartName, CursorPager, DetailSection } from "./parts";

type RankItem = PublicRankHistory["items"][number];
const streamStatus = {
  verified: "Verified",
  baseline: "Baseline",
  unavailable: "Unavailable",
};

function DateLink({
  date,
  chart,
}: {
  date: string;
  chart: keyof typeof chartName;
}) {
  return (
    <Link prefetch={false} href={`/charts/${chart}/${date}`}>
      <time dateTime={date}>{formatChartDate(date)}</time>
    </Link>
  );
}

function GapDate({ point }: { point: HistoryPoint<StreamPoint | RankPoint> }) {
  return (
    <span>
      <time dateTime={point.date}>{formatChartDate(point.date)}</time>
      {point.date !== point.end && (
        <>
          {" "}
          – <time dateTime={point.end}>{formatChartDate(point.end)}</time>
        </>
      )}
    </span>
  );
}

function StreamsTable({ history }: { history: PublicStreamHistory }) {
  const rows = historyPoints(history.items);
  return (
    <details
      className="pub-history-exact"
      open={!rows.some(({ value }) => value?.status === "verified")}
    >
      <summary>View exact streaming counts</summary>
      <div
        className="pub-history-scroll"
        role="region"
        aria-label="Exact streaming counts"
        tabIndex={0}
      >
        <table className="pub-history-table">
          <caption>Daily verified streams and coverage</caption>
          <thead>
            <tr>
              <th scope="col">Chart date</th>
              <th scope="col">Combined</th>
              <th scope="col">Spotify</th>
              <th scope="col">SoundCloud</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((point) =>
              point.value ? (
                <tr key={point.date}>
                  <th scope="row">
                    <DateLink date={point.date} chart={history.chart} />
                  </th>
                  <td>{formatStreams(point.value.streams.combined)}</td>
                  <td>{formatStreams(point.value.streams.spotify)}</td>
                  <td>{formatStreams(point.value.streams.soundcloud)}</td>
                  <td>
                    {streamStatus[point.value.status]}
                    {point.value.editionStatus === "corrected" && (
                      <EditionStatus status="corrected" />
                    )}
                  </td>
                </tr>
              ) : (
                <tr className="pub-history-gap" key={point.date}>
                  <th scope="row">
                    <GapDate point={point} />
                  </th>
                  <td colSpan={4}>No published streaming total</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function HistoryTable({ history }: { history: PublicRankHistory }) {
  return (
    <div
      className="pub-history-scroll"
      role="region"
      aria-label="Chart appearance history"
      tabIndex={0}
    >
      <table className="pub-history-table">
        <caption>
          Published {chartName[history.chart]} appearances and cumulative
          verified gains
        </caption>
        <thead>
          <tr>
            <th scope="col">Chart date</th>
            <th scope="col">Rank</th>
            <th scope="col">Previous</th>
            <th scope="col">Peak</th>
            <th scope="col">Days charted</th>
            <th scope="col">Combined gains</th>
            <th scope="col">Spotify gains</th>
            <th scope="col">SoundCloud gains</th>
            <th scope="col">Edition</th>
          </tr>
        </thead>
        <tbody>
          {history.items.map((row) => (
            <tr key={row.date}>
              <th scope="row">
                <DateLink date={row.date} chart={history.chart} />
              </th>
              <td>
                {row.rank ?? "—"}{" "}
                {row.debut ? (
                  <span className="pub-history-tag">Debut</span>
                ) : row.reentry ? (
                  <span className="pub-history-tag">Re-entry</span>
                ) : null}
              </td>
              <td>{row.previousRank ?? "—"}</td>
              <td>{row.peakRank ?? "—"}</td>
              <td>{row.daysOnChart ?? "—"}</td>
              <td>{formatStreams(row.gained.combined)}</td>
              <td>{formatStreams(row.gained.spotify)}</td>
              <td>{formatStreams(row.gained.soundcloud)}</td>
              <td>
                <EditionStatus status={row.editionStatus} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Career({ entry }: { entry: RankItem }) {
  return (
    <div className="pub-career">
      <h3>
        Chart record through{" "}
        <time dateTime={entry.date}>{formatChartDate(entry.date)}</time>
      </h3>
      <dl>
        <div>
          <dt>Peak position</dt>
          <dd>{entry.peakRank === null ? "—" : "#" + entry.peakRank}</dd>
        </div>
        <div>
          <dt>Days charted</dt>
          <dd>{entry.daysOnChart ?? "—"}</dd>
        </div>
        <div>
          <dt>Days at No. 1</dt>
          <dd>{entry.daysAtNumberOne ?? "—"}</dd>
        </div>
        <div>
          <dt>Verified gains</dt>
          <dd>{formatStreams(entry.gained.combined)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function Histories({
  history,
  streamsBefore,
  ranksBefore,
  streamHref,
  rankHref,
}: {
  history: PublicResult<PublicSubjectHistory> | null;
  streamsBefore: string | null;
  ranksBefore: string | null;
  streamHref: (value: string | null) => string;
  rankHref: (value: string | null) => string;
}) {
  const data = history?.status === "ok" ? history.data : null;
  const streamData = data?.streams;
  const rankData = data?.ranks;
  const unavailable = history !== null && history.status !== "ok";
  const best = rankData?.items[0];
  return (
    <>
      <DetailSection id="streaming-history" title="Streaming history">
        {streamData?.items.length ? (
          <>
            <p className="pub-history-note">
              Verified gains from published chart days. Gaps show where a daily
              total is unavailable.
            </p>
            <StreamPlot rows={streamData.items} />
            <StreamsTable history={streamData} />
          </>
        ) : (
          <p>
            {unavailable
              ? "Streaming history is unavailable right now."
              : "No streaming history is available for these dates."}
          </p>
        )}
        <CursorPager
          current={streamsBefore}
          next={streamData?.nextBefore ?? null}
          href={streamHref}
        />
      </DetailSection>
      <DetailSection id="chart-history" title="Chart history">
        {best && rankData ? (
          <>
            <Career entry={best} />
            <RankTrends
              rows={rankData.items}
              rankLimit={rankData.chart === "ender-hot-100" ? 100 : 200}
            />
            <HistoryTable history={rankData} />
          </>
        ) : (
          <p>
            {unavailable
              ? "Chart history is unavailable right now."
              : "No chart appearances are available for these dates."}
          </p>
        )}
        <CursorPager
          current={ranksBefore}
          next={rankData?.nextBefore ?? null}
          href={rankHref}
        />
      </DetailSection>
    </>
  );
}
