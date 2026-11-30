import type { Prisma } from "@endercharts/database";
import { artistCard, releaseCard, trackCard } from "./admin/catalog-queries.js";

const visible = {
  get publishedAt() {
    return { lte: new Date() };
  },
  archivedAt: null,
} as const;

export const artworkCover = {
  where: { status: "active", slot: "cover" },
  select: { id: true, width: true },
  take: 1,
} as const;

export const artistArtwork = {
  ...artistCard,
  artworkAssets: {
    where: { status: "active" },
    select: { id: true, slot: true, width: true },
    take: 2,
  },
} as const;

export const releaseArtwork = {
  ...releaseCard,
  artworkAssets: artworkCover,
  family: { select: { artworkAssets: artworkCover } },
} as const;

export function trackArtwork(
  today = new Date(new Date().toISOString().slice(0, 10)),
) {
  return {
    ...trackCard,
    artworkAssets: artworkCover,
    releaseAttributions: {
      where: {
        effectiveFrom: { lte: today },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: today } }],
        family: visible,
      },
      take: 1,
      orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
      select: {
        family: {
          select: {
            artworkAssets: artworkCover,
            releases: {
              where: visible,
              orderBy: [
                { edition: "asc" },
                { releaseDate: "asc" },
                { id: "asc" },
              ],
              take: 1,
              select: { artworkAssets: artworkCover },
            },
          },
        },
      },
    },
  } satisfies Prisma.TrackSelect;
}

type Visual = { id: string; width: number };
type Cover = { artworkAssets: Visual[] };

function artwork(visual?: Visual) {
  return visual ? { artworkRef: visual.id, artworkWidth: visual.width } : {};
}

export function withArtistArtwork<
  T extends {
    artworkAssets: (Visual & { slot: string })[];
    artworkRef?: string | null;
  },
>({ artworkAssets, ...artist }: T) {
  const photo = artworkAssets.find(({ slot }) => slot === "photo");
  const banner = artworkAssets.find(({ slot }) => slot === "banner");
  return {
    ...artist,
    ...artwork(photo),
    ...(banner
      ? { artworkBannerRef: banner.id, artworkBannerWidth: banner.width }
      : {}),
  };
}

export function withReleaseArtwork<T extends Cover & { family: Cover }>({
  artworkAssets,
  family,
  ...release
}: T) {
  const cover = artworkAssets[0] ?? family.artworkAssets[0];
  return { ...release, ...artwork(cover) };
}

export function withFamilyArtwork<T extends Cover>({
  artworkAssets,
  ...family
}: T) {
  const cover = artworkAssets[0];
  return { ...family, ...artwork(cover) };
}

export function withTrackArtwork<
  T extends Cover & {
    releaseAttributions: { family: Cover & { releases: Cover[] } }[];
    artworkRef?: string | null;
  },
>({ artworkAssets, releaseAttributions, ...track }: T) {
  const family = releaseAttributions[0]?.family;
  const cover =
    artworkAssets[0] ??
    family?.artworkAssets[0] ??
    family?.releases[0]?.artworkAssets[0];
  return { ...track, ...artwork(cover) };
}
