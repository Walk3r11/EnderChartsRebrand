import Link from "next/link";
import { Artwork } from "../_components/artwork";
import {
  DetailSection,
  kinds,
  OffsetPager,
  offset,
  publicHref,
  single,
  type PublicQuery,
} from "../_history/parts";
import { getPublic, type PublicSearch } from "../../../lib/public-api";
import "../_history/history.css";

const groups = {
  artists: "Artists",
  tracks: "Songs",
  releases: "Releases",
} as const;
type Group = keyof typeof groups;
const categoryKeys: Group[] = ["artists", "tracks", "releases"];
const pageSize = 12;

type SearchHit = {
  id: string;
  title: string;
  href: string;
  detail: string;
  kind: "artist" | "track" | "release";
  artworkRef?: string | null | undefined;
  artworkWidth?: number | undefined;
};

function Results({
  group,
  items,
  next,
  selected,
  current,
  q,
}: {
  group: Group;
  items: SearchHit[];
  next: number | null;
  selected: string;
  current: number;
  q: string;
}) {
  return (
    <DetailSection id={group} title={groups[group]}>
      {items.length ? (
        <ul className="pub-search-results">
          {items.map((item) => (
            <li key={item.id}>
              <Link prefetch={false} href={item.href} aria-label={item.title}>
                <Artwork
                  decorative
                  title={item.title}
                  kind={item.kind}
                  artworkRef={item.artworkRef}
                  artworkWidth={item.artworkWidth}
                />
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No {groups[group].toLowerCase()} matched this search.</p>
      )}
      {selected === "all" ? (
        next !== null && (
          <Link
            prefetch={false}
            className="pub-search-more"
            href={publicHref("/search", { q, category: group }, group)}
          >
            Browse {groups[group].toLowerCase()} results{" "}
            <span aria-hidden="true">→</span>
          </Link>
        )
      ) : (
        <OffsetPager
          current={current}
          next={next}
          pageSize={pageSize}
          label={`${groups[group]} result pages`}
          href={(value) =>
            publicHref(
              "/search",
              { q, category: group, offset: value || null },
              group,
            )
          }
        />
      )}
    </DetailSection>
  );
}

export const metadata = {
  title: "Search",
  robots: { index: false, follow: false },
};

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<PublicQuery>;
}) {
  const query = await searchParams;
  const raw = single(query.q) ?? "";
  const q = raw.trim();
  const categoryInput = single(query.category);
  const category = categoryKeys.find((key) => key === categoryInput) ?? "all";
  const current = category === "all" ? 0 : offset(query.offset);
  const valid = q.length >= 2 && q.length <= 100 && !/[%_\\]/.test(q);
  const result = valid
    ? await getPublic<PublicSearch>("/search", {
        q,
        limit: pageSize,
        offset: current,
      })
    : null;
  const data = result?.status === "ok" ? result.data : null;

  const results: Record<Group, SearchHit[]> = {
    artists:
      data?.artists.items.map((item) => ({
        id: item.id,
        title: item.displayName,
        href: "/artists/" + item.id,
        detail: "Artist",
        kind: "artist",
        artworkRef: item.artworkRef,
        artworkWidth: item.artworkWidth,
      })) ?? [],
    tracks:
      data?.tracks.items.map((item) => ({
        id: item.id,
        title: item.title,
        href: "/songs/" + item.id,
        detail: "Song",
        kind: "track",
        artworkRef: item.artworkRef,
        artworkWidth: item.artworkWidth,
      })) ?? [],
    releases:
      data?.releases.items.map((item) => ({
        id: item.id,
        title: item.title,
        href: "/releases/" + item.id,
        detail: kinds[item.kind],
        kind: "release",
        artworkRef: item.artworkRef,
        artworkWidth: item.artworkWidth,
      })) ?? [],
  };

  const visible = category === "all" ? categoryKeys : [category];
  const empty = data && visible.every((group) => results[group].length === 0);
  return (
    <div className="pub-detail pub-search">
      <header className="pub-search-heading">
        <h1>Search</h1>
        <form
          className="pub-search-form"
          action="/search"
          method="get"
          role="search"
          aria-label="Catalogue search"
        >
          <label htmlFor="catalogue-query">Artist, song, album or EP</label>
          <div>
            <input
              id="catalogue-query"
              name="q"
              type="search"
              defaultValue={raw.slice(0, 100)}
              minLength={2}
              maxLength={100}
              required
            />
            <button type="submit">Search</button>
          </div>
        </form>
      </header>
      {!q && (
        <p>Find music and artists featured in the EnderCharts catalogue.</p>
      )}
      {q && !valid && (
        <p role="alert">
          Enter 2–100 characters. Search terms can’t include percent signs,
          underscores, or backslashes.
        </p>
      )}
      {result && result.status !== "ok" && (
        <p role="alert">
          Search is unavailable right now.{" "}
          <a
            href={publicHref("/search", {
              q,
              category,
              offset: current || null,
            })}
          >
            Try again
          </a>
          .
        </p>
      )}

      {data && (
        <>
          <div className="pub-search-tools">
            <p>
              Results for <strong>{q}</strong>
            </p>
            <nav
              className="pub-detail-tabs"
              aria-label="Search result categories"
            >
              <Link
                prefetch={false}
                href={publicHref("/search", { q })}
                aria-current={category === "all" ? "page" : undefined}
              >
                All
              </Link>
              {categoryKeys.map((key) => (
                <Link
                  prefetch={false}
                  key={key}
                  href={publicHref("/search", { q, category: key }, key)}
                  aria-current={category === key ? "page" : undefined}
                >
                  {groups[key]}
                </Link>
              ))}
            </nav>
          </div>
          {empty && current === 0 ? (
            <p className="pub-search-empty">
              No matching{" "}
              {category === "all"
                ? "artists, songs or releases"
                : groups[category].toLowerCase()}
              . Try another name or title.
            </p>
          ) : (
            <div className="pub-search-groups" data-single={category !== "all"}>
              {visible.map((group) => (
                <Results
                  key={group}
                  group={group}
                  items={results[group]}
                  next={data[group].nextOffset}
                  selected={category}
                  current={current}
                  q={q}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
