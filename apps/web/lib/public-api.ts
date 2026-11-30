import "server-only";
import { cache } from "react";

export const CHARTS = {
  "ender-hot-100": { name: "Ender Hot 100", capacity: 100, subject: "songs" },
  "ender-200": { name: "Ender 200", capacity: 200, subject: "releases" },
} as const;

export type ChartKey = keyof typeof CHARTS;
export type PublicResult<T> =
  { status: "ok"; data: T } | { status: "missing" | "invalid" | "unavailable" };

export type ArtistCard = {
  id: string;
  slug: string;
  displayName: string;
  artworkRef?: string | null;
  artworkWidth?: number;
};
export type TrackCard = {
  id: string;
  slug: string;
  title: string;
  artworkRef?: string | null;
  artworkWidth?: number;
};
export type ReleaseCard = TrackCard & {
  familyId: string;
  kind: "ALBUM" | "EP" | "SINGLE";
  edition: "STANDARD" | "DELUXE" | "REISSUE" | "OTHER";
  releaseDate: string | null;
};
export type OffsetPage<T> = { items: T[]; nextOffset: number | null };
type PlatformLink = { platform: string; url: string };
export type PublicArtist = ArtistCard & {
  biography: string | null;
  artworkRef: string | null;
  artworkBannerRef?: string | null;
  artworkBannerWidth?: number;
  profiles: PlatformLink[];
};
export type PublicTrack = TrackCard & {
  artists: ArtistCard[];
  platformLinks: PlatformLink[];
  artworkRef: string | null;
  releaseDate: string | null;
};
export type PublicRelease = ReleaseCard & {
  artists: ArtistCard[];
  tracks: { discNumber: number; trackNumber: number; track: TrackCard }[];
  artworkRef: string | null;
  platformLinks: PlatformLink[];
};
export type PublicFamily = TrackCard & { releases: OffsetPage<ReleaseCard> };
export type PublicSearch = {
  artists: OffsetPage<ArtistCard>;
  tracks: OffsetPage<TrackCard>;
  releases: OffsetPage<ReleaseCard>;
};

export type ExactStreams = {
  spotify: string | null;
  soundcloud: string | null;
  combined: string | null;
};
export type EditionStatus = "finalized" | "corrected";
type EditionIdentity = {
  date: string;
  editionId: string;
  methodologyVersion: number;
  revision: number;
  correctionReason: string | null;
};
type ChartStats = {
  previousRank: number | null;
  previousRankDate: string | null;
  peakRank: number | null;
  rankChange: number | null;
  daysOnChart: number | null;
  daysAtNumberOne: number | null;
  debut: boolean;
  reentry: boolean;
  sevenDayStreams: string | null;
  streams: ExactStreams;
  lifetime: ExactStreams;
  gained: ExactStreams;
};
export type ChartSubject = TrackCard & {
  type: "track" | "release-family";
  artists: (ArtistCard & { role: string })[];
  release: { id: string; slug: string } | null;
};
export type ChartRow = ChartStats & { rank: number; subject: ChartSubject };
type Coverage = { expected: number | null; verified: number | null };

export type PublicEdition = EditionIdentity & {
  chart: ChartKey;
  status: EditionStatus;
  publishedAt: string;
  previousDate: string | null;
  nextDate: string | null;
  coverage: { recordings: Coverage; tracks: Coverage; releases: Coverage };
  items: ChartRow[];
  nextAfterRank: number | null;
};
export type PublicArchive = {
  chart: ChartKey;
  items: (EditionIdentity & { status: EditionStatus })[];
  nextBefore: string | null;
};
type HistoryPage<T> = {
  subjectId: string;
  chart: ChartKey;
  items: T[];
  nextBefore: string | null;
};
type HistoryEdition = EditionIdentity & { editionStatus: EditionStatus };
export type PublicStreamHistory = HistoryPage<
  HistoryEdition & {
    status: "verified" | "baseline" | "unavailable";
    streams: ExactStreams;
    lifetime: ExactStreams;
  }
