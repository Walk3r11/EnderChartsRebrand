import type { Prisma } from "@endercharts/database";
import type { CatalogueProvider } from "@endercharts/streaming-providers";
import {
  CatalogueConflict,
  cataloguePlan,
  fixtureSlug,
  nextCatalogueBoundary,
} from "./catalogue-plan.js";
import type { DiscoveredTrack } from "./catalogue-plan.js";

export type DiscoveryEnrollment = {
  id: string;
  artistId: string | null;
  externalId: string;
  canonicalUrl: string;
  platform: "SPOTIFY" | "SOUNDCLOUD";
};

const fixtureArtistSlug = "fixture-71-nova-static";

function laterDate(left: Date, right: Date | null | undefined) {
  return right && right > left ? right : left;
}

async function resolveTrack(
  tx: Prisma.TransactionClient,
  row: DiscoveryEnrollment,
  artistId: string,
  track: DiscoveredTrack,
  effectiveFrom: Date,
) {
  const recording = await tx.platformRecording.findUnique({
    where: {
      platform_externalId: {
        platform: row.platform,
        externalId: track.externalId,
      },
    },
    include: {
      assignments: {
        where: { isPrimary: true, effectiveUntil: null },
        include: { track: { include: { artistCredits: true } } },
      },
    },
  });
  if (recording) {
    const existing = recording.assignments[0]?.track;
    if (
      recording.archivedAt ||
      recording.assignments.length !== 1 ||
      !existing ||
      existing.archivedAt ||
      (track.isrc && existing.isrc !== track.isrc) ||
      !existing.artistCredits.some((credit) => credit.artistId === artistId)
    )
      throw new CatalogueConflict("identity_conflict");
    return existing.id;
  }

  const matches = track.isrc
    ? await tx.track.findMany({
        where: { isrc: track.isrc },
        take: 2,
        include: {
          artistCredits: true,
          recordingAssignments: {
            where: {
              platform: row.platform,
              isPrimary: true,
              effectiveUntil: null,
            },
            select: { id: true },
          },
        },
      })
    : [];
  const match = matches[0];
  if (
    matches.length > 1 ||
    (match &&
      (match.archivedAt ||
        match.recordingAssignments.length !== 0 ||
        !match.artistCredits.some((credit) => credit.artistId === artistId)))
  )
    throw new CatalogueConflict("identity_conflict");

  const trackId =
    match?.id ??
    (
      await tx.track.create({
        data: {
          slug: fixtureSlug("track", `${row.platform}:${track.externalId}`),
          title: track.title,
          isrc: track.isrc,
          artistCredits: {
            create: { artistId, position: 1, role: "primary" },
          },
        },
        select: { id: true },
      })
    ).id;
  const created = await tx.platformRecording.create({
    data: { platform: row.platform, externalId: track.externalId },
    select: { id: true },
  });
  await tx.trackRecordingAssignment.create({
    data: {
      trackId,
      recordingId: created.id,
      platform: row.platform,
      effectiveFrom,
      isPrimary: true,
    },
  });
  await tx.$executeRaw`
    SELECT public.approve_phase71_fixture_recording(${row.id}::uuid, ${created.id}::uuid)
  `;
  return trackId;
}

