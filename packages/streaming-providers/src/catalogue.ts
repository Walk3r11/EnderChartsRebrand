import type { RecordingPlatform } from "./index.js";

export type ArtistEnrollmentTarget = {
  platform: RecordingPlatform;
  externalId: string;
  canonicalUrl: string;
};

export type DiscoveredArtwork<Slot extends "photo" | "banner" | "cover"> =
  Readonly<Partial<Record<Slot, string>>>;

export type DiscoveredRecording = {
  externalId: string;
  title: string;
  isrc: string | null;
  artwork?: DiscoveredArtwork<"cover">;
};

export type DiscoveredRelease = {
  externalId: string;
  title: string;
  kind: "ALBUM" | "EP" | "SINGLE";
  releaseDate: string | null;
  artwork?: DiscoveredArtwork<"cover">;
  tracks: DiscoveredRecording[];
};

export type DiscoveredArtistCatalogue = {
  displayName: string;
  artwork?: DiscoveredArtwork<"photo" | "banner">;
  releases: DiscoveredRelease[];
  tracks: DiscoveredRecording[];
};

export interface CatalogueProvider {
  discover(input: {
    artist: ArtistEnrollmentTarget;
    at: Date;
    signal: AbortSignal;
  }): Promise<DiscoveredArtistCatalogue>;
}

const spotifyOrigin = "https://open.spotify.com";
const soundCloudOrigin = "https://soundcloud.com";
const reservedSoundCloudPaths = new Set([
  "charts",
  "discover",
  "feed",
  "home",
  "login",
  "popular",
  "search",
  "sets",
  "signup",
  "stations",
  "stream",
  "tags",
  "terms-of-use",
  "tracks",
  "upload",
  "you",
]);

export function parseArtistEnrollmentUrl(
  input: string,
): ArtistEnrollmentTarget {
  if (input.length > 2048) throw new TypeError("Artist URL is too long");
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new TypeError("Use a valid Spotify artist or SoundCloud profile URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    throw new TypeError(
      "Artist URLs must use HTTPS without credentials or a custom port",
    );

  if (url.origin === spotifyOrigin) {
    const externalId =
      /^\/(?:intl-[a-z]{2}\/)?artist\/([A-Za-z0-9]{22})\/?$/.exec(
        url.pathname,
      )?.[1];
    if (externalId)
      return {
        platform: "SPOTIFY",
        externalId,
        canonicalUrl: spotifyOrigin + "/artist/" + externalId,
      };
  } else if (
    url.origin === soundCloudOrigin ||
    url.origin === "https://www.soundcloud.com"
  ) {
    const externalId = /^\/([a-z0-9][a-z0-9_-]{1,79})\/?$/i
      .exec(url.pathname)?.[1]
      ?.toLowerCase();
    if (externalId && !reservedSoundCloudPaths.has(externalId))
      return {
        platform: "SOUNDCLOUD",
        externalId,
        canonicalUrl: soundCloudOrigin + "/" + externalId,
      };
  }
  throw new TypeError("Use a direct Spotify artist or SoundCloud profile URL");
}

export function normalizedIsrc(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const compact = input.trim().toUpperCase().replaceAll("-", "");
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(compact) ? compact : null;
}

export function releaseDate(input: unknown): string | null {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input))
    return null;
  const date = new Date(input + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) &&
    date.toISOString().slice(0, 10) === input
    ? input
    : null;
}

/** Accept only HTTPS references to documented public image hosts. No transport is used. */
export function publicArtworkReference(
  value: unknown,
  origin: string,
): string | undefined {
  if (typeof value !== "string" || value.length > 1024) return;
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      url.origin === origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname !== "/"
    )
      return url.href;
  } catch {
    return;
  }
}
