import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fictionalPilot } from "./fictional.mjs";

const dayMs = 86_400_000;
const toleranceMs = 30 * 60 * 1000;
const maxCount = 9_223_372_036_854_775_807n;
const maxRoster = 1000;
const maxInputBytes = 16 * 1024 * 1024;
const platformSources = {
  spotify: ["spotify-licensed-feed", "artist-tools", "approved-private-feed"],
  soundcloud: ["soundcloud-api", "approved-private-feed"],
};
const failedOutcomes = [
  "missing",
  "unavailable",
  "hidden",
  "permission-denied",
  "rate-limited",
  "temporary-failure",
  "stale",
  "invalid",
];
const slotFailures = [
  "rights-unavailable",
  "conflicting-readings",
  "series-mismatch",
  "window-mismatch",
  ...failedOutcomes.filter((status) => status !== "missing"),
  "missing",
];
const pairFailures = [
  "opening-unavailable",
  "closing-unavailable",
  "counter-regression",
];

function assert(condition, location, message) {
  if (!condition) throw new Error(`${location}: ${message}`);
}

function fields(value, allowed, location) {
  assert(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key)),
    location,
    "unexpected fields or invalid object",
  );
}

function ref(value, location) {
  assert(
    typeof value === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value),
    location,
    "use an opaque reference of up to 80 characters",
  );
  return value;
}

function chartDate(value, location) {
  assert(
    typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value),
    location,
    "expected UTC date",
  );
  const parsed = Date.parse(`${value}T00:00:00Z`);
  assert(
    Number.isFinite(parsed) && dateLabel(parsed) === value,
    location,
    "invalid calendar date",
  );
  return parsed;
}

function instant(value, location) {
  assert(
    typeof value === "string" &&
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{3})?Z$/.test(
        value,
      ),
    location,
    "expected UTC instant with seconds and optional milliseconds",
  );
  const normalized = value.includes(".") ? value : value.replace("Z", ".000Z");
  const parsed = Date.parse(value);
  assert(
    Number.isFinite(parsed) && new Date(parsed).toISOString() === normalized,
    location,
    "invalid calendar instant",
  );
  return parsed;
}

function dateLabel(epoch) {
  return new Date(epoch).toISOString().slice(0, 10);
}

function counter(value, location) {
  assert(
    typeof value === "string" && /^(?:0|[1-9][0-9]{0,18})$/.test(value),
    location,
    "counter must be a canonical decimal string",
  );
  const result = BigInt(value);
  assert(
    result <= maxCount,
    location,
    "counter exceeds PostgreSQL BIGINT range",
  );
  return result;
}

function rights(scope, location) {
  fields(
    scope,
    [
      "acquisitionRef",
      "retentionRef",
      "derivationRef",
      "publicationRef",
      "validFrom",
      "validUntil",
      "retainUntil",
      "revokedAt",
    ],
    location,
  );
  for (const key of [
    "acquisitionRef",
    "retentionRef",
    "derivationRef",
    "publicationRef",
  ]) {
    if (scope[key] !== null) ref(scope[key], `${location}.${key}`);
  }
  const from = instant(scope.validFrom, `${location}.validFrom`);
  const until = instant(scope.validUntil, `${location}.validUntil`);
  const retainUntil = instant(scope.retainUntil, `${location}.retainUntil`);
  const revokedAt =
    scope.revokedAt === null
      ? null
      : instant(scope.revokedAt, `${location}.revokedAt`);
  assert(
    from < until && retainUntil > from,
    location,
    "permission and retention windows must be ordered",
  );
  return { ...scope, from, until, retainUntil, revokedAt };
}

