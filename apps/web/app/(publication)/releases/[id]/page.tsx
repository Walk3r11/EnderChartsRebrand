import { publicationCanonical } from "../../../../lib/site-indexing";
import Link from "next/link";
import { ArtistCredits } from "../../_components/publication";
import { Histories } from "../../_history/histories";
import {
  cursor,
  DetailHeader,
  DetailSection,
  LookupState,
  PlatformLinks,
  publicHref,
  publicId,
  kinds,
  type PublicQuery,
} from "../../_history/parts";
import {
  getPublic,
  type PublicSubjectHistory,
  type PublicRelease,
} from "../../../../lib/public-api";
import { formatChartDate } from "../../../../lib/public-format";
import "../../_history/history.css";

const historyLimit = 30;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = publicId((await params).id);
  const subject = await getPublic<PublicRelease>(`/releases/${id}`);
  return {
    ...publicationCanonical(`/releases/${id}`),
    title: subject.status === "ok" ? subject.data.title : "Release",
  };
}

export default async function ReleasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PublicQuery>;
}) {
  const [{ id: routeId }, query] = await Promise.all([params, searchParams]);
  const id = publicId(routeId);
  const path = "/releases/" + id;
  const streamsBefore = cursor(query.streamsBefore);
  const ranksBefore = cursor(query.ranksBefore);
  const state = { streamsBefore, ranksBefore };
  const result = await getPublic<PublicRelease>("/releases/" + id);
  if (result.status !== "ok")
    return <LookupState result={result} subject="Release" retry={path} />;

  const release = result.data;
  const tracks = Map.groupBy(release.tracks, ({ discNumber }) => discNumber);
  const history =
    release.kind === "SINGLE"
      ? null
      : await getPublic<PublicSubjectHistory>(`/releases/${id}/history`, {
          streamsBefore,
          ranksBefore,
          limit: historyLimit,
        });
  return (
    <article className="pub-detail">
      <DetailHeader
        title={release.title}
        kind="release"
        descriptor={kinds[release.kind]}
        artworkRef={release.artworkRef}
        artworkWidth={release.artworkWidth}
      >
        <ArtistCredits artists={release.artists} />
        <p>
          {release.releaseDate ? (
            <>
              Released{" "}
              <time dateTime={release.releaseDate}>
                {formatChartDate(release.releaseDate)}
              </time>
            </>
          ) : (
            "Release date unavailable"
          )}
          {release.edition !== "STANDARD" &&
            " · " + release.edition.toLowerCase() + " edition"}
        </p>
        <p>
          <Link prefetch={false} href={"/release-families/" + release.familyId}>
            Browse related editions
          </Link>
        </p>
        <PlatformLinks links={release.platformLinks} />
      </DetailHeader>
      <DetailSection id="tracklist" title="Tracklist">
        {release.tracks.length ? (
          Array.from(tracks, ([disc, songs]) => (
            <div className="pub-track-disc" key={disc}>
              {tracks.size > 1 && <h3>Disc {disc}</h3>}
              <ol className="pub-detail-tracks">
                {songs.map(({ trackNumber, track }) => (
                  <li key={trackNumber} value={trackNumber}>
                    <Link prefetch={false} href={"/songs/" + track.id}>
                      {track.title}
                    </Link>
                  </li>
                ))}
              </ol>
            </div>
          ))
        ) : (
          <p>No public tracks are listed for this edition.</p>
        )}
      </DetailSection>
      {release.kind === "SINGLE" ? (
        <DetailSection id="chart-history" title="Song performance">
          <p>
            Open a song in the tracklist for its Ender Hot 100 appearances and
            verified streams.
          </p>
        </DetailSection>
      ) : (
        <>
          <p className="pub-release-attribution">
            Ender 200 performance is reported for the release family, using the
            tracks attributed to it on each chart date.
          </p>
          <Histories
            history={history}
            streamsBefore={streamsBefore}
            ranksBefore={ranksBefore}
            streamHref={(value) =>
              publicHref(
                path,
                { ...state, streamsBefore: value },
                "streaming-history",
              )
            }
            rankHref={(value) =>
              publicHref(
                path,
                { ...state, ranksBefore: value },
                "chart-history",
              )
            }
          />
        </>
      )}
    </article>
  );
}
