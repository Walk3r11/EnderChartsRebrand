import {
  getJson,
  object,
  ProviderReadError,
  readCataloguePages,
  requiredText,
  type AuthorizedProviderTransport,
} from "./api-transport.js";
import {
  normalizedIsrc,
  parseArtistEnrollmentUrl,
  publicArtworkReference,
  releaseDate,
  type CatalogueProvider,
  type DiscoveredRecording,
  type DiscoveredRelease,
} from "./catalogue.js";
import type { StreamingProvider } from "./index.js";

const spotifyApi = "https://api.spotify.com";
const pageFields = {
  rows: "items",
  next: "next",
  cursorParams: new Set(["offset"]),
} as const;

function id(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9]{22}$/.test(value))
    throw new ProviderReadError({ status: "invalid_response" });
  return value;
}

function spotifyImage(images: unknown): string | undefined {
  if (!Array.isArray(images)) return;
  for (const image of images.slice(0, 10)) {
    if (!image || typeof image !== "object" || !("url" in image)) continue;
    const candidate = publicArtworkReference(image.url, "https://i.scdn.co");
    if (candidate) return candidate;
  }
}

export function createSpotifyCatalogueProvider({
  transport,
  market,
  classifySingleGroup,
  allowArtworkReferenceDiscovery = false,
}: {
  transport: AuthorizedProviderTransport;
  market: string;
  allowArtworkReferenceDiscovery?: boolean;
  // The Web API places singles and EPs in one release group. Only a
  // confirmed release classification may promote an entry to an EP.
  classifySingleGroup?: (release: {
    externalId: string;
    title: string;
  }) => "EP" | "SINGLE";
}): CatalogueProvider {
  if (!/^[A-Z]{2}$/.test(market))
    throw new TypeError("Spotify market must be a country code");
  return {
    async discover({ artist, signal }) {
      const canonical = parseArtistEnrollmentUrl(artist.canonicalUrl);
      if (
        artist.platform !== "SPOTIFY" ||
        canonical.platform !== artist.platform ||
        canonical.externalId !== artist.externalId
      )
        throw new TypeError("Expected a Spotify artist profile");
      const discoverySignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(60_000),
      ]);
      const artistId = id(artist.externalId);
      const get = async (path: string) =>
        object(
          await getJson(transport, new URL(path, spotifyApi), discoverySignal),
        );
      const profile = await get("/v1/artists/" + artistId);
      if (profile.id !== artistId)
        throw new ProviderReadError({ status: "invalid_response" });

      const list = new URL("/v1/artists/" + artistId + "/albums", spotifyApi);
      list.search = new URLSearchParams({
        include_groups: "album,single",
        market,
        limit: "10",
      }).toString();
      const albums = await readCataloguePages(
        transport,
        list,
        discoverySignal,
        pageFields,
      );
      const tracks = new Map<string, DiscoveredRecording>();
      const releases = new Map<string, DiscoveredRelease>();

      for (const album of albums) {
        const externalId = id(album.id);
        if (releases.has(externalId)) continue;
        if (album.album_type !== "album" && album.album_type !== "single")
          throw new ProviderReadError({ status: "invalid_response" });
        const trackPage = new URL(
          "/v1/albums/" + externalId + "/tracks",
          spotifyApi,
        );
        trackPage.search = new URLSearchParams({
          market,
          limit: "50",
        }).toString();
        const listings = await readCataloguePages(
          transport,
          trackPage,
          discoverySignal,
          pageFields,
        );
        const allowDuplicateListing = new Set<string>();
        const releaseTracks: DiscoveredRecording[] = [];

        for (const row of listings) {
          const trackId = id(row.id);
          if (allowDuplicateListing.has(trackId)) continue;
          allowDuplicateListing.add(trackId);
          let track = tracks.get(trackId);
          if (!track) {
            const hydrated = await get(
              "/v1/tracks/" + trackId + "?market=" + market,
            );
            if (hydrated.id !== trackId)
              throw new ProviderReadError({ status: "invalid_response" });
            track = {
              externalId: trackId,
              title: requiredText(hydrated.name),
              isrc:
                hydrated.external_ids == null
                  ? null
                  : normalizedIsrc(object(hydrated.external_ids).isrc),
            };
            tracks.set(trackId, track);
          }
          releaseTracks.push(track);
        }
        const title = requiredText(album.name);
        const cover = allowArtworkReferenceDiscovery
          ? spotifyImage(album.images)
          : undefined;
        releases.set(externalId, {
          externalId,
          title,
          kind:
            album.album_type === "album"
              ? "ALBUM"
              : (classifySingleGroup?.({ externalId, title }) ?? "SINGLE"),
          releaseDate:
            album.release_date_precision === "day"
              ? releaseDate(album.release_date)
              : null,
          tracks: releaseTracks,
          ...(cover && { artwork: { cover } }),
        });
      }
      const photo = allowArtworkReferenceDiscovery
        ? spotifyImage(profile.images)
        : undefined;
      return {
        displayName: requiredText(profile.name),
        ...(photo && { artwork: { photo } }),
        releases: [...releases.values()],
        tracks: [...tracks.values()],
      };
    },
  };
}

export function createSpotifyStreamingProvider(): StreamingProvider {
  return {
    key: "spotify",
    async collect(request) {
      if (request.platform !== "SPOTIFY") return { status: "invalid_response" };
      // The documented Spotify Web API has no cumulative track counter.
      return { status: "unavailable_count" };
    },
  };
}
