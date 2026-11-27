"use client";

import Link from "next/link";
import {
  AdminTitle,
  Notice,
  Panel,
  Status,
  displayCount,
  useResource,
} from "../_components/ui";

type DailyTotal = { date: string; streams: string; verifiedTracks: number };
type Overview = {
  catalog: {
    artists: number;
    tracks: number;
    trackedSongs: number;
    albums: number;
    eps: number;
  };
  latest: DailyTotal | null;
  history: DailyTotal[];
  coverage: {
    date: string;
    chart: string;
    expected: number;
    verified: number;
  } | null;
  pendingAnomalies: number;
  failedImports: number;
  failedCollectionJobs: number | null;
  recentPublications: {
    chart: string;
    date: string;
    status: string;
    publishedAt: string;
    editionId: string;
  }[];
  recentActivity: { action: string; entityType: string; createdAt: string }[];
};

function chartName(chart: string) {
  return chart === "ender-hot-100"
    ? "Ender Hot 100"
    : chart === "ender-200"
      ? "Ender 200"
      : chart;
}

function VerifiedHistory({ history }: { history: DailyTotal[] }) {
  if (!history.length)
    return (
      <p className="ops-muted">
        No comparable published daily totals are available.
      </p>
    );

  const days = history.slice().sort((a, b) => a.date.localeCompare(b.date));
  const maximum = days.reduce((max, item) => {
    const streams = BigInt(item.streams);
    return streams > max ? streams : max;
  }, 1n);

  return (
    <>
      <div className="ops-history-bars" aria-hidden="true">
        {days.map((item) => {
          const height = Number((BigInt(item.streams) * 1_000n) / maximum) / 10;
          return (
            <div
              className="ops-history-column"
              key={item.date}
              title={`${item.date} · ${displayCount(item.streams)} streams`}
            >
              <span style={{ height: `${height}%` }} />
            </div>
          );
        })}
      </div>
      <div className="ops-history-axis" aria-hidden="true">
        <span>{days.at(0)?.date}</span>
        <span>{days.at(-1)?.date}</span>
      </div>
      <details className="ops-details">
        <summary>View daily stream totals as a table</summary>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Date (UTC)</th>
                <th scope="col">Verified gains</th>
                <th scope="col">Verified songs</th>
              </tr>
            </thead>
            <tbody>
              {days.map((item) => (
                <tr key={item.date}>
                  <td>{item.date}</td>
                  <td>{displayCount(item.streams)}</td>
                  <td>{displayCount(item.verifiedTracks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

export default function OverviewPage() {
  const { data, error, loading, reload } = useResource<Overview>(
    "/api/v1/admin/overview",
  );

  return (
    <>
      <AdminTitle
        title="Overview"
        description="Catalogue, collection coverage, and chart publication activity."
        action={
          <Link href="/admin/intake" className="ops-button">
            Enter streams
          </Link>
        }
      />
      {loading && <Notice>Loading operational statistics…</Notice>}
      {error && (
        <div className="ops-form">
          <Notice kind="error">{error}</Notice>
          <button
            className="ops-button-secondary"
            type="button"
            onClick={reload}
          >
            Reload overview
          </button>
        </div>
      )}
      {data && (
        <>
          <dl className="ops-metrics">
            <div className="ops-metric">
              <dt>
                <Link href="/admin/artists">Registered artists</Link>
              </dt>
              <dd>{displayCount(data.catalog.artists)}</dd>
            </div>
            <div className="ops-metric">
              <dt>
                <Link href="/admin/tracks">Tracked songs</Link>
              </dt>
              <dd>{displayCount(data.catalog.trackedSongs)}</dd>
            </div>
            <div className="ops-metric">
              <dt>
                <Link href="/admin/releases">Albums and EPs</Link>
              </dt>
              <dd>{displayCount(data.catalog.albums + data.catalog.eps)}</dd>
            </div>
            <div className="ops-metric">
              <dt>Latest verified daily gains</dt>
              <dd>{displayCount(data.latest?.streams)}</dd>
              {data.latest && <small>{data.latest.date} UTC</small>}
            </div>
          </dl>
          <div className="ops-grid">
            <Panel
              title="Verified daily streaming gains"
              description="Published Hot 100 catalogue totals for comparable days."
            >
              <VerifiedHistory history={data.history} />
            </Panel>
            <Panel title="Operations">
              <dl className="ops-activity-list">
                <div>
                  <dt>
                    <Link href="/admin/charts">Latest chart coverage</Link>
                  </dt>
                  <dd>
                    {data.coverage
                      ? `${displayCount(data.coverage.verified)} of ${displayCount(data.coverage.expected)} verified`
                      : "No assessment yet"}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Link href="/admin/anomalies">Pending anomalies</Link>
                  </dt>
                  <dd>{displayCount(data.pendingAnomalies)}</dd>
                </div>
                <div>
                  <dt>
                    <Link href="/admin/imports">Failed imports</Link>
                  </dt>
                  <dd>{displayCount(data.failedImports)}</dd>
                </div>
                <div>
                  <dt>Failed collection jobs</dt>
                  <dd>
                    {data.failedCollectionJobs === null
                      ? "Collection automation inactive"
                      : displayCount(data.failedCollectionJobs)}
                  </dd>
                </div>
              </dl>
            </Panel>
          </div>
          <div className="ops-grid ops-stack">
            <Panel title="Recent chart publications">
              {data.recentPublications.length ? (
                <div className="ops-table-wrap">
                  <table className="ops-table">
                    <thead>
                      <tr>
                        <th scope="col">Chart</th>
                        <th scope="col">Date</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentPublications.map((item) => (
                        <tr key={item.editionId}>
                          <td>
                            <Link
                              href={`/api/v1/charts/${item.chart}/${item.date}`}
                            >
                              {chartName(item.chart)}
                            </Link>
                          </td>
                          <td>{item.date}</td>
                          <td>
                            <Status tone="good">{item.status}</Status>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="ops-muted">
                  No chart editions have been published.
                </p>
              )}
            </Panel>
            <Panel title="Recent administrative activity">
              {data.recentActivity.length ? (
                <ul className="ops-activity-list">
                  {data.recentActivity.map((item, index) => (
                    <li key={`${item.createdAt}-${item.action}-${index}`}>
                      <span>
                        {item.action
                          .replaceAll(".", " / ")
                          .replaceAll("_", " ")}
                      </span>
                      <time dateTime={item.createdAt}>
                        {item.createdAt.slice(0, 16).replace("T", " ")} UTC
                      </time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ops-muted">
                  No administrative activity recorded.
                </p>
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