>;
export type PublicRankHistory = HistoryPage<
  HistoryEdition & ChartStats & { rank: number }
>;
export type PublicSubjectHistory = {
  streams: PublicStreamHistory;
  ranks: PublicRankHistory;
};

export type ArtistAppearances = {
  artistId: string;
  chart: ChartKey;
  items: {
    editionId: string;
    date: string;
    status: EditionStatus;
    entries: {
      rank: number;
      subject: Omit<ChartSubject, "artists" | "release"> & {
        release?: ChartSubject["release"];
      };
    }[];
  }[];
  nextBefore: string | null;
};

export function isChartKey(value: string): value is ChartKey {
  return Object.hasOwn(CHARTS, value);
}

export function isFixturePreview() {
  return (
    (process.env.APP_ENV === "local" || process.env.APP_ENV === "test") &&
    process.env.ENDERCHARTS_FIXTURES === "1"
  );
}

function internalOrigin() {
  const local =
    process.env.APP_ENV === "local" ||
    process.env.APP_ENV === "test" ||
    (process.env.APP_ENV === undefined &&
      process.env.NODE_ENV === "development");
  const configured =
    process.env.API_INTERNAL_ORIGIN ?? (local ? "http://127.0.0.1:3001" : "");
  try {
    const url = new URL(configured);
    return url.origin === configured &&
      ["http:", "https:"].includes(url.protocol)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

type Representation = { etag: string; payload: unknown };
const representations = new Map<string, Representation>();
const representationLimit = 64;

// Every use revalidates with the origin. A failed request cannot serve an older edition.
const readPublic = cache(
  async (url: string): Promise<PublicResult<unknown>> => {
    const previous = representations.get(url);
    try {
      const response = await fetch(url, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        headers: previous ? { "If-None-Match": previous.etag } : {},
      });
      if (response.status === 304 && previous)
        return { status: "ok", data: previous.payload };
      if (response.status === 404 || response.status === 400) {
        representations.delete(url);
        return { status: response.status === 404 ? "missing" : "invalid" };
      }
      if (!response.ok) return { status: "unavailable" };
      const payload: unknown = await response.json();
      const etag = response.headers.get("etag");
      representations.delete(url);
      if (etag) {
        representations.set(url, { etag, payload });
        if (representations.size > representationLimit) {
          const oldest = representations.keys().next().value;
          if (oldest !== undefined) representations.delete(oldest);
        }
      }
      return { status: "ok", data: payload };
    } catch {
      return { status: "unavailable" };
    }
  },
);

export function getPublic<T>(
  resource: string,
  query?: Record<string, string | number | null | undefined>,
): Promise<PublicResult<T>> {
  if (
    !/^\/(?:charts|tracks|artists|releases|release-families|search)(?:\/[a-z\d-]+){0,3}$/i.test(
      resource,
    )
  )
    return Promise.resolve({ status: "invalid" });
  const origin = internalOrigin();
  if (!origin) return Promise.resolve({ status: "unavailable" });
  const url = new URL("/api/v1" + resource, origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value != null) url.searchParams.set(key, String(value));
  }
  url.searchParams.sort();
  return readPublic(url.href) as Promise<PublicResult<T>>;
}

export function getEdition(
  chart: ChartKey,
  {
    date,
    afterRank,
    limit,
  }: { date?: string | null; afterRank?: number; limit?: number } = {},
) {
  return getPublic<PublicEdition>(`/charts/${chart}/${date || "latest"}`, {
    afterRank,
    limit,
  });
}

export function getArchive(
  chart: ChartKey,
  { before, limit }: { before?: string | null; limit?: number } = {},
) {
  return getPublic<PublicArchive>(`/charts/${chart}/archive`, {
    before,
    limit,
  });
}
