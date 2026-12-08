import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { evaluatePilot } from "./coverage.mjs";
import { fictionalPilot } from "./fictional.mjs";

test("14 days use 15 distinct boundaries, retain measured zero and withhold both sides of a gap", () => {
  const { manifest, evidence } = fictionalPilot();
  const report = evaluatePilot(manifest, evidence);
  assert.equal(report.recommendation, "fictional-rehearsal");
  assert.deepEqual(report.chartDates, {
    first: "2026-10-01",
    last: "2026-10-14",
    count: 14,
  });
  assert.equal(Object.keys(report.days).length, 14);
  assert.equal(report.totals.expectedComparisons, 48);
  assert.equal(report.totals.verifiedPairs, 46);
  assert.equal(report.totals.verifiedZeroGains, 1);
  assert.equal(report.totals.baselineTransitions, 1);
  assert.equal(report.totals.baselineReadings, 1);
  assert.equal(report.days["2026-10-05"].failures["closing-unavailable"], 1);
  assert.equal(report.days["2026-10-06"].failures["opening-unavailable"], 1);
  assert.equal(report.attempts.duplicateAttempts, 1);
  assert.equal(report.attempts.lateSourceReports, 1);
  assert.equal(report.attempts.statuses["rate-limited"], 1);
  assert.deepEqual(report.lowCountSample, {
    required: 2,
    declared: 2,
    verifiedBelow1000AtStart: 2,
    verifiedForAll14Days: 2,
  });
  assert.deepEqual(report.blockers, ["coverage-incomplete"]);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(
    serialized,
    /9007199254740993|fictional-evidence|fictional-collection|stream-1/,
  );
  evidence.readings.reverse();
  manifest.roster.reverse();
  assert.deepEqual(evaluatePilot(manifest, evidence), report);
});

test("distinct exact attempts conflict and a regression never becomes a zero gain", () => {
  const { manifest, evidence } = fictionalPilot();
  evidence.readings.push({
    ...evidence.readings[2],
    evidenceRef: "competing-proof",
    count: "20",
  });
  const next = evidence.readings.find(
    (item) =>
      item.recordingRef === "stream-2" && item.boundaryDate === "2026-10-09",
  );
  next.count = "10";
  const report = evaluatePilot(manifest, evidence);
  assert.equal(report.days["2026-10-02"].failures["conflicting-readings"], 1);
  assert.equal(report.days["2026-10-03"].failures["conflicting-readings"], 1);
  assert.equal(report.days["2026-10-08"].failures["counter-regression"], 1);
  assert.ok(report.totals.verifiedPairs < 46);
});

test("an observation at exactly 30 minutes and changes of series are unavailable", () => {
  const { manifest, evidence } = fictionalPilot();
  evidence.readings[1].effectiveAt = "2026-10-02T00:30:00Z";
  evidence.readings[1].observedAt = "2026-10-02T00:30:00Z";
  evidence.readings[2].series = "different-counter";
  const report = evaluatePilot(manifest, evidence);
  assert.equal(report.days["2026-10-01"].failures["window-mismatch"], 1);
  assert.equal(report.days["2026-10-02"].failures["series-mismatch"], 1);
  assert.equal(report.lowCountSample.verifiedForAll14Days, 1);
});

test("acquisition and retention evidence can be measured with derivation or display rights withheld", () => {
  const { manifest, evidence } = fictionalPilot();
  manifest.roster[0].rights.derivationRef = null;
  manifest.roster[1].rights.publicationRef = null;
  const report = evaluatePilot(manifest, evidence);
  assert.equal(report.totals.verifiedPairs, 46);
  assert.equal(report.rightsGaps, 2);
  assert.ok(
    report.blockers.includes(
      "current-derivation-or-publication-rights-incomplete",
    ),
  );
  manifest.roster[0].rights.revokedAt = evidence.asOf;
  const revoked = evaluatePilot(manifest, evidence);
  assert.equal(revoked.totals.verifiedPairs, 32);
  assert.ok(revoked.totals.failures["rights-unavailable"] > 0);
});

