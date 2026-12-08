import { publicationCanonical } from "../../../../lib/site-indexing";
import Link from "next/link";
import { EditionStatus } from "../../_components/publication";
import { ReleaseList, SongList } from "../../_history/listings";
import {
  chartName,
  cursor,
  CursorPager,
  DetailHeader,
  DetailSection,
  LookupState,
  offset,
  PlatformLinks,
  publicHref,
  publicId,
  single,
  type PublicQuery,
} from "../../_history/parts";
import {
  getPublic,
  type ArtistAppearances,
  type OffsetPage,
  type PublicArtist,
  type ReleaseCard,
  type TrackCard,
} from "../../../../lib/public-api";
import { formatChartDate } from "../../../../lib/public-format";
import "../../_history/history.css";

const pageSize = 12;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = publicId((await params).id);
  const subject = await getPublic<PublicArtist>(`/artists/${id}`);
  return {
    ...publicationCanonical(`/artists/${id}`),
    title: subject.status === "ok" ? subject.data.displayName : "Artist",
  };
}

export default async function ArtistPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PublicQuery>;
}) {
  const [{ id: routeId }, query] = await Promise.all([params, searchParams]);
  const id = publicId(routeId);
  const trackOffset = offset(query.trackOffset);
  const releaseOffset = offset(query.releaseOffset);
  const chartBefore = cursor(query.chartBefore);
  const chart =
    single(query.chart) === "ender-200" ? "ender-200" : "ender-hot-100";
  const path = "/artists/" + id;
  const state = {
    trackOffset: trackOffset || null,
    releaseOffset: releaseOffset || null,
    chart,
    chartBefore,
  };
  const result = await getPublic<PublicArtist>("/artists/" + id);
  if (result.status !== "ok")
    return <LookupState result={result} subject="Artist" retry={path} />;

  const [tracks, releases, appearances] = await Promise.all([
    getPublic<OffsetPage<TrackCard>>(`/artists/${id}/tracks`, {
      offset: trackOffset,
      limit: pageSize,
    }),
    getPublic<OffsetPage<ReleaseCard>>(`/artists/${id}/discography`, {
      offset: releaseOffset,
      limit: pageSize,
    }),
    getPublic<ArtistAppearances>(`/artists/${id}/chart-appearances`, {
      chart,
      before: chartBefore,
      limit: 12,
    }),
  ]);
  const artist = result.data;
  const displayedRanks =
    appearances.status === "ok"
      ? appearances.data.items.flatMap(({ entries }) =>
          entries.map(({ rank }) => rank),
        )
      : [];
  return (
    <article className="pub-detail">
      <DetailHeader
        title={artist.displayName}
        kind="artist"
        descriptor="Artist"
        artworkRef={artist.artworkRef}
        artworkWidth={artist.artworkWidth}
        artworkBannerRef={artist.artworkBannerRef}
        artworkBannerWidth={artist.artworkBannerWidth}
      >
        {artist.biography && (
          <p className="pub-detail-biography">{artist.biography}</p>
        )}
        <PlatformLinks links={artist.profiles} />
      </DetailHeader>

      <div className="pub-detail-columns">
        <DetailSection id="songs" title="Songs">
          {tracks.status === "ok" ? (
            <SongList
              page={tracks.data}
              current={trackOffset}
              pageSize={pageSize}
              href={(value) =>
                publicHref(
                  path,
                  { ...state, trackOffset: value || null },
                  "songs",
                )
              }
            />
          ) : (
            <p>Credited songs are unavailable right now.</p>
          )}
        </DetailSection>

        <DetailSection id="discography" title="Discography">
          {releases.status === "ok" ? (
            <ReleaseList
              page={releases.data}
              current={releaseOffset}
              pageSize={pageSize}
              href={(value) =>
                publicHref(
                  path,
                  { ...state, releaseOffset: value || null },
                  "discography",
                )
              }
            />
          ) : (
            <p>Discography is unavailable right now.</p>
          )}
        </DetailSection>
      </div>

      <DetailSection id="chart-appearances" title="Chart appearances">
        <nav
          className="pub-detail-tabs"
          aria-label="Chart for artist appearances"
        >
          {(["ender-hot-100", "ender-200"] as const).map((key) => (
            <Link
              prefetch={false}
              key={key}
              href={publicHref(
                path,
                { ...state, chart: key, chartBefore: null },
                "chart-appearances",
              )}
              aria-current={chart === key ? "page" : undefined}
            >
              {chartName[key]}
            </Link>
          ))}
        </nav>
        {displayedRanks.length > 0 && (
          <p className="pub-history-note">
            On the dates shown, best credited position was{" "}
            <strong>#{Math.min(...displayedRanks)}</strong> across{" "}
            <strong>{displayedRanks.length}</strong> credited{" "}
            {displayedRanks.length === 1 ? "appearance" : "appearances"}.
          </p>
        )}
        {appearances.status === "ok" && appearances.data.items.length > 0 ? (
          <ol className="pub-appearances">
            {appearances.data.items.map(
              ({ editionId, date, status, entries }) => (
                <li key={editionId}>
                  <div className="pub-appearance-date">
                    <Link prefetch={false} href={`/charts/${chart}/${date}`}>
                      <time dateTime={date}>{formatChartDate(date)}</time>
                    </Link>
                    <EditionStatus status={status} />
                  </div>
                  <ol className="pub-appearance-ranks">
                    {entries.map(({ rank, subject }) => (
                      <li key={subject.id} value={rank}>
                        <span
                          className="pub-appearance-rank"
                          aria-label={`Rank ${rank}`}
                        >
                          #{rank}
                        </span>
                        <Link
                          prefetch={false}
                          href={
                            subject.type === "track"
                              ? "/songs/" + subject.id
                              : subject.release
                                ? "/releases/" + subject.release.id
                                : "/release-families/" + subject.id
                          }
                        >
                          {subject.title}
                        </Link>
                      </li>
                    ))}
                  </ol>
                </li>
              ),
            )}
          </ol>
        ) : (
          <p>
            {appearances.status === "unavailable"
              ? "Chart appearances are unavailable right now."
              : "No published appearances for this chart and date range."}
          </p>
        )}
        <CursorPager
          current={chartBefore}
          next={
            appearances.status === "ok" ? appearances.data.nextBefore : null
          }
          href={(value) =>
            publicHref(
              path,
              { ...state, chartBefore: value },
              "chart-appearances",
            )
          }
        />
      </DetailSection>
    </article>
  );
}
