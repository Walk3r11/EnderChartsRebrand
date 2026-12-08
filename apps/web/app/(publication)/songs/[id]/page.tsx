import { publicationCanonical } from "../../../../lib/site-indexing";
import { ArtistCredits } from "../../_components/publication";
import { Histories } from "../../_history/histories";
import { ReleaseList } from "../../_history/listings";
import {
  cursor,
  DetailHeader,
  DetailSection,
  LookupState,
  offset,
  PlatformLinks,
  publicHref,
  publicId,
  type PublicQuery,
} from "../../_history/parts";
import {
  getPublic,
  type PublicSubjectHistory,
  type OffsetPage,
  type PublicTrack,
  type ReleaseCard,
} from "../../../../lib/public-api";
import { formatChartDate } from "../../../../lib/public-format";
import "../../_history/history.css";

const historyLimit = 30;
const releaseLimit = 12;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = publicId((await params).id);
  const subject = await getPublic<PublicTrack>(`/tracks/${id}`);
  return {
    ...publicationCanonical(`/songs/${id}`),
    title: subject.status === "ok" ? subject.data.title : "Song",
  };
}

export default async function SongPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PublicQuery>;
}) {
  const [{ id: routeId }, query] = await Promise.all([params, searchParams]);
  const id = publicId(routeId);
  const path = "/songs/" + id;
  const releaseOffset = offset(query.releaseOffset);
  const streamsBefore = cursor(query.streamsBefore);
  const ranksBefore = cursor(query.ranksBefore);
  const state = {
    releaseOffset: releaseOffset || null,
    streamsBefore,
    ranksBefore,
  };
  const result = await getPublic<PublicTrack>("/tracks/" + id);
  if (result.status !== "ok")
    return <LookupState result={result} subject="Song" retry={path} />;

  const song = result.data;
  const [releases, history] = await Promise.all([
    getPublic<OffsetPage<ReleaseCard>>(`/tracks/${id}/releases`, {
      offset: releaseOffset,
      limit: releaseLimit,
    }),
    getPublic<PublicSubjectHistory>(`/tracks/${id}/history`, {
      streamsBefore,
      ranksBefore,
      limit: historyLimit,
    }),
  ]);
  return (
    <article className="pub-detail">
      <DetailHeader
        title={song.title}
        kind="track"
        descriptor="Song"
        artworkRef={song.artworkRef}
        artworkWidth={song.artworkWidth}
      >
        <ArtistCredits artists={song.artists} />
        {song.releaseDate && (
          <p>
            Released{" "}
            <time dateTime={song.releaseDate}>
              {formatChartDate(song.releaseDate)}
            </time>
          </p>
        )}
        <PlatformLinks links={song.platformLinks} />
      </DetailHeader>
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
          publicHref(path, { ...state, ranksBefore: value }, "chart-history")
        }
      />
      <DetailSection id="releases" title="Appears on">
        {releases.status === "ok" ? (
          <ReleaseList
            page={releases.data}
            current={releaseOffset}
            pageSize={releaseLimit}
            href={(value) =>
              publicHref(
                path,
                { ...state, releaseOffset: value || null },
                "releases",
              )
            }
          />
        ) : (
          <p>Release associations are unavailable right now.</p>
        )}
      </DetailSection>
    </article>
  );
}