async function materializeRelease(
  tx: Prisma.TransactionClient,
  row: DiscoveryEnrollment,
  artistId: string,
  release: ReturnType<typeof cataloguePlan>["releases"][number],
  trackIds: string[],
  effectiveFrom: Date,
) {
  if (new Set(trackIds).size !== trackIds.length)
    throw new CatalogueConflict("identity_conflict");
  const slug = fixtureSlug("release", `${row.platform}:${release.externalId}`);
  // A release family shares exact canonical membership and edition metadata.
  // No cross-platform title matching is used to identify its recordings.
  const familySlug = fixtureSlug(
    "family",
    JSON.stringify([
      artistId,
      release.kind,
      release.title,
      release.releaseDate,
      trackIds,
    ]),
  );
  const existing = await tx.release.findUnique({
    where: { slug },
    include: {
      family: true,
      trackListing: {
        orderBy: [{ discNumber: "asc" }, { trackNumber: "asc" }],
      },
    },
  });
  if (existing) {
    if (
      existing.archivedAt ||
      existing.family.archivedAt ||
      existing.family.slug !== familySlug ||
      existing.kind !== release.kind ||
      existing.title !== release.title ||
      (existing.releaseDate?.valueOf() ?? null) !==
        (release.date?.valueOf() ?? null) ||
      existing.trackListing.length !== trackIds.length ||
      existing.trackListing.some(
        (item, index) => item.trackId !== trackIds[index],
      )
    )
      throw new CatalogueConflict("identity_conflict");
    return;
  }

  const foundFamily = await tx.releaseFamily.findUnique({
    where: { slug: familySlug },
  });
  if (foundFamily?.archivedAt) throw new CatalogueConflict("identity_conflict");
  const family =
    foundFamily ??
    (await tx.releaseFamily.create({
      data: { slug: familySlug, title: release.title },
    }));
  await tx.release.create({
    data: {
      familyId: family.id,
      slug,
      title: release.title,
      kind: release.kind,
      releaseDate: release.date,
      artistCredits: { create: { artistId, position: 1, role: "primary" } },
      trackListing: {
        create: trackIds.map((trackId, index) => ({
          trackId,
          discNumber: 1,
          trackNumber: index + 1,
        })),
      },
    },
  });

  if (release.kind === "SINGLE") return;
  for (const trackId of trackIds) {
    const attributions = await tx.releaseTrackAttribution.findMany({
      where: {
        trackId,
        OR: [
          { effectiveUntil: null },
          { effectiveUntil: { gt: effectiveFrom } },
        ],
      },
      select: { familyId: true, effectiveFrom: true, effectiveUntil: true },
      take: 2,
    });
    const existingAttribution = attributions[0];
    if (
      attributions.length > 1 ||
      (existingAttribution &&
        (existingAttribution.familyId !== family.id ||
          existingAttribution.effectiveUntil !== null))
    )
      throw new CatalogueConflict("release_attribution_conflict");
    if (!existingAttribution) {
      await tx.releaseTrackAttribution.create({
        data: { trackId, familyId: family.id, effectiveFrom },
      });
    }
  }
}

export async function materializeFixtureCatalogue(
  tx: Prisma.TransactionClient,
  row: DiscoveryEnrollment,
  catalogue: Awaited<ReturnType<CatalogueProvider["discover"]>>,
  now: Date,
) {
  const plan = cataloguePlan(catalogue);
  // Both allowlisted fixture links describe the same fictional artist. This
  // mapping is specific to the fixture and makes no assumptions about names.
  const existing = await tx.artist.findUnique({
    where: { slug: fixtureArtistSlug },
  });
  if (
    existing?.archivedAt ||
    (existing && existing.displayName !== catalogue.displayName) ||
    (row.artistId !== null && row.artistId !== existing?.id)
  )
    throw new CatalogueConflict("identity_conflict");
  const artist =
    existing ??
    (await tx.artist.create({
      data: { slug: fixtureArtistSlug, displayName: catalogue.displayName },
    }));
  await tx.$executeRaw`
    UPDATE public.catalogue_enrollments SET artist_id = ${artist.id}::uuid
    WHERE id = ${row.id}::uuid
  `;

  const day = nextCatalogueBoundary(now);
  const trackIds = new Map<string, string>();
  for (const [externalId, track] of plan.tracks) {
    const from = laterDate(day, plan.earliestReleases.get(externalId));
    trackIds.set(
      externalId,
      await resolveTrack(tx, row, artist.id, track, from),
    );
  }
  for (const release of plan.releases) {
    const from = laterDate(day, release.date);
    const members = release.tracks.map((track) => {
      const trackId = trackIds.get(track.externalId);
      if (!trackId) throw new CatalogueConflict("invalid_catalogue");
      return trackId;
    });
    await materializeRelease(tx, row, artist.id, release, members, from);
  }
}
