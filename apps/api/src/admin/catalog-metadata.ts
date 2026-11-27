import { ConflictException, ForbiddenException } from "@nestjs/common";
import { z } from "zod";

import { type ApiTransaction, date } from "../context.js";

const publicLink = z.url().max(350);
export const artworkRef = z.literal("fictional-placeholder").nullable();
export const artistProfiles = z
  .array(
    z.strictObject({
      platform: z.enum(["spotify", "soundcloud", "x", "tiktok"]),
      url: publicLink,
    }),
  )
  .max(4)
  .refine(
    (profiles) =>
      new Set(profiles.map(({ platform }) => platform)).size ===
      profiles.length,
  );

export const trackMetadata = {
  releaseDate: date.nullable().optional(),
  explicit: z.boolean().nullable().optional(),
  artworkRef: artworkRef.optional(),
};

export const releaseMetadata = {
  spotifyUrl: publicLink.nullable().optional(),
  soundcloudUrl: publicLink.nullable().optional(),
  artworkRef: artworkRef.optional(),
};

type Platform = z.output<typeof artistProfiles>[number]["platform"];
const publicHosts: Record<Platform, ReadonlySet<string>> = {
  spotify: new Set(["open.spotify.com"]),
  soundcloud: new Set(["soundcloud.com", "www.soundcloud.com"]),
  x: new Set(["x.com", "www.x.com", "twitter.com", "www.twitter.com"]),
  tiktok: new Set(["tiktok.com", "www.tiktok.com"]),
};

function cleanPublicUrl(platform: Platform, value: string): URL {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !publicHosts[platform].has(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new ForbiddenException("Unsupported public platform link");
  }
  url.search = "";
  url.hash = "";
  return url;
}

const artistsPaths: Record<Platform, RegExp> = {
  spotify: /^\/artist\/([A-Za-z0-9]{1,60})\/?$/,
  soundcloud: /^\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/?$/,
  x: /^\/([A-Za-z0-9_]{1,15})\/?$/,
  tiktok: /^\/@([A-Za-z0-9_.]{1,24})\/?$/,
};

export function normalizeProfiles(profiles: z.output<typeof artistProfiles>) {
  return profiles.map(({ platform, url: value }) => {
    const url = cleanPublicUrl(platform, value);
    const handle = artistsPaths[platform].exec(url.pathname)?.[1];
    if (!handle)
      throw new ForbiddenException("Use a public artist profile URL");
    if (platform === "x") url.hostname = "x.com";
    return {
      platform,
      handle: platform === "spotify" ? handle : handle.toLowerCase(),
      url: url.href,
    };
  });
}

function normalizeReleaseLink(
  platform: "spotify" | "soundcloud",
  value: string | null | undefined,
  path: RegExp,
) {
  if (value == null) return value;
  const url = cleanPublicUrl(platform, value);
  if (!path.test(url.pathname))
    throw new ForbiddenException("Use a public album, EP or single URL");
  return url.href;
}

export function normalizeReleaseLinks(
  spotifyUrl: string | null | undefined,
  soundcloudUrl: string | null | undefined,
) {
  const spotify = normalizeReleaseLink(
    "spotify",
    spotifyUrl,
    /^\/album\/[A-Za-z0-9]{1,60}\/?$/,
  );
  const soundcloud = normalizeReleaseLink(
    "soundcloud",
    soundcloudUrl,
    /^\/[A-Za-z0-9_.-]+\/sets\/[A-Za-z0-9_.-]+\/?$/,
  );
  return {
    ...(spotify === undefined ? {} : { spotifyUrl: spotify }),
    ...(soundcloud === undefined ? {} : { soundcloudUrl: soundcloud }),
  };
}

export function publicTrackLink(
  platform: string,
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  try {
    if (platform === "SPOTIFY") {
      const url = cleanPublicUrl("spotify", raw);
      return /^\/track\/[A-Za-z0-9]{1,60}\/?$/.test(url.pathname)
        ? url.href
        : null;
    }
    if (platform === "SOUNDCLOUD") {
      const url = cleanPublicUrl("soundcloud", raw);
      return /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname)
        ? url.href
        : null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function requireUniqueTrackIdentity(
  tx: ApiTransaction,
  {
    isrc,
    title,
    primaryArtist,
    confirmDistinct,
    trackId,
  }: {
    isrc: string | null | undefined;
    title: string;
    primaryArtist: string | undefined;
    confirmDistinct: boolean | undefined;
    trackId?: string;
  },
) {
  const existingTrack = trackId ? { id: { not: trackId } } : {};
  if (isrc) {
    const existing = await tx.track.findFirst({
      where: { ...existingTrack, isrc },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException(
        "Use the canonical track already registered for this ISRC",
      );
  }
  if (!confirmDistinct && primaryArtist) {
    const similar = await tx.track.findFirst({
      where: {
        ...existingTrack,
        title: { equals: title, mode: "insensitive" },
        artistCredits: { some: { artistId: primaryArtist, position: 1 } },
      },
      select: { id: true },
    });
    if (similar)
      throw new ConflictException(
        "Search the catalogue or confirm a distinct performance",
      );
  }
}

export async function requireUniqueArtistName(
  tx: ApiTransaction,
  displayName: string,
  confirmDistinctName?: boolean,
  artistId?: string,
) {
  if (confirmDistinctName) return;
  const existing = await tx.artist.findFirst({
    where: {
      displayName: { equals: displayName, mode: "insensitive" },
      ...(artistId ? { id: { not: artistId } } : {}),
    },
    select: { id: true },
  });
  if (existing)
    throw new ConflictException(
      "An artist already uses this name. Search or explicitly confirm a distinct artist.",
    );
}

export async function preserveReleaseAttributions(
  tx: ApiTransaction,
  familyId: string,
) {
  const [check] = await tx.$queryRaw<{ orphaned: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM release_track_attributions a
      WHERE a.family_id = ${familyId}::uuid
        AND NOT EXISTS (
          SELECT 1 FROM releases r
          JOIN release_tracks listing ON listing.release_id = r.id
          WHERE r.family_id = a.family_id AND listing.track_id = a.track_id
            AND r.kind IN ('album', 'ep') AND r.release_date <= a.effective_from
        )
    ) AS orphaned
  `;
  if (check?.orphaned)
    throw new ConflictException(
      "This change would remove a historical release attribution",
    );
}