function readManifest(input) {
  fields(
    input,
    [
      "version",
      "dataset",
      "pilotRef",
      "ownerDecisionRef",
      "frozenAt",
      "firstChartDate",
      "lastChartDate",
      "minimumLowCountRecordings",
      "roster",
    ],
    "manifest",
  );
  assert(input.version === 1, "manifest.version", "expected version 1");
  assert(
    ["fictional", "authorized-offline"].includes(input.dataset),
    "manifest.dataset",
    "unknown dataset",
  );
  ref(input.pilotRef, "manifest.pilotRef");
  ref(input.ownerDecisionRef, "manifest.ownerDecisionRef");
  const first = chartDate(input.firstChartDate, "manifest.firstChartDate");
  const last = chartDate(input.lastChartDate, "manifest.lastChartDate");
  const frozen = instant(input.frozenAt, "manifest.frozenAt");
  assert(
    last - first === 13 * dayMs,
    "manifest",
    "exactly 14 consecutive chart dates are required",
  );
  assert(
    frozen <= first,
    "manifest.frozenAt",
    "freeze the roster no later than its first opening boundary",
  );
  assert(
    Array.isArray(input.roster) &&
      input.roster.length >= 1 &&
      input.roster.length <= maxRoster,
    "manifest.roster",
    "expected 1 to 1000 rows",
  );
  assert(
    Number.isInteger(input.minimumLowCountRecordings) &&
      input.minimumLowCountRecordings >= 1 &&
      input.minimumLowCountRecordings <= input.roster.length,
    "manifest.minimumLowCountRecordings",
    "set the approved low-count sample size",
  );

  const recordings = new Map();
  const contributions = new Map();
  for (const [index, item] of input.roster.entries()) {
    const loc = `manifest.roster[${index}]`;
    fields(
      item,
      [
        "recordingRef",
        "trackRef",
        "artistRef",
        "platform",
        "source",
        "sourceVersion",
        "series",
        "timeBasis",
        "cohort",
        "activeFrom",
        "activeUntil",
        "baselineDecisionRef",
        "rights",
      ],
      loc,
    );
    for (const key of [
      "recordingRef",
      "trackRef",
      "artistRef",
      "sourceVersion",
      "series",
    ]) {
      ref(item[key], `${loc}.${key}`);
    }
    assert(
      !recordings.has(item.recordingRef),
      loc,
      "recording appears more than once",
    );
    assert(
      Object.hasOwn(platformSources, item.platform),
      loc,
      "unknown platform",
    );
    const sources =
      input.dataset === "fictional"
        ? ["fixture"]
        : platformSources[item.platform];
    assert(
      sources.includes(item.source),
      loc,
      "source is incompatible with platform or dataset",
    );
    assert(
      ["observed", "source-reported"].includes(item.timeBasis),
      loc,
      "choose one approved time basis",
    );
    assert(
      ["below-1000", "comparison"].includes(item.cohort),
      loc,
      "unknown count cohort",
    );
    const from = chartDate(item.activeFrom, `${loc}.activeFrom`);
    const until = chartDate(item.activeUntil, `${loc}.activeUntil`);
    assert(
      from < until && from <= last && until > first,
      loc,
      "active range must overlap the pilot",
    );
    if (item.baselineDecisionRef !== null) {
      ref(item.baselineDecisionRef, `${loc}.baselineDecisionRef`);
      assert(
        from >= first,
        loc,
        "a pilot baseline must occur on its effective start date",
      );
    }
    const slot = `${item.trackRef}:${item.platform}`;
    const intervals = contributions.get(slot) ?? [];
    assert(
      !intervals.some((range) => range.from < until && from < range.until),
      loc,
      "overlapping recording assignments for one track and platform",
    );
    intervals.push({ from, until });
    contributions.set(slot, intervals);
    recordings.set(item.recordingRef, {
      ...item,
      from,
      until,
      rights: rights(item.rights, `${loc}.rights`),
    });
  }
  return { first, last, recordings };
}

function canRetain(recording, assessedAt) {
  const scope = recording.rights;
  return (
    scope.acquisitionRef !== null &&
    scope.retentionRef !== null &&
    assessedAt < scope.retainUntil &&
    (scope.revokedAt === null || assessedAt < scope.revokedAt)
  );
}