test("cli validation rejects malformed counts, statuses, overlaps and evidence outside the roster", () => {
  for (const invalid of [-1, 0, "00", "1e2", "9223372036854775808"]) {
    const { manifest, evidence } = fictionalPilot();
    evidence.readings[0].count = invalid;
    assert.throws(() => evaluatePilot(manifest, evidence), /counter/);
  }
  const { manifest, evidence } = fictionalPilot();
  const unknown = {
    ...evidence,
    readings: [{ ...evidence.readings[0], boundaryDate: "2026-09-30" }],
  };
  assert.throws(
    () => evaluatePilot(manifest, unknown),
    /outside the expected roster/,
  );
  const failed = {
    ...evidence,
    readings: [{ ...evidence.readings[0], status: "missing" }],
  };
  assert.throws(
    () => evaluatePilot(manifest, failed),
    /cannot contain counter evidence/,
  );
  const overlap = {
    ...manifest,
    roster: [
      ...manifest.roster,
      { ...manifest.roster[0], recordingRef: "new-recording" },
    ],
  };
  assert.throws(
    () => evaluatePilot(overlap, evidence),
    /overlapping recording assignments/,
  );
  assert.throws(
    () => evaluatePilot({ ...manifest, lastChartDate: "2026-10-15" }, evidence),
    /exactly 14/,
  );
});

test("authorized assessment requires all coverage, low-count support and current grant scope", () => {
  const { manifest, evidence } = fictionalPilot();
  manifest.dataset = "authorized-offline";
  for (const item of manifest.roster) item.source = "approved-private-feed";
  evidence.readings.push({
    ...evidence.readings.find(
      (item) =>
        item.recordingRef === "stream-3" && item.boundaryDate === "2026-10-05",
    ),
    observedAt: "2026-10-06T00:05:00Z",
    effectiveAt: "2026-10-06T00:05:00Z",
    boundaryDate: "2026-10-06",
    count: "9007199254740998",
    evidenceRef: "fictional-restored-gap",
  });
  const report = evaluatePilot(manifest, evidence, {
    now: Date.parse("2026-10-16T00:05:00Z"),
  });
  assert.equal(report.recommendation, "ready-for-owner-review");
  assert.deepEqual(report.blockers, []);
  const expired = evaluatePilot(manifest, evidence, {
    now: Date.parse("2026-12-01T00:00:00Z"),
  });
  assert.equal(expired.recommendation, "review-required");
  assert.equal(expired.totals.verifiedPairs, 0);
  manifest.roster[0].source = "spotify-web-api";
  assert.throws(
    () => evaluatePilot(manifest, evidence),
    /incompatible with platform or dataset/,
  );
});

test("CLI demo is offline and evaluated reports are private and exclusive", async (t) => {
  const cli = fileURLToPath(new URL("./coverage.mjs", import.meta.url));
  const demo = JSON.parse(
    execFileSync(process.execPath, [cli, "demo"], { encoding: "utf8" }),
  );
  assert.equal(demo.recommendation, "fictional-rehearsal");
  const directory = await mkdtemp(join(tmpdir(), "endercharts-pilot-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const manifestPath = join(directory, "manifest.json");
  const evidencePath = join(directory, "evidence.json");
  const reportPath = join(directory, "coverage.json");
  const { manifest, evidence } = fictionalPilot();
  await writeFile(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
  await writeFile(evidencePath, JSON.stringify(evidence), { mode: 0o600 });
  const args = [cli, "evaluate", manifestPath, evidencePath, reportPath];
  assert.equal(
    execFileSync(process.execPath, args, { encoding: "utf8" }),
    "Created private coverage report.\n",
  );
  assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")), demo);
  assert.equal((await stat(reportPath)).mode & 0o777, 0o600);
  assert.throws(
    () => execFileSync(process.execPath, args, { stdio: "pipe" }),
    /cannot create new private file/,
  );
});
