import assert from "node:assert/strict";
import process from "node:process";
import {
  appendObservation,
  appendObservationInTransaction,
  createDatabase,
  selectObservationInTransaction,
} from "@endercharts/database";
import {
  ChartService,
  createPostgresChartStore,
  registerTrackingDay,
} from "../dist/index.js";
import { requireFixtureDatabase } from "./scenario.mjs";

const url = new URL(process.env.DIRECT_DATABASE_URL ?? "");
if (
  !["local", "test"].includes(process.env.APP_ENV ?? "") ||
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  !/^\/endercharts_fixture_[a-z0-9_]+$/.test(url.pathname)
)
  throw new Error(
    "Use a local disposable endercharts_fixture_* migration URL.",
  );

const db = createDatabase({
  url: url.href,
  maxConnections: 3,
  connectionTimeoutMs: 5000,
  statementTimeoutMs: 30_000,
});
const start = new Date("2026-01-01T00:00:00Z");
const dayAt = (index) => new Date(start.valueOf() + index * 86_400_000);
const dayText = (index) => dayAt(index).toISOString().slice(0, 10);
const albums = 30;
const tracksPerRelease = 5;
const artistNames = [
  "Desk Lanterns",
  "Paper Aerodrome",
  "The Indoor Meteors",
  "Silver Calendar",
  "Sunday Satellites",
  "Porcelain Skyline",
  "Copper Radio",
  "Violet Observatory",
  "Marble Signal",
  "Glass Meadow",
  "Velvet Harbour",
  "Novel Static",
  "Rooftop Orchestra",
  "Gilded Signals",
  "August Relay",
  "The Distant Pianos",
  "Cold Lanterns",
  "Canvas Transit",
  "Birch Antennas",
  "Maple Hours",
];
const firstWords = ["Lunar", "Copper", "Paper", "Quiet", "Midnight", "Glass"];
const secondWords = ["Harbour", "Relay", "Garden", "Station", "Orbit"];
const trackWords = [
  "Northbound",
  "Afterlight",
  "Open Window",
  "Blue Signal",
  "First Crossing",
];
const actor = "fictional-admin-scenario";
const chartKeys = ["ender-hot-100", "ender-200"];