function eligibleReading(recording, reading, retained) {
  if (!retained) return "rights-unavailable";
  if (reading.status !== "exact") return reading.status;
  if (
    reading.series !== recording.series ||
    reading.sourceVersion !== recording.sourceVersion
  ) {
    return "series-mismatch";
  }
  const scope = recording.rights;
  if (reading.effective < scope.from || reading.observed >= scope.until)
    return "rights-unavailable";
  if (
    reading.effective < reading.boundary ||
    reading.effective >= reading.boundary + toleranceMs ||
    reading.observed < reading.effective ||
    (recording.timeBasis === "observed" &&
      reading.observed !== reading.effective)
  )
    return "window-mismatch";
  return "exact";
}

function readEvidence(input, manifest, roster, now) {
  fields(input, ["version", "pilotRef", "asOf", "readings"], "evidence");
  assert(
    input.version === 1 && input.pilotRef === manifest.pilotRef,
    "evidence",
    "version or pilot reference mismatch",
  );
  const asOf = instant(input.asOf, "evidence.asOf");
  assert(
    asOf >= roster.last + dayMs + toleranceMs,
    "evidence.asOf",
    "the final evidence window must be closed",
  );
  assert(
    now === null || (Number.isFinite(now) && now >= asOf),
    "evidence.asOf",
    "assessment time is in the future",
  );
  const assessedAt = now ?? asOf;
  assert(
    Array.isArray(input.readings) &&
      input.readings.length <= maxRoster * 15 * 10,
    "evidence.readings",
    "invalid reading array or too many attempts",
  );
  const slots = new Map();
  const outcomes = new Map();
  let duplicateAttempts = 0;
  let lateSourceReports = 0;

  for (const [index, item] of input.readings.entries()) {
    const loc = `evidence.readings[${index}]`;
    fields(
      item,
      [
        "recordingRef",
        "boundaryDate",
        "status",
        "effectiveAt",
        "observedAt",
        "count",
        "series",
        "sourceVersion",
        "evidenceRef",
      ],
      loc,
    );
    const recording = roster.recordings.get(item.recordingRef);
    assert(recording, loc, "unknown recording reference");
    const boundary = chartDate(item.boundaryDate, `${loc}.boundaryDate`);
    const start =
      recording.from + (recording.baselineDecisionRef === null ? 0 : dayMs);
    assert(
      boundary >= Math.max(start, roster.first) &&
        boundary <= Math.min(recording.until, roster.last + dayMs),
      loc,
      "boundary is outside the expected roster",
    );
    assert(
      item.status === "exact" || failedOutcomes.includes(item.status),
      loc,
      "unknown outcome",
    );
    const observed = instant(item.observedAt, `${loc}.observedAt`);
    assert(
      observed >= boundary && observed <= asOf,
      loc,
      "observation time is outside the evidence interval",
    );

    let exact = null;
    if (item.status === "exact") {
      const effective = instant(item.effectiveAt, `${loc}.effectiveAt`);
      for (const key of ["series", "sourceVersion", "evidenceRef"])
        ref(item[key], `${loc}.${key}`);
      exact = {
        count: counter(item.count, `${loc}.count`),
        effective,
        observed,
        boundary,
        series: item.series,
        sourceVersion: item.sourceVersion,
      };
    } else {
      assert(
        [
          "effectiveAt",
          "count",
          "series",
          "sourceVersion",
          "evidenceRef",
        ].every((key) => !Object.hasOwn(item, key)),
        loc,
        "failed attempts cannot contain counter evidence",
      );
    }
    const key = `${item.recordingRef}:${boundary}`;
    const candidates = slots.get(key) ?? new Map();
    const fingerprint = JSON.stringify([
      item.status,
      item.observedAt,
      item.effectiveAt,
      item.count,
      item.series,
      item.sourceVersion,
      item.evidenceRef,
    ]);
    assert(
      candidates.size < 10 || candidates.has(fingerprint),
      loc,
      "too many distinct attempts at one boundary",
    );
    if (candidates.has(fingerprint)) {
      duplicateAttempts++;
      continue;
    }
    const status = eligibleReading(
      recording,
      { status: item.status, ...exact },
      canRetain(recording, assessedAt),
    );
    if (status === "exact" && observed >= boundary + toleranceMs)
      lateSourceReports++;
    candidates.set(fingerprint, {
      status,
      count: status === "exact" ? exact.count : null,
    });
    slots.set(key, candidates);
    outcomes.set(status, (outcomes.get(status) ?? 0) + 1);
  }
  return {
    asOf,
    assessedAt,
    slots,
    outcomes,
    duplicateAttempts,
    lateSourceReports,
  };
}

