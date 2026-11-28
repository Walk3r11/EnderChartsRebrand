"use client";

import Link from "next/link";
import { Notice, displayCount, useAdmin, useResource } from "../_components/ui";

type DailyTotal = { date: string; streams: string; verifiedTracks: number };
type Overview = {
  catalog: {
    artists: number;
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
    editionId: string;
  }[];
  recentActivity: { action: string; entityType: string; createdAt: string }[];
};

const chartNames: Record<string, string> = {
  "ender-hot-100": "Ender Hot 100",
  "ender-200": "Ender 200",
};

const actionNames: Record<string, string> = {
  "identity.bootstrap_super_administrator": "Provisioned first administrator",
  "identity.invitation_issued": "Sent operator invitation",
  "identity.invitation_accepted": "Accepted operator invitation",
  "catalog.recording.associate": "Linked platform recording",
};

const shortDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const shortTime = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});
function readableAction(action: string) {
  if (actionNames[action]) return actionNames[action];
  const words = action.replaceAll(".", " · ").replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function StreamingHistory({
  latest,
  history,
}: {
  latest: DailyTotal | null;
  history: DailyTotal[];
}) {
  const days = history.toSorted((a, b) => a.date.localeCompare(b.date));
  const maximum = days.reduce((max, { streams }) => {
    const total = BigInt(streams);
    return total > max ? total : max;
  }, 1n);
  const first = days.at(0);
  const last = days.at(-1);
  return (
    <section className="desk-streams" aria-labelledby="desk-streams-title">
      <div className="desk-streams-heading">
        <div>
          <h2 id="desk-streams-title">Verified daily streams</h2>
          <p className="desk-streams-value">{displayCount(latest?.streams)}</p>
        </div>
        {latest && (
          <p className="desk-streams-date">
            <time dateTime={latest.date}>
              {shortDate.format(new Date(latest.date))} UTC
            </time>
            <span>{displayCount(latest.verifiedTracks)} verified songs</span>
          </p>
        )}
      </div>
      {first && last ? (
        <>
          <div className="desk-chart" aria-hidden="true">
            {days.map(({ date, streams }) => (
              <div
                key={date}
                title={`${date} · ${displayCount(streams)} streams`}
              >
                <span
                  data-latest={date === last.date}
                  style={{
                    height: `${Number((BigInt(streams) * 1_000n) / maximum) / 10}%`,
                  }}
                />
              </div>
            ))}
          </div>
          <div className="desk-chart-axis" aria-hidden="true">
            <span>{shortDate.format(new Date(first.date))}</span>
            <span>{shortDate.format(new Date(last.date))}</span>
          </div>
          <details className="desk-streams-table">
            <summary>View daily totals</summary>
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Date (UTC)</th>
                    <th scope="col">Streams</th>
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
      ) : (
        <p className="desk-streams-empty">
          Daily totals appear after the first chart is published.
        </p>
      )}
    </section>
  );
}

function Attention({
  data,
  canPreview,
  canInspectCollection,
}: {
  data: Overview;
  canPreview: boolean;
  canInspectCollection: boolean;
}) {
  const { coverage } = data;
  const percent = coverage?.expected
    ? Math.min(100, (coverage.verified / coverage.expected) * 100)
    : 0;
  return (
    <section
      className="desk-attention ops-panel"
      aria-labelledby="desk-attention-title"
    >
      <h2 id="desk-attention-title">Needs attention</h2>
      <div className="desk-coverage">
        <div className="desk-coverage-date">
          <h3>Recording coverage</h3>
          {coverage && (
            <time dateTime={coverage.date}>
              {shortDate.format(new Date(coverage.date))}
            </time>
          )}
        </div>
        {coverage ? (
          <>
            <p>
              <strong>{displayCount(coverage.verified)}</strong> /{" "}
              {displayCount(coverage.expected)} verified
            </p>
            {coverage.expected > 0 && (
              <div
                className="desk-progress"
                role="progressbar"
                aria-label="Recording coverage"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(percent)}
                aria-valuetext={`${coverage.verified} of ${coverage.expected} verified`}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
            )}
            <Link
              className="desk-inline-link"
              href={
                canPreview
                  ? `/admin/charts/${coverage.chart}?date=${coverage.date}`
                  : "/admin/anomalies"
              }
            >
              Review coverage <span aria-hidden="true">↗</span>
            </Link>
          </>
        ) : (
          <p className="ops-muted">No chart date has been assessed yet.</p>
        )}
      </div>
      <ul className="desk-queue">
        <li>
          <Link href="/admin/anomalies">
            Pending anomalies{" "}
            <strong data-alert={data.pendingAnomalies > 0}>
              {displayCount(data.pendingAnomalies)}
            </strong>
          </Link>
        </li>
        <li>
          <Link href="/admin/imports">
            Failed imports{" "}
            <strong data-alert={data.failedImports > 0}>
              {displayCount(data.failedImports)}
            </strong>
          </Link>
        </li>
        {canInspectCollection && data.failedCollectionJobs != null && (
          <li>
            <Link href="/admin/collection?status=failed#collection-jobs">
              Failed collection jobs{" "}
              <strong data-alert={data.failedCollectionJobs > 0}>
                {displayCount(data.failedCollectionJobs)}
              </strong>
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}

const workflow = [
  {
    href: "/admin/intake",
    title: "Enter an observation",
    description: "Review and save one cumulative count.",
    permission: "observations.write",
    icon: "+",
  },
  {
    href: "/admin/imports",
    title: "Review a CSV import",
    description: "Validate a batch before committing it.",
    permission: "observations.read",
    icon: "↓",
  },
  {
    href: "/admin/collection",
    title: "Monitor collection jobs",
    description: "Check recording coverage, providers, and job attempts.",
    permission: "collection.read",
    icon: "↗",
  },
  {
    href: "/admin/charts",
    title: "Open the chart desk",
    description: "Review candidates and published editions.",
    permission: "charts.preview",
    icon: "↗",
  },
];

export default function OverviewPage() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useResource<Overview>(
    "/api/v1/admin/overview",
  );
  const shortcuts = workflow.filter(({ permission }) => can(permission));
  const canPreview = can("charts.preview");
  return (
    <div className="desk-overview">
      <header className="desk-heading">
        <div>
          <h1>Overview</h1>
          <p>
            Streaming activity, chart health, and the next actions for your
            desk.
          </p>
        </div>
        {can("observations.write") && (
          <Link href="/admin/intake" className="ops-button">
            <span aria-hidden="true">+</span> Enter streams
          </Link>
        )}
      </header>
      {loading && !data && <Notice>Loading overview…</Notice>}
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
          <div className="desk-overview-grid">
            <StreamingHistory latest={data.latest} history={data.history} />
            <Attention
              data={data}
              canPreview={canPreview}
              canInspectCollection={can("collection.read")}
            />
          </div>

          {!!shortcuts.length && (
            <section
              className="desk-section"
              aria-labelledby="desk-workflow-title"
            >
              <h2 id="desk-workflow-title">Daily workflow</h2>
              <div className="desk-shortcuts">
                {shortcuts.map(({ href, title, description, icon }) => (
                  <Link href={href} key={href}>
                    <span className="desk-shortcut-icon" aria-hidden="true">
                      {icon}
                    </span>
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <span aria-hidden="true" className="desk-shortcut-arrow">
                      →
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <div className="desk-records-grid">
            <section
              className="ops-panel"
              aria-labelledby="desk-publications-title"
            >
              <div className="desk-panel-heading">
                <h2 id="desk-publications-title">Recent publications</h2>
                {canPreview && (
                  <Link className="desk-inline-link" href="/admin/charts">
                    All charts <span aria-hidden="true">↗</span>
                  </Link>
                )}
              </div>
              {data.recentPublications.length ? (
                <ul className="desk-publications">
                  {data.recentPublications.map((item) => (
                    <li key={item.editionId}>
                      <Link
                        href={
                          canPreview
                            ? `/admin/charts/${item.chart}?date=${item.date}`
                            : `/api/v1/charts/${item.chart}/${item.date}`
                        }
                      >
                        <strong>{chartNames[item.chart] ?? item.chart}</strong>
                        <time dateTime={item.date}>
                          {shortDate.format(new Date(item.date))}
                        </time>
                        <span className="ops-status ops-status-good">
                          {item.status}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ops-muted">
                  No chart editions have been published.
                </p>
              )}
            </section>
            <section
              className="ops-panel"
              aria-labelledby="desk-activity-title"
            >
              <div className="desk-panel-heading">
                <h2 id="desk-activity-title">Recent activity</h2>
              </div>
              {data.recentActivity.length ? (
                <ul className="desk-activity">
                  {data.recentActivity.map((item, index) => (
                    <li key={`${item.createdAt}-${item.action}-${index}`}>
                      <span>{readableAction(item.action)}</span>
                      <time dateTime={item.createdAt}>
                        {shortTime.format(new Date(item.createdAt))} UTC
                      </time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ops-muted">
                  No administrative activity recorded.
                </p>
              )}
            </section>
          </div>

          <section
            className="desk-section"
            aria-labelledby="desk-catalogue-title"
          >
            <h2 id="desk-catalogue-title">Catalogue</h2>
            <dl className="desk-catalogue">
              <div>
                <dt>
                  <Link href="/admin/artists">Artists</Link>
                </dt>
                <dd>{displayCount(data.catalog.artists)}</dd>
              </div>
              <div>
                <dt>
                  <Link href="/admin/tracks">Songs</Link>
                </dt>
                <dd>{displayCount(data.catalog.trackedSongs)} tracked</dd>
              </div>
              <div>
                <dt>
                  <Link href="/admin/releases">Releases</Link>
                </dt>
                <dd>
                  {displayCount(data.catalog.albums + data.catalog.eps)} albums
                  and EPs
                </dd>
              </div>
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
