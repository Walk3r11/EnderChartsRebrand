import type { DatabaseClient } from "@endercharts/database";
import { z } from "zod";

import { found, id, page, pageQuery } from "../context.js";
import { publicTrackLink } from "./catalog-metadata.js";

export const artistCard = { id: true, slug: true, displayName: true } as const;
export const trackCard = { id: true, slug: true, title: true } as const;
export const familyCard = trackCard;
export const releaseCard = {
  id: true,
  slug: true,
  title: true,
  familyId: true,
  kind: true,
  edition: true,
  releaseDate: true,
} as const;

const state = { publishedAt: true, archivedAt: true } as const;
const trackFields = {
  ...trackCard,
  ...state,
  isrc: true,
  releaseDate: true,
  explicit: true,
  artworkRef: true,
} as const;
const artistFields = {
  ...artistCard,
  ...state,
  biography: true,
  artworkRef: true,
} as const;
const releaseFields = {
  ...releaseCard,
  ...state,
  spotifyUrl: true,
  soundcloudUrl: true,
  artworkRef: true,
} as const;

const artistCredits = {
  orderBy: { position: "asc" },
  take: 32,
  select: { artist: { select: artistCard } },
} as const;

export function releaseView<T extends { releaseDate: Date | null }>(value: T) {
  return {
    ...value,
    releaseDate: value.releaseDate?.toISOString().slice(0, 10) ?? null,
  };
}

const searchText = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^%_\\]+$/u);
export const catalogSearch = pageQuery.extend({
  q: searchText.optional(),
  sort: z.enum(["name", "name-desc", "recent"]).optional(),
});
export const creditSearch = catalogSearch.extend({ artistId: id.optional() });
type Search = z.output<typeof creditSearch>;

function order<Column extends "displayName" | "title">(
  column: Column,
  sort: Search["sort"],
) {
  const alphabetical = {
    [column]: sort === "name-desc" ? "desc" : "asc",
  } as Record<Column, "asc" | "desc">;
  return [
    sort === "recent" ? { createdAt: "desc" as const } : alphabetical,
    { id: "asc" as const },
  ];
}

function window(query: Search) {
  const { offset = 0, limit = 20 } = query;
  return { skip: offset, take: limit + 1 };
}

function toPage<T>(rows: T[], query: Search) {
  return page(rows, query.limit ?? 20, query.offset ?? 0);
}

function searchFilter(q: string | undefined) {
  return q ? { contains: q, mode: "insensitive" as const } : undefined;
}

export async function listArtists(db: DatabaseClient, query: Search) {
  const q = searchFilter(query.q);
  return toPage(
    await db.artist.findMany({
      ...(q ? { where: { OR: [{ displayName: q }, { slug: q }] } } : {}),
      orderBy: order("displayName", query.sort),
      ...window(query),
      select: artistFields,
    }),
    query,
  );
}

export async function listTracks(
  db: DatabaseClient,
  { artistId, ...query }: Search,
) {
  const q = searchFilter(query.q);
  const rows = await db.track.findMany({
    where: {
      ...(q ? { OR: [{ title: q }, { slug: q }, { isrc: q }] } : {}),
      ...(artistId ? { artistCredits: { some: { artistId } } } : {}),
    },
    orderBy: order("title", query.sort),
    ...window(query),
    select: {
      ...trackFields,
      artistCredits,
      recordingAssignments: {
        where: {
          isPrimary: true,
          effectiveFrom: { lte: new Date() },
          OR: [
            { effectiveUntil: null },
            { effectiveUntil: { gt: new Date() } },
          ],
          recording: { archivedAt: null },
        },
        take: 2,
        select: { platform: true },
      },
    },
  });
  return toPage(
    rows.map(({ artistCredits: credits, recordingAssignments, ...track }) => ({
      ...releaseView(track),
      artists: credits.map(({ artist }) => artist),
      trackingPlatforms: recordingAssignments.map(({ platform }) => platform),
    })),
    query,
  );
}

export async function listReleases(
  db: DatabaseClient,
  { artistId, ...query }: Search,
) {
  const q = searchFilter(query.q);
  const rows = await db.release.findMany({
    where: {
      ...(q ? { OR: [{ title: q }, { slug: q }] } : {}),
      ...(artistId ? { artistCredits: { some: { artistId } } } : {}),
    },
    orderBy: order("title", query.sort),
    ...window(query),
    select: { ...releaseFields, artistCredits },
  });
  return toPage(
    rows.map(({ artistCredits: credits, ...release }) => ({
      ...releaseView(release),
      artists: credits.map(({ artist }) => artist),
    })),
    query,
  );
}

