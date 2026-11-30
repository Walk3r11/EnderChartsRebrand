import { describe, expect, it, vi } from "vitest";
import {
  createFixtureCatalogueProvider,
  createSoundCloudCatalogueProvider,
  createSoundCloudStreamingProvider,
  createSpotifyCatalogueProvider,
  createSpotifyStreamingProvider,
  fixtureArtistUrls,
  isFixtureArtistEnrollment,
  parseArtistEnrollmentUrl,
  parseLegacyArtistToolsRecording,
  providerCapabilities,
  type AuthorizedProviderTransport,
  type CollectionRequest,
} from "../src/index.js";

const signal = new AbortController().signal;
const windowOpensAt = new Date("2026-11-29T00:00:00Z");
const windowClosesAt = new Date("2026-11-29T00:30:00Z");
const observedAt = new Date("2026-11-29T00:03:00Z");
const spotifyId = (digit: string) => digit.repeat(22);
const spotifyTrack = spotifyId("4");
const legacyReadingInput = {
  externalId: spotifyTrack,
  windowOpensAt,
  windowClosesAt,
};

function soundCloudReading(
  body: string | Response,
  effectiveAt: Date | null = observedAt,
) {
  return createSoundCloudStreamingProvider({
    now: () => observedAt,
    resolveEffectiveAt: () => effectiveAt,
    transport: async (url, options) => {
      expect(url.href).toBe(
        "https://api.soundcloud.com/tracks/soundcloud%3Atracks%3A101",
      );
      expect(options.redirect).toBe("manual");
      return typeof body === "string" ? new Response(body) : body;
    },
  }).collect({
    platform: "SOUNDCLOUD",
    externalId: "soundcloud:tracks:101",
    recordingId: "recording-a",
    chartDate: "2026-11-28",
    authorizationId: "grant-a",
    seriesKey: "soundcloud.playback_count.v1",
    windowOpensAt,
    windowClosesAt,
    deadlineAt: windowClosesAt,
    attempt: 1,
    signal,
  });
}

function artistToolsFixture(data: Record<string, unknown>) {
  return (
    '<!doctype html><script id="entity-page-bootstrap">' +
    JSON.stringify({ result: { data } }) +
    "</script>"
  );
}