function classifySlot(recording, boundary, evidence) {
  if (!canRetain(recording, evidence.assessedAt))
    return { status: "rights-unavailable" };
  const key = `${recording.recordingRef}:${boundary}`;
  const attempts = [...(evidence.slots.get(key)?.values() ?? [])];
  const usable = attempts.filter((attempt) => attempt.status === "exact");
  if (usable.length === 1) return usable[0];
  if (usable.length > 1) return { status: "conflicting-readings" };
  return {
    status:
      slotFailures.find((status) =>
        attempts.some((attempt) => attempt.status === status),
      ) ?? "missing",
  };
}

function summary() {
  return {
    expectedComparisons: 0,
    baselineTransitions: 0,
    baselineReadings: 0,
    verifiedPairs: 0,
    verifiedZeroGains: 0,
    failures: Object.fromEntries(
      [...pairFailures, ...slotFailures].map((status) => [status, 0]),
    ),
  };
}

function addComparison(group, opening, closing, baseline) {
  if (baseline) {
    group.baselineTransitions++;
    if (closing.status === "exact") group.baselineReadings++;
    else group.failures[closing.status]++;
    return;
  }
  group.expectedComparisons++;
  if (opening.status !== "exact" || closing.status !== "exact") {
    for (const [side, slot] of [
      ["opening", opening],
      ["closing", closing],
    ]) {
      if (slot.status !== "exact") {
        group.failures[`${side}-unavailable`]++;
        group.failures[slot.status]++;
      }
    }
    return;
  }
  if (closing.count < opening.count) {
    group.failures["counter-regression"]++;
    return;
  }
  group.verifiedPairs++;
  if (closing.count === opening.count) group.verifiedZeroGains++;
}

function addGroup(group, key) {
  if (!group.has(key)) group.set(key, summary());
  return group.get(key);
}

function sortedObject(items) {
  return Object.fromEntries(
    [...items.keys()].sort().map((key) => [key, items.get(key)]),
  );
}

