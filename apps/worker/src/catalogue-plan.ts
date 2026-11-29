import { createHash } from "node:crypto";
import type { CatalogueProvider } from "@endercharts/streaming-providers";

type Catalogue = Awaited<ReturnType<CatalogueProvider["discover"]>>;
export type DiscoveredTrack = Catalogue["tracks"][number];
type Release = Catalogue["releases"][number];

const dayMs = 86_400_000;
const maximumCatalogueRows = 1_000;

export class CatalogueConflict extends Error {
  constructor(
    readonly issue:
      | "invalid_catalogue"
      | "identity_conflict"
      | "release_attribution_conflict",
  ) {
    super(issue);
  }
}

export function fixtureSlug(kind: string, identity: string) {
  const digest = createHash("sha256")
    .update(identity)
    .digest("hex")
    .slice(0, 32);
  return `fixture-71-${kind}-${digest}`;
}

/** Use the next UTC boundary, including a discovery at the boundary itself. */
export function nextCatalogueBoundary(now: Date) {
  const at = now.valueOf();
  if (!Number.isFinite(at)) throw new CatalogueConflict("invalid_catalogue");
  return new Date(Math.ceil(at / dayMs) * dayMs);
}

function releaseDate(release: Release): Date | null {
  const { releaseDate: value, kind } = release;
  if (value === null && kind === "SINGLE") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CatalogueConflict("invalid_catalogue");
  }
  const date = new Date(value + "T00:00:00Z");
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new CatalogueConflict("invalid_catalogue");
  return date;
}

export function cataloguePlan(catalogue: Catalogue) {
  if (!catalogue.displayName.trim() || catalogue.displayName.length > 200)
    throw new CatalogueConflict("invalid_catalogue");
  if (
    catalogue.releases.length > maximumCatalogueRows ||
    catalogue.tracks.length > maximumCatalogueRows
  )
    throw new CatalogueConflict("invalid_catalogue");

  const tracks = new Map<string, DiscoveredTrack>();
  let entries = 0;
  function recordTrack(track: DiscoveredTrack) {
    if (
      ++entries > maximumCatalogueRows ||
      !/^phase7-normal-71[0-9]{3}$/.test(track.externalId) ||
      !track.title.trim() ||
      track.title.length > 500 ||
      (track.isrc !== null && !/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(track.isrc))
    )
      throw new CatalogueConflict("invalid_catalogue");
    const known = tracks.get(track.externalId);
    if (known && (known.isrc !== track.isrc || known.title !== track.title))
      throw new CatalogueConflict("identity_conflict");
    tracks.set(track.externalId, track);
  }
  catalogue.tracks.forEach(recordTrack);

  const releases = new Set<string>();
  const planned = catalogue.releases.map((release) => {
    if (
      !/^[a-zA-Z0-9:_-]{1,128}$/.test(release.externalId) ||
      releases.has(release.externalId) ||
      !release.title.trim() ||
      release.title.length > 500 ||
      !["ALBUM", "EP", "SINGLE"].includes(release.kind) ||
      release.tracks.length === 0 ||
      new Set(release.tracks.map((track) => track.externalId)).size !==
        release.tracks.length
    )
      throw new CatalogueConflict("invalid_catalogue");
    releases.add(release.externalId);
    release.tracks.forEach(recordTrack);
    return { ...release, date: releaseDate(release) };
  });

  const earliestReleases = new Map<string, Date>();
  for (const release of planned) {
    if (!release.date) continue;
    for (const { externalId } of release.tracks) {
      const previous = earliestReleases.get(externalId);
      if (!previous || release.date < previous)
        earliestReleases.set(externalId, release.date);
    }
  }
  return { tracks, releases: planned, earliestReleases };
}
