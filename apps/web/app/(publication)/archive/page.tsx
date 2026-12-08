import { publicationCanonical } from "../../../lib/site-indexing";
import Link from "next/link";
import {
  CHARTS,
  getArchive,
  isChartKey,
  type ChartKey,
} from "../../../lib/public-api";
import { formatChartDate } from "../../../lib/public-format";
import {
  DatePicker,
  isChartDate,
  type PublicationQuery,
} from "../_components/chart-page";
import { EditionStatus, PublicationState } from "../_components/publication";

export function generateMetadata() {
  return {
    title: "Chart archive | EnderCharts",
    ...publicationCanonical("/archive"),
  };
}

function archiveHref(chart: ChartKey, before?: string) {
  const search = new URLSearchParams({ chart });
  if (before) search.set("before", before);
  return `/archive?${search}`;
}

export default async function ArchivePage({
  searchParams,
}: {
  searchParams: Promise<PublicationQuery>;
}) {
  const { chart: selection, before } = await searchParams;
  const chart =
    typeof selection === "string" && isChartKey(selection)
      ? selection
      : "ender-hot-100";
  const invalid =
    (selection !== undefined && selection !== chart) ||
    (before !== undefined && !isChartDate(before));
  const result = invalid
    ? null
    : await getArchive(chart, {
        ...(typeof before === "string" ? { before } : {}),
        limit: 25,
      });
  return (
    <article className="ec-archive">
      <div className="ec-chart-heading">
        <header>
          <h1>Chart archive</h1>
          <p>Browse published editions and their latest revisions.</p>
        </header>
        <div className="ec-chart-actions">
          <DatePicker chart={chart} />
        </div>
      </div>
      <nav aria-label="Choose a chart archive" className="ec-archive-tabs">
        {(Object.keys(CHARTS) as ChartKey[]).map((key) => (
          <Link
            key={key}
            href={archiveHref(key)}
            aria-current={key === chart ? "page" : undefined}
            prefetch={false}
          >
            {CHARTS[key].name}
          </Link>
        ))}
      </nav>
      {invalid ? (
        <PublicationState
          title="These archive filters are unavailable"
          href="/archive"
          action="Browse latest editions"
        >
          <p>Choose a chart or enter a valid calendar date.</p>
        </PublicationState>
      ) : result?.status === "ok" && result.data.items.length ? (
        <>
          <ol
            className="ec-archive-list"
            aria-label={`${CHARTS[chart].name} editions`}
          >
            {result.data.items.map((item) => (
              <li key={item.editionId}>
                <Link href={`/charts/${chart}/${item.date}`} prefetch={false}>
                  <time dateTime={item.date}>{formatChartDate(item.date)}</time>
                  <span className="ec-archive-revision">
                    Revision {item.revision}
                  </span>
                  <EditionStatus status={item.status} />
                  <span className="ec-archive-arrow" aria-hidden="true">
                    ↗
                  </span>
                </Link>
              </li>
            ))}
          </ol>
          {(before || result.data.nextBefore) && (
            <nav aria-label="Archive pages" className="ec-rank-pagination">
              {before && (
                <Link
                  href={archiveHref(chart)}
                  className="ec-button ec-button-light"
                  prefetch={false}
                >
                  <span aria-hidden="true">←</span> Latest editions
                </Link>
              )}
              {result.data.nextBefore && (
                <Link
                  href={archiveHref(chart, result.data.nextBefore)}
                  className="ec-button"
                  prefetch={false}
                >
                  Older editions <span aria-hidden="true">→</span>
                </Link>
              )}
            </nav>
          )}
        </>
      ) : result?.status === "ok" || result?.status === "missing" ? (
        <PublicationState
          title={before ? "No older editions" : "No published editions yet"}
          href={before ? archiveHref(chart) : undefined}
          action={before ? "Browse latest editions" : undefined}
        >
          <p>
            {before
              ? "You have reached the start of this chart’s archive."
              : `Published ${CHARTS[chart].name} editions will appear here.`}
          </p>
        </PublicationState>
      ) : (
        <PublicationState
          title="Archive temporarily unavailable"
          href={archiveHref(
            chart,
            typeof before === "string" ? before : undefined,
          )}
          action="Try again"
        >
          <p>The archive could not be loaded. Try again in a moment.</p>
        </PublicationState>
      )}
    </article>
  );
}
