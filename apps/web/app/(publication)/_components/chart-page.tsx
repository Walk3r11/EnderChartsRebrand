import Link from "next/link";
import { redirect } from "next/navigation";
import {
  CHARTS,
  getEdition,
  type ChartKey,
  type PublicEdition,
} from "../../../lib/public-api";
import { formatChartDate } from "../../../lib/public-format";
import { EditionStatus, PublicationState } from "./publication";
import { RankingList } from "./rankings";

export type PublicationQuery = Record<string, string | string[] | undefined>;
const pageSize = 30;
const editionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const publicationTime = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function isChartDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(value) ||
    value.startsWith("0000")
  )
    return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function chartPageHref(edition: PublicEdition, afterRank: number) {
  const canonical = `/charts/${edition.chart}/${edition.date}`;
  const params = new URLSearchParams({
    after: String(afterRank),
    edition: edition.editionId,
  });
  return afterRank > 0 ? `${canonical}?${params}` : canonical;
}

export function DatePicker({
  chart,
  value,
}: {
  chart: ChartKey;
  value?: string;
}) {
  return (
    <form className="ec-date-picker" action={`/charts/${chart}`}>
      <label htmlFor="ec-edition-date">Jump to a chart date</label>
      <div>
        <input
          id="ec-edition-date"
          type="date"
          name="date"
          defaultValue={value}
          required
        />
        <button type="submit" className="ec-button">
          View date
        </button>
      </div>
    </form>
  );
}

