import process from "node:process";
import { createDatabase } from "@endercharts/database";
import { ChartService, createPostgresChartStore } from "../dist/index.js";
import { fixtureTitles, seedFictionalCatalog } from "./scenario.mjs";

const url = process.env.ENDERCHARTS_FIXTURE_DATABASE_URL;
if (!url)
  throw new Error(
    "Set ENDERCHARTS_FIXTURE_DATABASE_URL to a freshly migrated fixture database.",
  );

const db = createDatabase({
  url,
  maxConnections: 2,
  connectionTimeoutMs: 3_000,
  statementTimeoutMs: 5_000,
});
const store = createPostgresChartStore(db, "fixture");
const service = new ChartService(store);
const charts = ["ender-hot-100", "ender-200"];
const totals = [
  [1000n, 500n, 700n, 300n],
  [1100n, 550n, 770n, 300n],
  [1120n, 560n, 770n, 415n],
  [1130n, 565n, 895n, 425n],
  [1150n, 575n, null, 465n],
  [1180n, 590n, 1000n, 470n],
];

function approval(requestKey, reason, expectedEditionId = null) {
  return { actor: "fixture-reviewer", requestKey, reason, expectedEditionId };
}

async function showEdition(chart, date, names) {
  const { published } = await store.transaction((tx) =>
    tx.loadTimeline(chart, date),
  );
  const edition = published.find((item) => item.date === date);
  if (!edition) throw new Error("Fixture edition is missing.");
  console.log(`\n${date} ${chart} [${edition.state}]`);
  for (const entry of edition.entries) {
    const movement = entry.debut
      ? "debut"
      : entry.reentry
        ? "re-entry"
        : `change ${entry.rankChange ?? "—"}`;
    const open = entry.previousRank ?? "—";
    console.log(
      `  ${entry.rank}. ${names.get(entry.subjectId)}: ${entry.combined} daily, ` +
        `Spotify ${entry.spotify ?? "—"}, SoundCloud ${entry.soundcloud ?? "—"}, ` +
        `prev ${open}, peak ${entry.peakRank}, ${movement}, ${entry.daysOnChart} chart days, ` +
        `${entry.daysAtNumberOne} at #1, ${entry.gained.combined ?? "—"} verified gains since tracking`,
    );
  }
}

try {
  console.log("FICTIONAL DEVELOPMENT DATA — isolated demonstration database.");
  const fixture = await seedFictionalCatalog(db);
  const names = new Map([
    ...Object.entries(fixture.tracks).map(([key, id]) => [
      id,
      fixtureTitles.tracks[key],
    ]),
    ...Object.entries(fixture.families).map(([key, id]) => [
      id,
      fixtureTitles.families[key],
    ]),
  ]);
  const recordings = [
    "amberSpotify",
    "amberSoundcloud",
    "birchSpotify",
    "cometSoundcloud",
  ];
  let correctedDecision;
  const heads = new Map();
  const baseline = fixture.dates[0];
  const correctionDate = fixture.dates[1];
  const missed = fixture.dates[4];

  async function issue(chart, date) {
    const draft = await service.generate(chart, date);
    const record = await service.publish(
      chart,
      date,
      draft.id,
      approval(
        `fixture:publish:${chart}:${date}`,
        "Approved fictional edition",
      ),
    );
    heads.set(`${chart}:${date}`, record.editions[0].editionId);
    await showEdition(chart, date, names);
  }

  for (const [index, date] of fixture.dates.entries()) {
    for (const [slot, name] of recordings.entries()) {
      const result = await fixture.put(
        fixture.recordings[name],
        date,
        totals[index][slot],
        `initial:${date}:${name}`,
      );
      if (date === correctionDate && name === "amberSpotify")
        correctedDecision = result.decisionId;
    }
    if (date === baseline) {
      const draft = await service.generate(charts[0], date);
      console.log(
        `${date} first snapshots establish baselines. Ranked entries: ${draft.entries.length}.`,
      );
      continue;
    }
    if (date === missed) {
      for (const chart of charts) {
        const preview = await service.generate(chart, date);
        console.log(
          `\n${date} ${chart} private preview: ${preview.state}. One expected Spotify observation is missing.`,
        );
        try {
          await service.publish(
            chart,
            date,
            preview.id,
            approval(
              `fixture:blocked:${chart}`,
              "Attempt incomplete fixture publication",
            ),
          );
          throw new Error("An incomplete fixture was published.");
        } catch (error) {
          if (error.code !== "publication_blocked") throw error;
          console.log("  Publication blocked by launch coverage.");
        }
      }
      continue;
    }
    if (index === fixture.dates.length - 1) {
      const next = await service.generate(charts[0], date);
      console.log(
        `\n${date} after the gap: ${next.state}. The two-day Spotify change remains uncounted.`,
      );
      await fixture.put(
        fixture.recordings.birchSpotify,
        missed,
        930n,
        "late-birch",
      );
      console.log("Accepted fictional evidence for the missing boundary.");
      for (const chart of charts) await issue(chart, missed);
    }
    for (const chart of charts) await issue(chart, date);
  }

  await fixture.put(
    fixture.recordings.amberSpotify,
    correctionDate,
    1010n,
    "revised-amber",
    {
      expectedDecisionId: correctedDecision,
    },
  );
  console.log(
    "\nFictional Spotify correction: Amber Atlas closing count 1100 → 1010.",
  );
  for (const chart of charts) {
    const previous = heads.get(`${chart}:${correctionDate}`);
    const corrected = await service.correct(
      chart,
      correctionDate,
      approval(
        `fixture:correct:${chart}`,
        "Fictional evidence correction",
        previous,
      ),
    );
    const oldEdition = await store.transaction((tx) => tx.getEdition(previous));
    console.log(
      `  ${chart}: atomically switched ${corrected.editions.length} editions. Original edition retained: ${Boolean(oldEdition)}.`,
    );
    await showEdition(chart, correctionDate, names);
    await showEdition(chart, fixture.dates[2], names);
  }
} finally {
  await db.$disconnect();
}