try {
  await requireFixtureDatabase(db);
  assert.equal(
    await db.track.count(),
    0,
    "Start with an empty fixture catalogue.",
  );
  assert.equal(
    await db.trackingPeriod.count(),
    0,
    "Start with an empty fixture calendar.",
  );
  const { methodologyId, recordings } = await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
      const chart = await tx.chartDefinition.findUniqueOrThrow({
        where: { key: chartKeys[0] },
      });
      const methodology = await tx.methodologyVersion.create({
        data: {
          version: 1,
          calendarId: chart.calendarId,
          timeZone: "UTC",
          cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
          observationToleranceMinutes: 30,
          approvedAt: dayAt(-2),
          createdAt: dayAt(-2),
        },
      });
      const artists = await tx.artist.createManyAndReturn({
        data: artistNames.map((displayName, index) => ({
          slug: `fictional-artist-${index + 1}`,
          displayName,
          biography: "Fictional EnderCharts demonstration artist.",
          publishedAt: dayAt(-1),
        })),
      });
      const recordings = [];
      for (let album = 0; album < albums; album += 1) {
        const title = `${firstWords[Math.floor(album / secondWords.length)]} ${secondWords[album % secondWords.length]}`;
        const artist = artists[album % artists.length];
        const family = await tx.releaseFamily.create({
          data: {
            slug: `fictional-family-${album + 1}`,
            title,
            publishedAt: dayAt(-1),
          },
        });
        const release = await tx.release.create({
          data: {
            familyId: family.id,
            slug: `fictional-release-${album + 1}`,
            title,
            kind: album % 3 === 0 ? "EP" : "ALBUM",
            releaseDate: dayAt(-1),
            publishedAt: dayAt(-1),
            artistCredits: {
              create: { artistId: artist.id, position: 1, role: "primary" },
            },
          },
        });
        for (let track = 0; track < tracksPerRelease; track += 1) {
          const index = album * tracksPerRelease + track;
          const item = await tx.track.create({
            data: {
              slug: `fictional-song-${index + 1}`,
              title: `${trackWords[track]} · ${title}`,
              publishedAt: dayAt(-1),
              artistCredits: {
                create: { artistId: artist.id, position: 1, role: "primary" },
              },
              releaseListings: {
                create: {
                  releaseId: release.id,
                  discNumber: 1,
                  trackNumber: track + 1,
                },
              },
              releaseAttributions: {
                create: { familyId: family.id, effectiveFrom: start },
              },
            },
          });
          const platforms =
            index % 3 === 0
              ? ["SPOTIFY", "SOUNDCLOUD"]
              : index % 3 === 1
                ? ["SPOTIFY"]
                : ["SOUNDCLOUD"];
          for (const [indexOnTrack, platform] of platforms.entries()) {
            const recording = await tx.platformRecording.create({
              data: {
                platform,
                externalId: `fictional-${index + 1}-${platform.toLowerCase()}`,
              },
            });
            await tx.trackRecordingAssignment.create({
              data: {
                trackId: item.id,
                recordingId: recording.id,
                platform,
                effectiveFrom: start,
                isPrimary: true,
              },
            });
            recordings.push({
              id: recording.id,
              track: index,
              indexOnTrack,
              count:
                index === 0
                  ? 9_007_199_254_741_000n
                  : BigInt(10_000 + index * 500),
            });
          }
        }
      }
      return { methodologyId: methodology.id, recordings };
    },
    { timeout: 60_000 },
  );

  const dates = [];
  for (let index = 0; index <= 15; index += 1)
    dates.push(await registerTrackingDay(db, dayText(index), methodologyId));

  for (let index = 0; index < 15; index += 1) {
    const day = dates[index];
    const observedAt = new Date(day.closingAt.valueOf() + 300_000);
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
        for (const recording of recordings) {
          if (index > 0) {
            const growth =
              (recording.track + index) % 11 === 0
                ? 0
                : 20 +
                  ((recording.track * (index + 3) +
                    recording.indexOnTrack * 87) %
                    431);
            recording.count += BigInt(growth);
          }
          const { id, slotId } = await appendObservationInTransaction(tx, {
            recordingId: recording.id,
            boundaryId: day.closingBoundaryId,
            source: "fixture",
            sourceKey: `phase5-demo:${recording.id}:${day.date}`,
            count: recording.count,
            seriesKey: "fictional-v1",
            observedAt,
            effectiveAt: observedAt,
            timeBasis: "observed",
            validationStatus: "valid",
            actor,
            evidenceRef: "fictional-demo-counter-export",
            authorizationId: null,
          });
          await selectObservationInTransaction(tx, {
            slotId,
            observationId: id,
            expectedDecisionId: null,
            actor,
            reason: "Reviewed fictional evidence.",
          });
        }
      },
      { timeout: 60_000 },
    );
  }

  const service = new ChartService(createPostgresChartStore(db, "fixture"));
  for (const day of dates.slice(1, 15)) {
    for (const chart of chartKeys) {
      const edition = await service.generate(chart, day.date);
      await service.publish(chart, day.date, edition.id, {
        actor,
        reason: "Verified fictional demonstration edition.",
        requestKey: `phase5-demo:${chart}:${day.date}`,
        expectedEditionId: null,
      });
    }
  }

  const missingDay = dates[15];
  const asOf = new Date(missingDay.closingAt.valueOf() + 300_000);
  await appendObservation(db, {
    recordingId: recordings[0].id,
    boundaryId: missingDay.closingBoundaryId,
    source: "fixture",
    sourceKey: "phase5-demo:rejected-regression",
    count: 1n,
    seriesKey: "fictional-v1",
    observedAt: asOf,
    effectiveAt: asOf,
    timeBasis: "observed",
    validationStatus: "invalid",
    actor,
    evidenceRef: "fictional-example-regression",
    authorizationId: null,
  });
  for (const chart of chartKeys) await service.generate(chart, missingDay.date);
  console.log(
    JSON.stringify({
      dataset: "fictional",
      artists: artistNames.length,
      songs: albums * tracksPerRelease,
      releases: albums,
      recordings: recordings.length,
      observationDays: 15,
      publishedDatesPerChart: 14,
      incompleteExample: missingDay.date,
    }),
  );
} finally {
  await db.$disconnect();
}
