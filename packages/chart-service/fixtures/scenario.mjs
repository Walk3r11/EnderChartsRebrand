import { randomUUID } from "node:crypto";
import { appendObservation, selectObservation } from "@endercharts/database";
import { registerTrackingDay } from "../dist/index.js";

export const fixtureTitles = {
  tracks: {
    amber: "Amber Atlas",
    birch: "Birch Signal",
    comet: "Comet Circuit",
  },
  families: {
    amber: "Glass Coast",
    birch: "Northern Relay",
    comet: "Blue Orbit",
  },
};

export async function requireFixtureDatabase(db) {
  const [row] = await db.$queryRaw`SELECT current_database()::text AS name`;
  if (!row?.name.startsWith("endercharts_fixture_")) {
    throw new Error("Use a disposable database named endercharts_fixture_*.");
  }
}

export async function seedFictionalCatalog(db, options = {}) {
  await requireFixtureDatabase(db);
  const [catalog] =
    await db.$queryRaw`SELECT count(*)::int AS existing FROM tracking_periods`;
  if (catalog?.existing !== 0)
    throw new Error("Use a freshly migrated fixture database.");
  // Insert only fictional catalog records. All observations use the fixture source.
  const dates = options.dates ?? [
    "2026-01-01",
    "2026-01-02",
    "2026-01-03",
    "2026-01-04",
    "2026-01-05",
    "2026-01-06",
  ];
  const first = new Date(dates[0]);
  const { methodology, tracks, families, recordings } = await db.$transaction(
    async (tx) => {
      const definition = await tx.chartDefinition.findUniqueOrThrow({
        where: { key: "ender-hot-100" },
      });
      const methodology = await tx.methodologyVersion.create({
        data: {
          calendarId: definition.calendarId,
          version: 1,
          timeZone: "UTC",
          cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
          observationToleranceMinutes: 30,
          createdAt: new Date(first.valueOf() - 86_400_000),
          approvedAt: new Date(first.valueOf() - 86_400_000),
          ...(options.provisionalPolicy
            ? { provisionalPolicy: options.provisionalPolicy }
            : {}),
        },
      });

      const tracks = {};
      const families = {};
      const recordings = {};
      const fixtures = [
        ["amber", "Desk Lanterns", ["SPOTIFY", "SOUNDCLOUD"]],
        ["birch", "Paper Aerodrome", ["SPOTIFY"]],
        ["comet", "The Indoor Meteors", ["SOUNDCLOUD"]],
      ];
      for (const [key, artistName, platforms] of fixtures) {
        const artist = await tx.artist.create({
          data: { slug: `fixture-${key}`, displayName: artistName },
        });
        const track = await tx.track.create({
          data: {
            slug: `fixture-${key}-track`,
            title: fixtureTitles.tracks[key],
          },
        });
        const family = await tx.releaseFamily.create({
          data: {
            slug: `fixture-${key}-family`,
            title: fixtureTitles.families[key],
          },
        });
        tracks[key] = track.id;
        families[key] = family.id;
        await tx.trackArtistCredit.create({
          data: {
            trackId: track.id,
            artistId: artist.id,
            position: 1,
            role: "primary",
          },
        });
        const editions =
          key === "amber" ? ["STANDARD", "DELUXE"] : ["STANDARD"];
        for (const edition of editions) {
          const release = await tx.release.create({
            data: {
              slug: `fixture-${key}-${edition.toLowerCase()}`,
              familyId: family.id,
              title: fixtureTitles.families[key],
              edition,
              kind: key === "comet" ? "EP" : "ALBUM",
              releaseDate: first,
            },
          });
          await tx.releaseTrack.create({
            data: {
              releaseId: release.id,
              trackId: track.id,
              discNumber: 1,
              trackNumber: 1,
            },
          });
        }
        await tx.$executeRaw`
        INSERT INTO release_track_attributions (track_id, family_id, effective_from)
        VALUES (${track.id}::uuid, ${family.id}::uuid, ${dates[0]}::date)
      `;
        for (const platform of platforms) {
          const recording = await tx.platformRecording.create({
            data: {
              platform,
              externalId: `fictional-${key}-${platform.toLowerCase()}`,
            },
          });
          const platformKey = platform === "SPOTIFY" ? "Spotify" : "Soundcloud";
          recordings[key + platformKey] = recording.id;
          await tx.trackRecordingAssignment.create({
            data: {
              trackId: track.id,
              recordingId: recording.id,
              platform,
              effectiveFrom: first,
              isPrimary: true,
            },
          });
        }
      }
      return { methodology, tracks, families, recordings };
    },
  );
  const days = [];
  for (const date of dates)
    days.push(await registerTrackingDay(db, date, methodology.id));
  const fixtureBatch = randomUUID();

  return {
    dates,
    tracks,
    families,
    recordings,
    days,
    async put(recordingId, chartDate, count, sourceKey, options = {}) {
      const day = days.find((item) => item.date === chartDate);
      if (!day) throw new Error("Unknown fixture day.");
      const observedAt = new Date(day.closingAt.valueOf() + 5 * 60_000);
      const observation = await appendObservation(db, {
        recordingId,
        boundaryId: day.closingBoundaryId,
        source: "fixture",
        sourceKey: `${fixtureBatch}:${sourceKey}`,
        count,
        seriesKey: "fictional-v1",
        observedAt,
        effectiveAt: observedAt,
        timeBasis: "observed",
        validationStatus: count === null ? "unavailable" : "valid",
        actor: "fixture-operator",
        evidenceRef: "fictional-scenario",
        authorizationId: null,
      });
      const decision =
        options.select === false || count === null
          ? null
          : await selectObservation(db, {
              slotId: observation.slotId,
              observationId: observation.id,
              expectedDecisionId: options.expectedDecisionId ?? null,
              actor: "fixture-reviewer",
              reason: options.expectedDecisionId
                ? "Fictional counter correction"
                : "Fictional observation selected",
            });
      return {
        observationId: observation.id,
        slotId: observation.slotId,
        decisionId: decision?.id ?? null,
      };
    },
  };
}
