import { decodeProviderJson, object } from "./api-transport.js";
import { parseLegacyArtistToolsRecording } from "./artist-tools-legacy.js";
import {
  parseArtistEnrollmentUrl,
  releaseDate,
  type ArtistEnrollmentTarget,
  type CatalogueProvider,
  type DiscoveredRecording,
  type DiscoveredRelease,
} from "./catalogue.js";

import {
  normalizeProviderCount,
  type CollectionRequest,
  type FixtureReading,
} from "./index.js";

export const fixtureArtistUrls = {
  spotify: "https://open.spotify.com/artist/EnderPhase71Fixture000",
  soundcloud: "https://soundcloud.com/endercharts-fixture-nova",
} as const;

export const fixtureNewReleaseDate = "2026-11-30";

const fixtures = Object.values(fixtureArtistUrls).map(parseArtistEnrollmentUrl);
const displayName = "Nova Static";
const titles = [
  "Cloudline",
  "Glass Weather",
  "Signal Burn",
  "Phosphor Floor",
  "Copper Sky",
  "After the Relay",
  "Late Echo",
] as const;

export function isFixtureArtistEnrollment(
  target: ArtistEnrollmentTarget,
): boolean {
  return fixtures.some(
    (item) =>
      item.platform === target.platform &&
      item.externalId === target.externalId &&
      item.canonicalUrl === target.canonicalUrl,
  );
}

export function createFixtureCatalogueProvider({
  newReleaseDate = fixtureNewReleaseDate,
}: { newReleaseDate?: string } = {}): CatalogueProvider {
  if (!releaseDate(newReleaseDate))
    throw new TypeError("Invalid fixture release date");
  return {
    async discover({ artist, at, signal }) {
      signal.throwIfAborted();
      if (!isFixtureArtistEnrollment(artist))
        throw new TypeError("Unknown fictional artist profile");
      const date = at.toISOString().slice(0, 10);
      const seed = artist.platform === "SPOTIFY" ? 71001 : 71101;
      const source = artist.platform === "SPOTIFY" ? "sp" : "sc";
      const artworkUrl = (
        kind: "artist" | "track" | "release",
        id: string,
        slot: "photo" | "banner" | "cover",
      ) =>
        `https://media.endercharts.invalid/phase71/${artist.platform.toLowerCase()}/${kind}/${id}-${slot}.webp`;
      const tracks: DiscoveredRecording[] = titles
        .slice(0, date >= newReleaseDate ? titles.length : 5)
        .map((title, index) => ({
          externalId: "phase7-normal-" + (seed + index),
          title,
          isrc: "QZECY26" + String(index + 1).padStart(5, "0"),
          artwork: {
            cover: artworkUrl(
              "track",
              "phase7-normal-" + (seed + index),
              "cover",
            ),
          },
        }));
      const releases: DiscoveredRelease[] = [
        {
          externalId: "phase71-" + source + "-glass-weather",
          title: "Glass Weather",
          kind: "ALBUM",
          releaseDate: "2025-12-01",
          tracks: tracks.slice(0, 2),
        },
        {
          externalId: "phase71-" + source + "-signal-burn",
          title: "Signal Burn",
          kind: "EP",
          releaseDate: "2025-12-08",
          tracks: tracks.slice(2, 4),
        },
        {
          externalId: "phase71-" + source + "-copper-sky",
          title: "Copper Sky",
          kind: "SINGLE",
          releaseDate: "2025-12-15",
          tracks: tracks.slice(4, 5),
        },
      ];
      if (date >= newReleaseDate)
        releases.push({
          externalId: "phase71-" + source + "-after-the-relay",
          title: "After the Relay",
          kind: "ALBUM",
          releaseDate: newReleaseDate,
          tracks: tracks.slice(5),
        });
      return {
        displayName,
        artwork: {
          photo: artworkUrl("artist", artist.externalId, "photo"),
          banner: artworkUrl("artist", artist.externalId, "banner"),
        },
        releases: releases.map((release) => ({
          ...release,
          artwork: {
            cover: artworkUrl("release", release.externalId, "cover"),
          },
        })),
        tracks,
      };
    },
  };
}

export function phase71FixtureReading(
  request: CollectionRequest,
  seed: number,
  elapsed: number,
): FixtureReading {
  const effectiveAt = request.windowOpensAt;
  const count =
    100n +
    BigInt(seed % 100) * 11n +
    BigInt(elapsed) * (request.platform === "SPOTIFY" ? 2n : 1n);
  if (request.platform === "SOUNDCLOUD") {
    const payload = object(
      decodeProviderJson(
        '{"playback_count":' + count.toString() + "}",
        new Set(["playback_count"]),
      ),
    );
    return {
      status: "success",
      count: normalizeProviderCount(payload.playback_count),
      effectiveAt,
    };
  }

  // Give the local fixture a Spotify-shaped identity for the legacy parser.
  const externalId = "EnderPhase71Track" + seed;
  const bootstrap = JSON.stringify({
    result: {
      data: {
        spotifyId: externalId,
        entityType: "track",
        snapshots: [
          {
            observedAt: effectiveAt.toISOString(),
            streams: { total: count.toString() },
          },
        ],
      },
    },
  });
  return parseLegacyArtistToolsRecording(
    '<script id="entity-page-bootstrap" type="application/json">' +
      bootstrap +
      "</script>",
    {
      externalId,
      windowOpensAt: effectiveAt,
      windowClosesAt: request.windowClosesAt,
    },
  );
}
