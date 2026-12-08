import { publicationCanonical } from "../../lib/site-indexing";
import Link from "next/link";
import {
  CHARTS,
  getEdition,
  type ChartKey,
  type PublicResult,
  type PublicEdition,
} from "../../lib/public-api";
import { formatChartDate } from "../../lib/public-format";
import { Artwork } from "./_components/artwork";
import { ArtistCredits, EditionStatus } from "./_components/publication";
import {
  RankingPreview,
  StreamValue,
  subjectHref,
} from "./_components/rankings";

export function generateMetadata() {
  return publicationCanonical("/");
}

function FeaturedChart({
  chart,
  result,
}: {
  chart: ChartKey;
  result: PublicResult<PublicEdition>;
}) {
  const edition = result.status === "ok" ? result.data : null;
  const name = CHARTS[chart].name;
  const leader = edition?.items.find(({ rank }) => rank === 1);
  const preview = edition?.items.filter(({ rank }) => rank !== 1) ?? [];
  return (
    <section
      className="ec-feature"
      data-chart={chart}
      aria-labelledby={`${chart}-title`}
    >
      <header className="ec-feature-heading">
        <h2 id={`${chart}-title`}>
          <Link href={`/charts/${chart}`} prefetch={false}>
            {name}
          </Link>
        </h2>
        {edition && (
          <p className="ec-issue">
            <time dateTime={edition.date}>{formatChartDate(edition.date)}</time>
            <EditionStatus status={edition.status} />
          </p>
        )}
      </header>
      {leader && edition ? (
        <>
          <div className="ec-leader">
            <Artwork
              title={leader.subject.title}
              kind={leader.subject.type}
              className="ec-leader-art"
              artworkRef={leader.subject.artworkRef}
              artworkWidth={leader.subject.artworkWidth}
              sizes="(max-width: 36rem) 32vw, 14rem"
              priority
            />
            <div className="ec-leader-copy">
              <p className="ec-no-one">No. 1</p>
              <h3>
                <Link href={subjectHref(leader.subject)} prefetch={false}>
                  {leader.subject.title}
                </Link>
              </h3>
              <ArtistCredits artists={leader.subject.artists} />
              <p className="ec-leader-streams">
                <strong>
                  <StreamValue value={leader.streams.combined} />
                </strong>{" "}
                verified daily streams
              </p>
            </div>
          </div>
          {preview.length > 0 && <RankingPreview items={preview} name={name} />}
        </>
      ) : (
        <p className="ec-feature-empty">
          {edition
            ? "There are no ranked entries in this edition."
            : result.status === "missing"
              ? "The first edition has yet to be published."
              : "The latest edition is temporarily unavailable."}
        </p>
      )}
      <footer className="ec-feature-tail">
        <Link
          href={
            edition ? `/charts/${chart}/${edition.date}` : `/charts/${chart}`
          }
          className="ec-text-link"
          prefetch={false}
        >
          View {name} <span aria-hidden="true">↗</span>
        </Link>
      </footer>
    </section>
  );
}

export default async function HomePage() {
  const [hot, albums] = await Promise.all([
    getEdition("ender-hot-100", { limit: 5 }),
    getEdition("ender-200", { limit: 5 }),
  ]);
  return (
    <>
      <header className="ec-home-header">
        <h1>
          EnderCharts<span aria-hidden="true">.</span>
        </h1>
        <p>Daily music charts for the Ender community.</p>
      </header>
      {hot.status === "missing" && albums.status === "missing" && (
        <p className="ec-home-notice">No charts published yet.</p>
      )}
      <div className="ec-feature-grid">
        <FeaturedChart chart="ender-hot-100" result={hot} />
        <FeaturedChart chart="ender-200" result={albums} />
      </div>
    </>
  );
}