describe("artist enrollment URL and documented adapters", () => {
  it("canonicalizes exact provider routes and rejects credentials, lookalikes and tracks", () => {
    const same = parseArtistEnrollmentUrl(
      fixtureArtistUrls.spotify + "?si=tracking#navigation",
    );
    expect(same.canonicalUrl).toBe(fixtureArtistUrls.spotify);
    expect(isFixtureArtistEnrollment(same)).toBe(true);
    expect(
      parseArtistEnrollmentUrl(
        "https://www.soundcloud.com/EnderCharts-Fixture-Nova/",
      ),
    ).toEqual({
      platform: "SOUNDCLOUD",
      externalId: "endercharts-fixture-nova",
      canonicalUrl: fixtureArtistUrls.soundcloud,
    });
    for (const url of [
      "https://soundcloud.com.evil.example/nova",
      "https://open.spotify.com@evil.example/artist/" + spotifyId("2"),
      "https://anonymous@open.spotify.com/artist/" + spotifyId("2"),
      "http://soundcloud.com/nova",
      "https://soundcloud.com:8321/nova",
      "https://soundcloud.com/nova/track",
      "https://soundcloud.com/discover",
      "https://open.spotify.com/track/" + spotifyId("2"),
      "https://open.spotify.com/artist/invalid",
    ])
      expect(() => parseArtistEnrollmentUrl(url)).toThrow(TypeError);
    expect(providerCapabilities.spotify.mode).toBe("disabled");
    expect(providerCapabilities.soundcloud.mode).toBe("disabled");
  });

  it("follows Spotify release and track cursors, hydrates each exact track once and recognizes authorized EP metadata", async () => {
    const artistId = spotifyId("1");
    const albumId = spotifyId("2");
    const epId = spotifyId("3");
    const calls: string[] = [];
    const transport: AuthorizedProviderTransport = async (url, options) => {
      expect(url.origin).toBe("https://api.spotify.com");
      expect(options.redirect).toBe("manual");
      calls.push(url.pathname);
      if (url.pathname === "/v1/artists/" + artistId)
        return Response.json({
          id: artistId,
          name: "Fictional performer",
          images: [
            { url: "blob:https://i.scdn.co/candidate" },
            { url: "https://i.scdn.co/image/artist-photo" },
          ],
        });
      if (url.pathname === "/v1/artists/" + artistId + "/albums") {
        if (!url.searchParams.has("offset"))
          return Response.json({
            items: [
              {
                id: albumId,
                album_type: "album",
                name: "Album",
                release_date: "2026-01-01",
                release_date_precision: "day",
                images: [{ url: "https://i.scdn.co/image/album-cover" }],
              },
            ],
            next: "?offset=1",
          });
        expect(url.searchParams.get("market")).toBe("US");
        return Response.json({
          items: [
            {
              id: epId,
              album_type: "single",
              name: "EP",
              images: [
                { url: "https://i.scdn.co/image/unapproved?token=secret" },
                { url: "https://i.scdn.co.example.test/image/wrong-host" },
              ],
            },
          ],
          next: null,
        });
      }
      if (url.pathname === "/v1/albums/" + albumId + "/tracks") {
        if (!url.searchParams.has("offset"))
          return Response.json({
            items: [{ id: spotifyTrack }],
            next: "?offset=1",
          });
        return Response.json({ items: [{ id: spotifyId("5") }], next: null });
      }
      if (url.pathname === "/v1/albums/" + epId + "/tracks")
        return Response.json({ items: [{ id: spotifyTrack }], next: null });
      if (url.pathname === "/v1/tracks/" + spotifyTrack)
        return Response.json({
          id: spotifyTrack,
          name: "Primary track",
          external_ids: { isrc: "QZ-ECY-26-00001" },
        });
      if (url.pathname === "/v1/tracks/" + spotifyId("5"))
        return Response.json({ id: spotifyId("5"), name: "Other track" });
      throw new Error("Unexpected fixture URL");
    };
    const catalogue = await createSpotifyCatalogueProvider({
      transport,
      market: "US",
      allowArtworkReferenceDiscovery: true,
      classifySingleGroup: ({ externalId }) =>
        externalId === epId ? "EP" : "SINGLE",
    }).discover({
      artist: parseArtistEnrollmentUrl(
        "https://open.spotify.com/artist/" + artistId,
      ),
      at: observedAt,
      signal,
    });
    expect(
      catalogue.releases.map((row) => [
        row.kind,
        row.tracks.length,
        row.releaseDate,
      ]),
    ).toEqual([
      ["ALBUM", 2, "2026-01-01"],
      ["EP", 1, null],
    ]);
    expect(catalogue.artwork).toEqual({
      photo: "https://i.scdn.co/image/artist-photo",
    });
    expect(catalogue.releases[0]?.artwork).toEqual({
      cover: "https://i.scdn.co/image/album-cover",
    });
    expect(catalogue.releases[1]?.artwork).toBeUndefined();
    expect(catalogue.tracks).toHaveLength(2);
    expect(catalogue.tracks[0]?.isrc).toBe("QZECY2600001");
    expect(
      calls.filter((path) => path === "/v1/tracks/" + spotifyTrack),
    ).toHaveLength(1);
    const result = await createSpotifyStreamingProvider().collect({
      platform: "SPOTIFY",
    } as CollectionRequest);
    expect(result).toEqual({ status: "unavailable_count" });
  });

  it("leaves artwork reference discovery disabled by default", async () => {
    const artistId = spotifyId("1");
    const transport: AuthorizedProviderTransport = async (url) =>
      url.pathname.endsWith("/albums")
        ? Response.json({ items: [], next: null })
        : Response.json({
            id: artistId,
            name: "Fiction",
            images: [{ url: "https://i.scdn.co/image/artist-photo" }],
          });
    const result = await createSpotifyCatalogueProvider({
      transport,
      market: "US",
    }).discover({
      artist: parseArtistEnrollmentUrl(
        "https://open.spotify.com/artist/" + artistId,
      ),
      at: observedAt,
      signal,
    });
    expect(result.artwork).toBeUndefined();
  });

  it("refuses off-host, cyclic and failed pages with no partial catalogue", async () => {
    const artistId = spotifyId("1");
    const target = parseArtistEnrollmentUrl(
      "https://open.spotify.com/artist/" + artistId,
    );
    const cyclic =
      "https://api.spotify.com/v1/artists/" +
      artistId +
      "/albums?include_groups=album%2Csingle&market=US&limit=10";
    for (const next of ["https://example.test/private", cyclic, "?offset=1"]) {
      const transport = vi.fn<AuthorizedProviderTransport>(async (url) => {
        expect(url.origin).toBe("https://api.spotify.com");
        if (!url.pathname.endsWith("/albums"))
          return Response.json({ id: artistId, name: "Fiction" });
        if (url.searchParams.has("offset"))
          return new Response(null, {
            status: 429,
            headers: { "retry-after": "30" },
          });
        return Response.json({ items: [], next });
      });
      await expect(
        createSpotifyCatalogueProvider({ transport, market: "US" }).discover({
          artist: target,
          at: observedAt,
          signal,
        }),
      ).rejects.toMatchObject({
        outcome:
          next === "?offset=1"
            ? { status: "rate_limited", retryAfterMs: 30_000 }
            : { status: "invalid_response" },
      });
      expect(transport).toHaveBeenCalledTimes(next === "?offset=1" ? 3 : 2);
    }
  });

  it("resolves SoundCloud profiles, pages uploads and sets, hydrates sparse rows and omits ordinary playlists from releases", async () => {
    const track = {
      urn: "soundcloud:tracks:101",
      title: "First",
      isrc: "QZECY2600001",
      sharing: "public",
      artwork_url: "https://i1.sndcdn.com/artworks-public-large.jpg",
    };
    const track2 = {
      urn: "soundcloud:tracks:102",
      title: "Second",
      isrc: "QZECY2600002",
      sharing: "private",
      artwork_url: "https://i1.sndcdn.com/artworks-private-large.jpg",
    };
    const paths: string[] = [];
    const transport: AuthorizedProviderTransport = async (url) => {
      paths.push(url.pathname);
      switch (decodeURIComponent(url.pathname)) {
        case "/resolve":
          expect(url.searchParams.get("url")).toBe(
            fixtureArtistUrls.soundcloud,
          );
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://api.soundcloud.com/users/soundcloud%3Ausers%3A10",
            },
          });
        case "/users/soundcloud:users:10":
          return Response.json({
            urn: "soundcloud:users:10",
            username: "Fictional artist",
            avatar_url: "https://i1.sndcdn.com/avatars-public-large.jpg",
          });
        case "/users/soundcloud:users:10/tracks":
          return url.searchParams.has("cursor")
            ? Response.json({
                collection: [{ urn: track.urn }],
                next_href: null,
              })
            : Response.json({
                collection: [track],
                next_href:
                  "https://api.soundcloud.com/users/soundcloud:users:10/tracks?cursor=more",
              });
        case "/users/soundcloud:users:10/playlists":
          return url.searchParams.has("cursor")
            ? Response.json({
                collection: [
                  { urn: "soundcloud:playlists:17", playlist_type: "playlist" },
                ],
                next_href: null,
              })
            : Response.json({
                collection: [
                  {
                    urn: "soundcloud:playlists:16",
                    title: "Fictional EP",
                    playlist_type: "ep",
                    sharing: "public",
                    artwork_url: "https://i1.sndcdn.com/artworks-ep-large.jpg",
                  },
                ],
                next_href: "?cursor=more",
              });
        case "/playlists/soundcloud:playlists:16/tracks":
          return url.searchParams.has("cursor")
            ? Response.json({
                collection: [{ urn: track2.urn }],
                next_href: null,
              })
            : Response.json({
                collection: [{ urn: track.urn }],
                next_href: "?cursor=more",
              });
        case "/tracks/soundcloud:tracks:102":
          return Response.json(track2);
        default:
          throw new Error("Unexpected fixture URL");
      }
    };
    const catalogue = await createSoundCloudCatalogueProvider({
      transport,
      allowArtworkReferenceDiscovery: true,
    }).discover({
      artist: parseArtistEnrollmentUrl(fixtureArtistUrls.soundcloud),
      at: observedAt,
      signal,
    });
    expect(catalogue.tracks.map((row) => row.externalId)).toEqual([
      track.urn,
      track2.urn,
    ]);
    expect(catalogue.releases).toMatchObject([
      {
        title: "Fictional EP",
        kind: "EP",
        artwork: { cover: "https://i1.sndcdn.com/artworks-ep-large.jpg" },
        tracks: [expect.anything(), expect.anything()],
      },
    ]);
    expect(catalogue.artwork).toEqual({
      photo: "https://i1.sndcdn.com/avatars-public-large.jpg",
    });
    expect(catalogue.tracks[0]?.artwork).toEqual({
      cover: "https://i1.sndcdn.com/artworks-public-large.jpg",
    });
    expect(catalogue.tracks[1]?.artwork).toBeUndefined();
    expect(paths.filter((path) => path.startsWith("/tracks/"))).toHaveLength(1);
  });

  it("requires the two exact fictional profiles and rediscovers a later album", async () => {
    const provider = createFixtureCatalogueProvider({
      newReleaseDate: "2026-11-30",
    });
    const before = await provider.discover({
      artist: parseArtistEnrollmentUrl(fixtureArtistUrls.spotify),
      at: observedAt,
      signal,
    });
    const after = await provider.discover({
      artist: parseArtistEnrollmentUrl(fixtureArtistUrls.soundcloud),
      at: new Date("2026-11-30T00:00:00Z"),
      signal,
    });
    expect(before.displayName).toBe(after.displayName);
    expect(before.releases.map((row) => row.kind)).toEqual([
      "ALBUM",
      "EP",
      "SINGLE",
    ]);
    expect(after.releases.map((row) => row.kind)).toEqual([
      "ALBUM",
      "EP",
      "SINGLE",
      "ALBUM",
    ]);
    expect(after.tracks.slice(0, 5).map((row) => row.isrc)).toEqual(
      before.tracks.map((row) => row.isrc),
    );
    expect(after.tracks.at(-1)?.externalId).toBe("phase7-normal-71107");
    await expect(
      provider.discover({
        artist: parseArtistEnrollmentUrl(
          "https://soundcloud.com/another-profile",
        ),
        at: observedAt,
        signal,
      }),
    ).rejects.toThrow();
  });
});

