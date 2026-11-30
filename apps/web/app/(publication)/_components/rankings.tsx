import Link from "next/link";
import type { PublicEdition } from "../../../lib/public-api";
import { formatChartDate, formatStreams } from "../../../lib/public-format";
import { Artwork } from "./artwork";
import { ArtistCredits } from "./publication";

export type RankingEntry = PublicEdition["items"][number];

export function subjectHref({ type, id, release }: RankingEntry["subject"]) {
  if (type === "track") return `/songs/${id}`;
  return release ? `/releases/${release.id}` : `/release-families/${id}`;
}

export function StreamValue({ value }: { value: string | null }) {
  return value === null ? (
    <span className="ec-missing-number">Unavailable</span>
  ) : (
    <>{formatStreams(value)}</>
  );
}

function Movement({ entry }: { entry: RankingEntry }) {
  if (entry.debut) return <span className="ec-move ec-move-new">Debut</span>;
  if (entry.reentry)
    return <span className="ec-move ec-move-new">Re-entry</span>;
  const change = entry.rankChange;
  if (change === null) return <span className="ec-move">Unavailable</span>;
  if (change === 0) return <span className="ec-move">Unchanged</span>;
  return (
    <span className={`ec-move ec-move-${change > 0 ? "up" : "down"}`}>
      <span aria-hidden="true">{change > 0 ? "↑" : "↓"}</span>{" "}
      <span className="ec-sr">{change > 0 ? "Up " : "Down "}</span>
      {Math.abs(change)}
    </span>
  );
}

export function RankingPreview({
  items,
  name,
}: {
  items: readonly RankingEntry[];
  name: string;
}) {
  return (
    <ol className="ec-preview-list" aria-label={`${name} preview`}>
      {items.map((entry) => (
        <li key={entry.subject.id}>
          <span className="ec-preview-position">
            <span className="ec-sr">Rank </span>
            {entry.rank}
          </span>
          <span className="ec-preview-subject">
            <Link
              className="ec-subject-link"
              href={subjectHref(entry.subject)}
              prefetch={false}
            >
              {entry.subject.title}
            </Link>
            <ArtistCredits artists={entry.subject.artists} />
          </span>
          <span className="ec-preview-streams">
            <StreamValue value={entry.streams.combined} />
            <span className="ec-sr"> verified daily streams</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function RankingList({
  edition,
  name,
}: {
  edition: PublicEdition;
  name: string;
}) {
  return (
    <section aria-labelledby="ec-ranking-title" className="ec-rankings">
      <h2 id="ec-ranking-title" className="ec-sr">
        {name} rankings
      </h2>
      <div className="ec-rankings-head" aria-hidden="true">
        <span>Rank</span>
        <span>{edition.chart === "ender-hot-100" ? "Song" : "Release"}</span>
        <span>Movement</span>
        <span className="ec-stat-head">
          <span>Previous</span>
          <span>Peak</span>
          <span>Days</span>
          <span>No. 1 days</span>
        </span>
        <span>Daily streams</span>
      </div>
      <ol className="ec-ranking-list" start={edition.items[0]?.rank ?? 1}>
        {edition.items.map((entry) => (
          <li
            key={entry.subject.id}
            className="ec-ranking-row"
            data-leader={entry.rank === 1}
          >
            <span className="ec-rank">
              <span className="ec-sr">Rank </span>
              {entry.rank}
            </span>
            <div className="ec-ranked-subject">
              <Artwork
                title={entry.subject.title}
                kind={entry.subject.type}
                artworkRef={entry.subject.artworkRef}
                artworkWidth={entry.subject.artworkWidth}
              />
              <div>
                <Link
                  href={subjectHref(entry.subject)}
                  className="ec-subject-link"
                  prefetch={false}
                >
                  {entry.subject.title}
                </Link>
                <ArtistCredits artists={entry.subject.artists} />
              </div>
            </div>
            <div className="ec-ranked-move">
              <Movement entry={entry} />
            </div>
            <dl className="ec-ranking-stats">
              <div>
                <dt>Previous rank</dt>
                <dd>
                  {entry.previousRank ?? "—"}
                  {entry.previousRankDate && (
                    <span className="ec-previous-date">
                      {formatChartDate(entry.previousRankDate)}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Peak rank</dt>
                <dd>{entry.peakRank ?? "—"}</dd>
              </div>
              <div>
                <dt>Days charted</dt>
                <dd>{entry.daysOnChart ?? "—"}</dd>
              </div>
              <div>
                <dt>Days at No. 1</dt>
                <dd>{entry.daysAtNumberOne ?? "—"}</dd>
              </div>
            </dl>
            <div className="ec-ranked-streams">
              <div className="ec-ranked-total">
                <span className="ec-streams-label">
                  Verified daily streams{" "}
                </span>
                <StreamValue value={entry.streams.combined} />
              </div>
              <details>
                <summary>Platform split</summary>
                <dl>
                  <div>
                    <dt>Spotify</dt>
                    <dd>
                      <StreamValue value={entry.streams.spotify} />
                    </dd>
                  </div>
                  <div>
                    <dt>SoundCloud</dt>
                    <dd>
                      <StreamValue value={entry.streams.soundcloud} />
                    </dd>
                  </div>
                </dl>
              </details>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
