import {
  expectOk,
  getJson,
  object,
  ProviderReadError,
  readCataloguePages,
  readJson,
  readResponse,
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
import {
  inCollectionWindow,
  normalizeProviderCount,
  type StreamingProvider,
} from "./index.js";

const soundCloudApi = "https://api.soundcloud.com";
const soundCloudImages = "https://i1.sndcdn.com";
const fieldNames = {
  rows: "collection",
  next: "next_href",
  cursorParams: new Set(["cursor", "offset"]),
} as const;
const trackCountField = new Set(["playback_count"]);

function urn(value: unknown, kind: "users" | "tracks" | "playlists"): string {
  if (
    typeof value !== "string" ||
    !/^soundcloud:(users|tracks|playlists):[1-9]\d{0,18}$/.test(value) ||
    !value.startsWith("soundcloud:" + kind + ":")
  )
    throw new ProviderReadError({ status: "invalid_response" });
  return value;
}

function catalogueUrl(path: string): URL {
  const url = new URL(path, soundCloudApi);
  url.search = new URLSearchParams({
    linked_partitioning: "true",
    limit: "50",
  }).toString();
  return url;
}

function trackUrl(trackUrn: string): URL {
  return new URL("/tracks/" + encodeURIComponent(trackUrn), soundCloudApi);
}

function trackIsrc(row: Record<string, unknown>): string | null {
  return (
    normalizedIsrc(row.isrc) ??
    (row.publisher_metadata == null
      ? null
      : normalizedIsrc(object(row.publisher_metadata).isrc))
  );
}

function explicitReleaseKind(input: unknown): DiscoveredRelease["kind"] | null {
  switch (typeof input === "string" ? input.toUpperCase() : "") {
    case "ALBUM":
      return "ALBUM";
    case "EP":
      return "EP";
    case "SINGLE":
      return "SINGLE";
    default:
      return null;
  }
}

function playlistReleaseDate(row: Record<string, unknown>): string | null {
  const { release_year, release_month, release_day } = row;
  if (
    !Number.isInteger(release_year) ||
    !Number.isInteger(release_month) ||
    !Number.isInteger(release_day)
  )
    return null;
  return releaseDate(
    String(release_year) +
      "-" +
      String(release_month).padStart(2, "0") +
      "-" +
      String(release_day).padStart(2, "0"),
  );
}

async function resolveProfile(
  transport: AuthorizedProviderTransport,
  canonicalUrl: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const url = new URL("/resolve", soundCloudApi);
  url.searchParams.set("url", canonicalUrl);
  const response = await readResponse(transport, url, signal);
  if (response.status !== 302) return object(await readJson(response, signal));

  const location = response.headers.get("location");
  if (!location) throw new ProviderReadError({ status: "invalid_response" });
  let redirect: URL;
  try {
    redirect = new URL(location, soundCloudApi);
  } catch {
    throw new ProviderReadError({ status: "invalid_response" });
  }
  if (
    redirect.origin !== soundCloudApi ||
    redirect.username ||
    redirect.password ||
    redirect.search ||
    redirect.hash ||
    !/^\/users\/[^/]+$/.test(redirect.pathname)
  )
    throw new ProviderReadError({ status: "invalid_response" });
  return object(await getJson(transport, redirect, signal));
}

export function createSoundCloudCatalogueProvider({
  transport,
  allowArtworkReferenceDiscovery = false,
}: {
  transport: AuthorizedProviderTransport;
  allowArtworkReferenceDiscovery?: boolean;
}): CatalogueProvider {
  return {
    async discover({ artist, signal }) {
      const canonical = parseArtistEnrollmentUrl(artist.canonicalUrl);
      if (
        artist.platform !== "SOUNDCLOUD" ||
        canonical.platform !== artist.platform ||
        canonical.externalId !== artist.externalId
      )
        throw new TypeError("Expected a SoundCloud artist profile");
      const discoverySignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(60_000),
      ]);
      const profile = await resolveProfile(
        transport,
        canonical.canonicalUrl,
        discoverySignal,
      );
      const userUrn = urn(profile.urn, "users");
      const userPath = "/users/" + encodeURIComponent(userUrn);
      const [uploads, playlists] = await Promise.all([
        readCataloguePages(
          transport,
          catalogueUrl(userPath + "/tracks"),
          discoverySignal,
          fieldNames,
        ),
        readCataloguePages(
          transport,
          catalogueUrl(userPath + "/playlists"),
          discoverySignal,
          fieldNames,
        ),
      ]);
      const tracks = new Map<string, DiscoveredRecording>();
      const releases = new Map<string, DiscoveredRelease>();

      async function recording(
        row: Record<string, unknown>,
      ): Promise<DiscoveredRecording> {
        const externalId = urn(row.urn, "tracks");
        const existing = tracks.get(externalId);
        if (existing) return existing;
        // Some playlist entries contain only an identity and need individual hydration.
        const data =
          typeof row.title === "string" && trackIsrc(row)
            ? row
            : object(
                await getJson(transport, trackUrl(externalId), discoverySignal),
              );
        if (data.urn !== externalId)
          throw new ProviderReadError({ status: "invalid_response" });
        const cover =
          allowArtworkReferenceDiscovery && data.sharing === "public"
            ? publicArtworkReference(data.artwork_url, soundCloudImages)
            : undefined;
        const result = {
          externalId,
          title: requiredText(data.title),
          isrc: trackIsrc(data),
          ...(cover && { artwork: { cover } }),
        };
        tracks.set(externalId, result);
        return result;
      }

      for (const row of uploads) await recording(row);
      for (const playlist of playlists) {
        const kind = explicitReleaseKind(playlist.playlist_type);
        if (!kind) continue;
        const externalId = urn(playlist.urn, "playlists");
        if (releases.has(externalId)) continue;
        const rows = await readCataloguePages(
          transport,
          catalogueUrl(
            "/playlists/" + encodeURIComponent(externalId) + "/tracks",
          ),
          discoverySignal,
          fieldNames,
        );
        const releaseTracks = new Map<string, DiscoveredRecording>();
        for (const row of rows) {
          const track = await recording(row);
          releaseTracks.set(track.externalId, track);
        }
        const cover =
          allowArtworkReferenceDiscovery && playlist.sharing === "public"
            ? publicArtworkReference(playlist.artwork_url, soundCloudImages)
            : undefined;
        releases.set(externalId, {
          externalId,
          title: requiredText(playlist.title),
          kind,
          releaseDate: playlistReleaseDate(playlist),
          tracks: [...releaseTracks.values()],
          ...(cover && { artwork: { cover } }),
        });
      }
      const photo = allowArtworkReferenceDiscovery
        ? publicArtworkReference(profile.avatar_url, soundCloudImages)
        : undefined;
      return {
        displayName: requiredText(profile.username),
        ...(photo && { artwork: { photo } }),
        releases: [...releases.values()],
        tracks: [...tracks.values()],
      };
    },
  };
}