export function evaluatePilot(manifest, input, { now = null } = {}) {
  const roster = readManifest(manifest);
  const evidence = readEvidence(input, manifest, roster, now);
  const totals = summary();
  const days = new Map();
  const cohorts = new Map();
  const byPlatform = new Map();
  const bySource = new Map();
  const byArtist = new Map();
  let under1000 = 0;
  let verifiedUnder1000 = 0;
  let confirmedUnder1000 = 0;
  let rightsGaps = 0;
  for (const recording of roster.recordings.values()) {
    const first = Math.max(roster.first, recording.from);
    const until = Math.min(roster.last + dayMs, recording.until);
    const cohort = addGroup(cohorts, recording.cohort);
    const platform = addGroup(byPlatform, recording.platform);
    const source = addGroup(bySource, recording.source);
    const artist = addGroup(byArtist, recording.artistRef);
    const group = summary();
    const baseline = recording.baselineDecisionRef !== null;
    const start = classifySlot(
      recording,
      first + (baseline ? dayMs : 0),
      evidence,
    );
    const belowThreshold = start.status === "exact" && start.count < 1000n;

    for (let date = first; date < until; date += dayMs) {
      const isBaseline = baseline && date === first;
      const opening = isBaseline
        ? null
        : classifySlot(recording, date, evidence);
      const closing = classifySlot(recording, date + dayMs, evidence);
      const day = addGroup(days, dateLabel(date));
      for (const summary of [
        group,
        totals,
        day,
        cohort,
        platform,
        source,
        artist,
      ]) {
        addComparison(summary, opening, closing, isBaseline);
      }
    }
    if (recording.cohort === "below-1000") {
      under1000++;
      if (belowThreshold) verifiedUnder1000++;
      if (
        belowThreshold &&
        group.expectedComparisons === 14 &&
        group.verifiedPairs === 14
      ) {
        confirmedUnder1000++;
      }
    }
    const scope = recording.rights;
    if (
      !canRetain(recording, evidence.assessedAt) ||
      !scope.derivationRef ||
      !scope.publicationRef ||
      scope.from > evidence.assessedAt ||
      scope.until <= evidence.assessedAt
    )
      rightsGaps++;
  }
  for (let date = roster.first; date <= roster.last; date += dayMs)
    addGroup(days, dateLabel(date));
  const blockers = [];
  if (
    totals.verifiedPairs !== totals.expectedComparisons ||
    totals.baselineReadings !== totals.baselineTransitions ||
    [...days.values()].some((day) => day.expectedComparisons === 0)
  )
    blockers.push("coverage-incomplete");
  if (confirmedUnder1000 < manifest.minimumLowCountRecordings)
    blockers.push("low-count-sample-incomplete");
  if (rightsGaps)
    blockers.push("current-derivation-or-publication-rights-incomplete");
  const recommendation =
    manifest.dataset === "fictional"
      ? "fictional-rehearsal"
      : blockers.length
        ? "review-required"
        : "ready-for-owner-review";

  return {
    version: 1,
    dataset: manifest.dataset,
    asOf: new Date(evidence.asOf).toISOString(),
    assessedAt: new Date(evidence.assessedAt).toISOString(),
    chartDates: {
      first: manifest.firstChartDate,
      last: manifest.lastChartDate,
      count: 14,
    },
    recommendation,
    blockers,
    rightsGaps,
    lowCountSample: {
      required: manifest.minimumLowCountRecordings,
      declared: under1000,
      verifiedBelow1000AtStart: verifiedUnder1000,
      verifiedForAll14Days: confirmedUnder1000,
    },
    totals,
    attempts: {
      statuses: sortedObject(evidence.outcomes),
      duplicateAttempts: evidence.duplicateAttempts,
      lateSourceReports: evidence.lateSourceReports,
    },
    days: sortedObject(days),
    byPlatform: sortedObject(byPlatform),
    bySource: sortedObject(bySource),
    byCohort: sortedObject(cohorts),
    byArtist: sortedObject(byArtist),
  };
}

async function readJson(path, label) {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => {
    throw new Error(`${label}: cannot open local file`);
  });
  try {
    const info = await handle.stat();
    assert(
      info.isFile() && info.size > 0 && info.size <= maxInputBytes,
      label,
      "expected a regular file up to 16 MiB",
    );
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        length,
        bytes.length - length,
        length,
      );
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    assert(length === info.size, label, "file size changed during evaluation");
    try {
      return JSON.parse(bytes.toString("utf8", 0, length));
    } catch {
      throw new Error(`${label}: invalid JSON`);
    }
  } finally {
    await handle.close();
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === "demo") {
    const { manifest, evidence } = fictionalPilot();
    console.log(JSON.stringify(evaluatePilot(manifest, evidence), null, 2));
    return;
  }
  assert(
    args.length === 4 && args[0] === "evaluate",
    "usage",
    "coverage.mjs demo | evaluate manifest.json evidence.json private-report.json",
  );
  const manifest = await readJson(args[1], "manifest");
  const evidence = await readJson(args[2], "evidence");
  const report = evaluatePilot(manifest, evidence, {
    now: manifest?.dataset === "authorized-offline" ? Date.now() : null,
  });
  await writeFile(args[3], `${JSON.stringify(report, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  }).catch(() => {
    throw new Error("report: cannot create new private file");
  });
  console.log("Created private coverage report.");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