describe("exact, recording-scoped counter observation", () => {
  it("parses SoundCloud 64-bit JSON tokens without rounding and preserves zero", async () => {
    for (const count of ["0", "570", "9007199254740993", "9223372036854775807"])
      await expect(
        soundCloudReading(
          '{"urn":"soundcloud:tracks:101","playback_count":' + count + "}",
        ),
      ).resolves.toMatchObject({
        status: "success",
        count,
        observedAt,
        effectiveAt: observedAt,
        sourceVersion: "soundcloud.public-api.v1",
      });
  });

  it("distinguishes hidden, missing, expired, invalid identity, invalid counts and rate limits", async () => {
    await expect(
      soundCloudReading(
        '{"urn":"soundcloud:tracks:101","reveal_stats":false,"playback_count":0}',
      ),
    ).resolves.toEqual({ status: "hidden_count" });
    await expect(
      soundCloudReading('{"urn":"soundcloud:tracks:101"}'),
    ).resolves.toEqual({ status: "unavailable_count" });
    await expect(
      soundCloudReading(
        '{"urn":"soundcloud:tracks:101","playback_count":18}',
        null,
      ),
    ).resolves.toEqual({ status: "stale_observation" });
    await expect(
      soundCloudReading('{"urn":"soundcloud:tracks:102","playback_count":570}'),
    ).resolves.toEqual({ status: "invalid_response" });
    for (const value of ["1e3", "-1", "1.2", "9223372036854775808"])
      await expect(
        soundCloudReading(
          '{"urn":"soundcloud:tracks:101","playback_count":' + value + "}",
        ),
      ).resolves.toEqual({ status: "invalid_response" });
    await expect(
      soundCloudReading(
        new Response(null, { status: 429, headers: { "retry-after": "12" } }),
      ),
    ).resolves.toEqual({ status: "rate_limited", retryAfterMs: 12000 });
  });

  it("extracts only dated exact artist.tools recording snapshots and selects by time", () => {
    const legacy = artistToolsFixture({
      spotifyId: spotifyTrack,
      entityType: "track",
      streams: 2_211,
      snapshots: [
        { observedAt: "2026-11-28T00:01:00Z", streams: { total: 568 } },
        { observedAt: "2026-11-29T00:03:00Z", streams: { total: 570 } },
        { observedAt: "2026-11-29T00:02:00Z", streams: { total: 569 } },
      ],
    });
    expect(parseLegacyArtistToolsRecording(legacy, legacyReadingInput)).toEqual(
      {
        status: "success",
        count: "570",
        effectiveAt: observedAt,
      },
    );
    expect(
      parseLegacyArtistToolsRecording(
        legacy.replace("570", "9007199254740993"),
        legacyReadingInput,
      ),
    ).toMatchObject({ status: "success", count: "9007199254740993" });
  });

  it("does not borrow artist totals, stale points, conflicting counts or unrelated recordings", () => {
    const baseline = { spotifyId: spotifyTrack, entityType: "track" };
    const outcomes = [
      [{ ...baseline, totalStreams: 10_003 }, "unavailable_count"],
      [
        { ...baseline, entityType: "artist", totalStreams: 10_003 },
        "invalid_response",
      ],
      [
        {
          ...baseline,
          snapshots: [
            {
              entityType: "album",
              observedAt: observedAt.toISOString(),
              streams: 570,
            },
          ],
        },
        "invalid_response",
      ],
      [
        {
          ...baseline,
          spotifyId: spotifyId("5"),
          observedAt: observedAt.toISOString(),
          streams: 570,
        },
        "invalid_response",
      ],
      [
        {
          ...baseline,
          observedAt: observedAt.toISOString(),
          streams: 570,
          totalStreams: 569,
        },
        "invalid_response",
      ],
      [
        { ...baseline, observedAt: "2026-11-28T00:01:00Z", streams: 570 },
        "stale_observation",
      ],
      [
        { ...baseline, observedAt: observedAt.toISOString(), streams: null },
        "unavailable_count",
      ],
    ] as const;
    for (const [data, status] of outcomes)
      expect(
        parseLegacyArtistToolsRecording(
          artistToolsFixture(data),
          legacyReadingInput,
        ),
      ).toEqual({ status });
  });
});
