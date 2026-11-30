import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Artwork, hasArtwork } from "../_components/artwork";
import { PublicationState } from "../_components/publication";
import type { PublicResult } from "../../../lib/public-api";

export type PublicQuery = Record<string, string | string[] | undefined>;

export function single(value: PublicQuery[string]) {
  return typeof value === "string" ? value : undefined;
}

export function offset(value: PublicQuery[string]) {
  const input = single(value);
  return input && /^\d{1,4}$/.test(input) ? Number(input) : 0;
}

export function cursor(value: PublicQuery[string]) {
  const input = single(value);
  if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(input) || input.startsWith("0000"))
    return null;
  const parsed = new Date(input + "T00:00:00Z");
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === input
    ? input
    : null;
}

export function publicId(id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return id.toLowerCase();
}

export function publicHref(
  path: string,
  values: Record<string, string | number | null | undefined>,
  section?: string,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== "")
      params.set(key, String(value));
  }
  return (
    path + (params.size ? "?" + params : "") + (section ? "#" + section : "")
  );
}

export function LookupState<T>({
  result,
  subject,
  retry,
}: {
  result: PublicResult<T>;
  subject: string;
  retry: string;
}) {
  if (result.status === "missing" || result.status === "invalid") notFound();
  return (
    <PublicationState
      title={subject + " unavailable"}
      href="/search"
      action="Search the catalogue"
    >
      <p>
        The catalogue couldn’t load this page right now.{" "}
        <a href={retry}>Try again</a>.
      </p>
    </PublicationState>
  );
}

const providerLinks: Record<string, { label: string; hosts: string[] }> = {
  spotify: { label: "Spotify", hosts: ["open.spotify.com"] },
  soundcloud: {
    label: "SoundCloud",
    hosts: ["soundcloud.com", "www.soundcloud.com"],
  },
  x: {
    label: "X",
    hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
  },
  tiktok: { label: "TikTok", hosts: ["www.tiktok.com", "tiktok.com"] },
};

export function PlatformLinks({
  links,
}: {
  links: readonly { platform: string; url: string }[];
}) {
  const approved = links.flatMap(({ platform, url }) => {
    const details = providerLinks[platform.toLowerCase()];
    if (!details) return [];
    try {
      const target = new URL(url);
      return target.protocol === "https:" &&
        !target.username &&
        !target.password &&
        details.hosts.includes(target.hostname)
        ? [{ href: target.href, label: details.label }]
        : [];
    } catch {
      return [];
    }
  });
  if (approved.length === 0) return null;
  return (
    <ul className="pub-detail-platforms" aria-label="Platform links">
      {approved.map(({ href, label }) => (
        <li key={href}>
          <a href={href} rel="noreferrer">
            {label} <span aria-hidden="true">↗</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function DetailHeader({
  title,
  kind,
  descriptor,
  artworkRef,
  artworkWidth,
  artworkBannerRef,
  artworkBannerWidth,
  children,
}: {
  title: string;
  kind: "track" | "artist" | "release" | "release-family";
  descriptor: string;
  artworkRef?: string | null | undefined;
  artworkWidth?: number | undefined;
  artworkBannerRef?: string | null | undefined;
  artworkBannerWidth?: number | undefined;
  children?: ReactNode;
}) {
  return (
    <header className="pub-detail-header">
      {hasArtwork(artworkBannerRef) && (
        <Artwork
          title={title}
          kind={kind}
          artworkRef={artworkBannerRef}
          artworkWidth={artworkBannerWidth}
          className="pub-detail-banner"
          sizes="(min-width: 76rem) 74rem, 100vw"
          banner
          priority
        />
      )}
      <Artwork
        title={title}
        kind={kind}
        artworkRef={artworkRef ?? null}
        artworkWidth={artworkWidth}
        className="pub-detail-artwork"
        sizes="(max-width: 38rem) 9rem, (max-width: 68rem) 22vw, 15rem"
        priority={!hasArtwork(artworkBannerRef)}
      />
      <div>
        <p className="pub-detail-descriptor">{descriptor}</p>
        <h1>{title}</h1>
        {children}
      </div>
    </header>
  );
}

export function DetailSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      className="pub-detail-section"
      id={id}
      aria-labelledby={id + "-heading"}
    >
      <h2 id={id + "-heading"}>{title}</h2>
      {children}
    </section>
  );
}

export function CursorPager({
  current,
  next,
  href,
}: {
  current: string | null;
  next: string | null;
  href: (value: string | null) => string;
}) {
  return current || next ? (
    <nav className="pub-detail-pager" aria-label="History pages">
      {current && (
        <Link prefetch={false} href={href(null)}>
          Most recent
        </Link>
      )}
      {next && (
        <Link prefetch={false} href={href(next)}>
          Older results <span aria-hidden="true">→</span>
        </Link>
      )}
    </nav>
  ) : null;
}

export function OffsetPager({
  current,
  next,
  pageSize,
  href,
  label,
}: {
  current: number;
  next: number | null;
  pageSize: number;
  href: (value: number) => string;
  label: string;
}) {
  return current || next !== null ? (
    <nav className="pub-detail-pager" aria-label={label}>
      {current > 0 && (
        <Link prefetch={false} href={href(Math.max(0, current - pageSize))}>
          <span aria-hidden="true">←</span> Previous
        </Link>
      )}
      {next !== null && (
        <Link prefetch={false} href={href(next)}>
          Next <span aria-hidden="true">→</span>
        </Link>
      )}
    </nav>
  ) : null;
}

export const kinds = { ALBUM: "Album", EP: "EP", SINGLE: "Single" } as const;
export const chartName = {
  "ender-hot-100": "Ender Hot 100",
  "ender-200": "Ender 200",
} as const;