export const soundCloudMetricVersion = "soundcloud.playback_count.v1";
export const soundCloudSourceVersion = "soundcloud.public-api.v1";

export function createSoundCloudStreamingProvider({
  transport,
  resolveEffectiveAt,
  now = () => new Date(),
}: {
  transport: AuthorizedProviderTransport;
  // Supply the approved source-time policy. A fresh HTTP response does not
  // independently establish when the cumulative counter was measured.
  resolveEffectiveAt: (reading: {
    observedAt: Date;
    response: Response;
  }) => Date | null;
  now?: () => Date;
}): StreamingProvider {
  return {
    key: "soundcloud",
    async collect(request) {
      if (request.platform !== "SOUNDCLOUD")
        return { status: "invalid_response" };
      const date = now();
      const deadline = Math.min(
        request.deadlineAt.valueOf(),
        request.windowClosesAt.valueOf(),
      );
      if (deadline <= date.valueOf()) return { status: "expired" };
      if (request.signal.aborted || date < request.windowOpensAt)
        return { status: "temporary_failure" };
      const timeout = Math.min(deadline - date.valueOf(), 15_000);
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(timeout),
      ]);
      try {
        const externalId = urn(request.externalId, "tracks");
        const response = await readResponse(
          transport,
          trackUrl(externalId),
          signal,
        );
        expectOk(response);
        const payload = object(
          await readJson(response, signal, trackCountField),
        );
        const observedAt = now();
        if (observedAt.valueOf() >= deadline) return { status: "expired" };
        if (payload.urn !== externalId) return { status: "invalid_response" };
        if (payload.reveal_stats === false) return { status: "hidden_count" };
        if (payload.playback_count == null)
          return { status: "unavailable_count" };
        let count: string;
        try {
          count = normalizeProviderCount(payload.playback_count);
        } catch {
          return { status: "invalid_response" };
        }
        const effectiveAt = resolveEffectiveAt({ observedAt, response });
        if (
          !effectiveAt ||
          !inCollectionWindow(
            effectiveAt,
            request.windowOpensAt,
            request.windowClosesAt,
          )
        )
          return { status: "stale_observation" };
        if (effectiveAt > observedAt) return { status: "invalid_response" };
        return {
          status: "success",
          count,
          observedAt,
          effectiveAt,
          metricVersion: soundCloudMetricVersion,
          sourceVersion: soundCloudSourceVersion,
          evidenceRef:
            "api:soundcloud:" + request.recordingId + ":" + request.chartDate,
        };
      } catch (error) {
        if (now().valueOf() >= deadline) return { status: "expired" };
        if (error instanceof ProviderReadError) return error.outcome;
        return { status: "temporary_failure" };
      }
    },
  };
}
