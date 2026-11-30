import Link from "next/link";
import { formatChartDate } from "../../../lib/public-format";
import type {
  OffsetPage,
  ReleaseCard,
  TrackCard,
} from "../../../lib/public-api";
import { Artwork, hasArtwork } from "../_components/artwork";
import { kinds, OffsetPager } from "./parts";

export function ReleaseList({
  page,
  current,
  pageSize,
  href,
  empty = "There are no public releases to show.",
}: {
  page: OffsetPage<ReleaseCard>;
  current: number;
  pageSize: number;
  href: (page: number) => string;
  empty?: string;
}) {
  return (
    <>
      {page.items.length ? (
        <ul className="pub-detail-list">
          {page.items.map((item) => (
            <li key={item.id}>
              <Link prefetch={false} href={"/releases/" + item.id}>
                <span className="pub-detail-list-subject">
                  {hasArtwork(item.artworkRef) && (
                    <Artwork
                      decorative
                      title={item.title}
                      kind="release"
                      artworkRef={item.artworkRef}
                      artworkWidth={item.artworkWidth}
                      sizes="2.3rem"
                    />
                  )}
                  <strong>{item.title}</strong>
                </span>
                <span>
                  {kinds[item.kind]}
                  {item.edition !== "STANDARD" &&
                    " · " + item.edition.toLowerCase()}
                  {item.releaseDate && (
                    <>
                      {" "}
                      ·{" "}
                      <time dateTime={item.releaseDate}>
                        {formatChartDate(item.releaseDate)}
                      </time>
                    </>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
      <OffsetPager
        current={current}
        next={page.nextOffset}
        pageSize={pageSize}
        href={href}
        label="Release pages"
      />
    </>
  );
}

export function SongList({
  page,
  current,
  pageSize,
  href,
}: {
  page: OffsetPage<TrackCard>;
  current: number;
  pageSize: number;
  href: (page: number) => string;
}) {
  return (
    <>
      {page.items.length ? (
        <ul className="pub-detail-list">
          {page.items.map((item) => (
            <li key={item.id}>
              <Link prefetch={false} href={"/songs/" + item.id}>
                <span className="pub-detail-list-subject">
                  {hasArtwork(item.artworkRef) && (
                    <Artwork
                      decorative
                      title={item.title}
                      kind="track"
                      artworkRef={item.artworkRef}
                      artworkWidth={item.artworkWidth}
                      sizes="2.3rem"
                    />
                  )}
                  <strong>{item.title}</strong>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No public songs to show.</p>
      )}
      <OffsetPager
        current={current}
        next={page.nextOffset}
        pageSize={pageSize}
        href={href}
        label="Song pages"
      />
    </>
  );
}