export async function listFamilies(db: DatabaseClient, query: Search) {
  const q = searchFilter(query.q);
  return toPage(
    await db.releaseFamily.findMany({
      ...(q ? { where: { OR: [{ title: q }, { slug: q }] } } : {}),
      orderBy: order("title", query.sort),
      ...window(query),
      select: { ...familyCard, ...state },
    }),
    query,
  );
}

export async function artistDetail(db: DatabaseClient, key: string) {
  const { socialProfiles, trackCredits, releaseCredits, ...artist } = found(
    await db.artist.findUnique({
      where: { id: key },
      select: {
        ...artistFields,
        socialProfiles: {
          orderBy: { platform: "asc" },
          take: 16,
          select: { platform: true, handle: true, url: true },
        },
        trackCredits: {
          orderBy: { trackId: "asc" },
          take: 50,
          select: { track: { select: trackCard } },
        },
        releaseCredits: {
          orderBy: { releaseId: "asc" },
          take: 50,
          select: { release: { select: releaseCard } },
        },
      },
    }),
  );
  return {
    ...artist,
    profiles: socialProfiles,
    tracks: trackCredits.map(({ track }) => track),
    releases: releaseCredits.map(({ release }) => releaseView(release)),
  };
}

function day(value: Date) {
  return value.toISOString().slice(0, 10);
}

function effectiveRange(item: {
  effectiveFrom: Date;
  effectiveUntil: Date | null;
}) {
  return {
    effectiveFrom: day(item.effectiveFrom),
    effectiveUntil: item.effectiveUntil ? day(item.effectiveUntil) : null,
  };
}

export async function trackDetail(db: DatabaseClient, key: string) {
  const {
    artistCredits: credits,
    releaseListings,
    recordingAssignments,
    releaseAttributions,
    ...track
  } = found(
    await db.track.findUnique({
      where: { id: key },
      select: {
        ...trackFields,
        artistCredits,
        releaseListings: {
          orderBy: { releaseId: "asc" },
          take: 50,
          select: { release: { select: releaseCard } },
        },
        recordingAssignments: {
          orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
          take: 100,
          select: {
            id: true,
            recordingId: true,
            platform: true,
            effectiveFrom: true,
            effectiveUntil: true,
            isPrimary: true,
            recording: { select: { externalId: true, url: true } },
          },
        },
        releaseAttributions: {
          orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
          take: 100,
          select: {
            id: true,
            familyId: true,
            family: { select: { title: true } },
            effectiveFrom: true,
            effectiveUntil: true,
          },
        },
      },
    }),
  );
  return {
    ...releaseView(track),
    artists: credits.map(({ artist }) => artist),
    releases: releaseListings.map(({ release }) => releaseView(release)),
    recordings: recordingAssignments.map((item) => ({
      id: item.id,
      recordingId: item.recordingId,
      platform: item.platform,
      externalId: item.recording.externalId,
      url: publicTrackLink(item.platform, item.recording.url),
      isPrimary: item.isPrimary,
      ...effectiveRange(item),
    })),
    attributions: releaseAttributions.map((item) => ({
      id: item.id,
      familyId: item.familyId,
      familyTitle: item.family.title,
      ...effectiveRange(item),
    })),
  };
}

export async function releaseDetail(db: DatabaseClient, key: string) {
  const {
    artistCredits: credits,
    trackListing,
    ...release
  } = found(
    await db.release.findUnique({
      where: { id: key },
      select: {
        ...releaseFields,
        artistCredits,
        trackListing: {
          orderBy: [{ discNumber: "asc" }, { trackNumber: "asc" }],
          take: 100,
          select: {
            trackId: true,
            discNumber: true,
            trackNumber: true,
            track: { select: trackCard },
          },
        },
      },
    }),
  );
  return {
    ...releaseView(release),
    artists: credits.map(({ artist }) => artist),
    tracks: trackListing.map(({ discNumber, trackNumber, ...item }) => ({
      ...item,
      disc: discNumber,
      position: trackNumber,
    })),
  };
}

export async function familyDetail(db: DatabaseClient, key: string) {
  const { releases, ...family } = found(
    await db.releaseFamily.findUnique({
      where: { id: key },
      select: {
        ...familyCard,
        ...state,
        releases: {
          orderBy: [{ releaseDate: "desc" }, { id: "asc" }],
          take: 50,
          select: releaseCard,
        },
      },
    }),
  );
  return { ...family, releases: releases.map(releaseView) };
}