function EditionOverview({ edition }: { edition: PublicEdition }) {
  const coverage = [
    { name: "Recordings", data: edition.coverage.recordings },
    { name: "Songs", data: edition.coverage.tracks },
    ...(edition.chart === "ender-200"
      ? [{ name: "Releases", data: edition.coverage.releases }]
      : []),
  ];
  return (
    <>
      <p className="ec-chart-issue">
        <time dateTime={edition.date}>{formatChartDate(edition.date)}</time>
        <EditionStatus status={edition.status} />
      </p>
      <dl className="ec-edition-meta">
        <div>
          <dt>Published</dt>
          <dd>
            <time dateTime={edition.publishedAt}>
              {publicationTime.format(new Date(edition.publishedAt))} UTC
            </time>
          </dd>
        </div>
        <div>
          <dt>Revision</dt>
          <dd>{edition.revision}</dd>
        </div>
        <div>
          <dt>Methodology</dt>
          <dd>
            <Link href="/methodology">
              Version {edition.methodologyVersion}
            </Link>
          </dd>
        </div>
      </dl>
      <details className="ec-coverage">
        <summary>Edition coverage</summary>
        <dl>
          {coverage.map(({ name, data }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                {data.verified === null || data.expected === null
                  ? "Unavailable"
                  : `${data.verified} of ${data.expected} verified`}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      {edition.status === "corrected" && (
        <aside className="ec-correction">
          <strong>Correction issued</strong>
          {edition.correctionReason && <p>{edition.correctionReason}</p>}
        </aside>
      )}
    </>
  );
}

function EditionNavigation({ edition }: { edition: PublicEdition }) {
  const base = `/charts/${edition.chart}`;
  return (
    <nav
      aria-label="Published edition navigation"
      className="ec-edition-navigation"
    >
      {edition.previousDate && (
        <Link href={`${base}/${edition.previousDate}`} prefetch={false}>
          <span aria-hidden="true">←</span> Previous edition
          <time dateTime={edition.previousDate}>
            {formatChartDate(edition.previousDate)}
          </time>
        </Link>
      )}
      {edition.nextDate && (
        <Link href={`${base}/${edition.nextDate}`} prefetch={false}>
          Next edition <span aria-hidden="true">→</span>
          <time dateTime={edition.nextDate}>
            {formatChartDate(edition.nextDate)}
          </time>
        </Link>
      )}
    </nav>
  );
}

export async function ChartPage({
  chart,
  requestedDate,
  query,
}: {
  chart: ChartKey;
  requestedDate?: string;
  query: PublicationQuery;
}) {
  if (!requestedDate && isChartDate(query.date))
    redirect(`/charts/${chart}/${query.date}`);
  const name = CHARTS[chart].name;
  const invalidDate = !requestedDate && query.date !== undefined;
  const rank = query.after;
  const expectedEdition = query.edition;
  const afterRank =
    typeof rank === "string" && /^[1-9]\d{0,2}$/u.test(rank) ? Number(rank) : 0;
  const validRankQuery =
    (rank === undefined && expectedEdition === undefined) ||
    (!!requestedDate &&
      afterRank > 0 &&
      afterRank < CHARTS[chart].capacity &&
      typeof expectedEdition === "string" &&
      editionIdPattern.test(expectedEdition));
  const base = `/charts/${chart}`;
  const archive = `/archive?chart=${chart}`;
  const canonical = requestedDate ? `${base}/${requestedDate}` : base;
  const result =
    invalidDate || !validRankQuery
      ? null
      : await getEdition(chart, {
          ...(requestedDate ? { date: requestedDate } : {}),
          ...(afterRank ? { afterRank } : {}),
          limit: pageSize,
        });
  const edition = result?.status === "ok" ? result.data : null;

  return (
    <article className="ec-chart-page">
      <div className="ec-chart-heading">
        <header>
          <h1>{name}</h1>
          {edition && <EditionOverview edition={edition} />}
        </header>
        <div className="ec-chart-actions">
          <DatePicker
            key={edition?.date ?? requestedDate ?? "latest"}
            chart={chart}
            {...(requestedDate ? { value: requestedDate } : {})}
          />
          <div className="ec-chart-links">
            {requestedDate && (
              <Link href={base} prefetch={false}>
                Latest edition
              </Link>
            )}
            <Link href={archive} prefetch={false}>
              Browse archive <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
      </div>
      {invalidDate || !validRankQuery ? (
        <PublicationState
          title={
            invalidDate
              ? "Choose a valid chart date"
              : "This rank page is unavailable"
          }
          href={canonical}
          action="Back to the chart"
        >
          <p>
            {invalidDate
              ? "Use the date field to open a chart edition."
              : "Open the edition and use its rank links to continue."}
          </p>
        </PublicationState>
      ) : edition ? (
        <>
          {(edition.previousDate || edition.nextDate) && (
            <EditionNavigation edition={edition} />
          )}
          {expectedEdition && expectedEdition !== edition.editionId ? (
            <PublicationState
              title="This edition has been updated"
              href={canonical}
              action="Open the current revision"
            >
              <p>Return to rank 1 to browse the updated results.</p>
            </PublicationState>
          ) : edition.items.length ? (
            <RankingList edition={edition} name={name} />
          ) : (
            <PublicationState title="No ranked entries">
              <p>
                {afterRank
                  ? "There are no ranks after the selected position."
                  : "This edition was published with an empty ranking."}
              </p>
            </PublicationState>
          )}
          {(!expectedEdition || expectedEdition === edition.editionId) &&
            (afterRank > 0 || edition.nextAfterRank !== null) && (
              <nav aria-label="Rank pages" className="ec-rank-pagination">
                {afterRank > 0 && (
                  <Link
                    href={chartPageHref(
                      edition,
                      Math.max(0, afterRank - pageSize),
                    )}
                    className="ec-button ec-button-light"
                    prefetch={false}
                  >
                    <span aria-hidden="true">←</span> Previous ranks
                  </Link>
                )}
                {edition.nextAfterRank !== null && (
                  <Link
                    href={chartPageHref(edition, edition.nextAfterRank)}
                    className="ec-button"
                    prefetch={false}
                  >
                    Next ranks <span aria-hidden="true">→</span>
                  </Link>
                )}
              </nav>
            )}
        </>
      ) : result?.status === "missing" ? (
        <PublicationState
          title={
            requestedDate
              ? "No published edition for this date"
              : "No charts published yet."
          }
          href={archive}
          action="Browse the archive"
        >
          {requestedDate && (
            <p>
              No {name} edition is available for{" "}
              <time dateTime={requestedDate}>
                {formatChartDate(requestedDate)}
              </time>
              .
            </p>
          )}
        </PublicationState>
      ) : (
        <PublicationState
          title="Chart temporarily unavailable"
          href={canonical}
          action="Try again"
        >
          <p>The edition could not be loaded. Try again in a moment.</p>
        </PublicationState>
      )}
    </article>
  );
}
