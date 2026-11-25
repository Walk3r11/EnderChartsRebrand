import { describe, expect, it } from "vitest";
import {
  calculateDaily,
  calculateHistory,
  rankChart,
  type HistoricalEdition,
  type Platform,
  type ProvisionalCoveragePolicy,
  type RecordingInput,
  type TrackInput,
} from "../src/index.js";

const baseline = "2026-06-01";
const current = "2026-06-09";
const maxPgBigInt = 9_223_372_036_854_775_807n;

function day(offset: number): string {
  return new Date(Date.parse(baseline) + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function recording(
  platform: Platform,
  id: string,
  previous: bigint | null,
  currentCount: bigint | null,
  options: { baseline?: boolean; currentSeries?: string } = {},
): RecordingInput {
  return {
    id,
    platform,
    baseline: options.baseline ?? false,
    previous:
      previous === null
        ? null
        : { id: id + "-before", count: previous, series: "registered" },
    current:
      currentCount === null
        ? null
        : {
            id: id + "-closing",
            count: currentCount,
            series: options.currentSeries ?? "registered",
          },
  };
}

function song(
  id: string,
  previous: bigint | null,
  currentCount: bigint | null,
  family: string | null = null,
): TrackInput {
  return {
    id,
    releaseFamilyId: family,
    recordings: [
      recording("spotify", id + "-recording", previous, currentCount),
    ],
  };
}

function historyEdition(
  date: string,
  subjectIds: string[],
  status: HistoricalEdition["status"] = "finalized",
): HistoricalEdition {
  return {
    chart: "ender-hot-100",
    date,
    status,
    entries: subjectIds.map((subjectId, index) => ({
      subjectId,
      rank: index + 1,
    })),
  };
}

const threshold = {
  recordingsBasisPoints: 5_000,
  tracksBasisPoints: 5_000,
  releasesBasisPoints: 5_000,
  priorRankAtMost: 1,
  sevenDayStreamsAtLeast: 100n,
} satisfies ProvisionalCoveragePolicy;

describe("recording and canonical-track metrics", () => {
  it("retains the first lifetime snapshot without ranking it", () => {
    const daily = calculateDaily({
      date: baseline,
      tracks: [
        {
          id: "amber",
          releaseFamilyId: "full-length",
          recordings: [
            recording("spotify", "amber-s", null, 1_000n, { baseline: true }),
          ],
        },
      ],
    });
    expect(daily.tracks.get("amber")).toMatchObject({
      combined: null,
      spotify: null,
      status: "baseline",
      lifetime: { spotify: 1_000n, combined: 1_000n },
    });
    expect(daily.releases.get("full-length")?.status).toBe("baseline");
    expect(daily.coverage).toEqual({
      recordings: { expected: 0, verified: 0, missing: [] },
      tracks: { expected: 0, verified: 0, missing: [] },
      releases: { expected: 0, verified: 0, missing: [] },
    });
    expect(rankChart({ chart: "ender-hot-100", daily }).entries).toEqual([]);
  });

  it("ranks the Spotify and SoundCloud differences once each with equal weight", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [
        {
          id: "amber",
          releaseFamilyId: null,
          recordings: [
            recording("spotify", "amber-s", 1_000n, 1_100n),
            recording("soundcloud", "amber-c", 500n, 550n),
          ],
        },
      ],
    });
    const [entry] = rankChart({ chart: "ender-hot-100", daily }).entries;
    expect(entry).toMatchObject({
      subjectId: "amber",
      spotify: 100n,
      soundcloud: 50n,
      combined: 150n,
      lifetime: { spotify: 1_100n, soundcloud: 550n, combined: 1_650n },
      gained: { spotify: 100n, soundcloud: 50n, combined: 150n },
    });
  });

  it("includes a complete single-platform release and excludes a healthy verified zero", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [song("bright", 200n, 210n), song("quiet", 81n, 81n)],
    });
    expect(daily.tracks.get("quiet")).toMatchObject({
      combined: 0n,
      status: "verified",
    });
    expect(daily.coverage.tracks).toEqual({
      expected: 2,
      verified: 2,
      missing: [],
    });
    expect(rankChart({ chart: "ender-hot-100", daily }).entries).toMatchObject([
      { subjectId: "bright", spotify: 10n, soundcloud: null, combined: 10n },
    ]);
  });

  it("keeps verified platform components when a required platform is missing", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [
        {
          id: "amber",
          releaseFamilyId: "full-length",
          recordings: [
            recording("spotify", "amber-s", 1_000n, 1_100n),
            recording("soundcloud", "amber-c", 500n, null),
          ],
        },
      ],
    });
    expect(daily.tracks.get("amber")).toMatchObject({
      spotify: 100n,
      soundcloud: null,
      combined: null,
      status: "incomplete",
    });
    expect(daily.releases.get("full-length")?.combined).toBeNull();
    expect(daily.coverage.recordings).toMatchObject({
      expected: 2,
      verified: 1,
      missing: [{ id: "amber-c", reasons: ["missing-current"] }],
    });
    expect(rankChart({ chart: "ender-hot-100", daily })).toMatchObject({
      status: "incomplete",
      entries: [],
    });
  });

  it("treats skipped recording dates as gaps and resumes only on the next adjacent pair", () => {
    const skipped = calculateDaily({
      date: day(1),
      tracks: [song("echo", 10n, null)],
    });
    const afterGap = calculateDaily({
      date: day(2),
      tracks: [song("echo", null, 30n)],
    });
    const resumed = calculateDaily({
      date: day(3),
      tracks: [song("echo", 30n, 34n)],
    });
    expect(skipped.tracks.get("echo")).toMatchObject({
      combined: null,
      reasons: ["missing-current"],
    });
    expect(afterGap.tracks.get("echo")).toMatchObject({
      combined: null,
      reasons: ["missing-previous"],
    });
    expect(resumed.tracks.get("echo")).toMatchObject({
      combined: 4n,
      status: "verified",
    });
    expect(
      calculateHistory({
        chart: "ender-hot-100",
        subjectId: "echo",
        throughDate: day(3),
        dailyHistory: [resumed, skipped, afterGap],
      }),
    ).toMatchObject({
      lifetimeDate: day(3),
      lifetime: { combined: 34n },
      gained: { combined: 4n },
      coverage: { calendarDays: 3, availableDays: 3, combinedVerifiedDays: 1 },
    });
  });

  it("retains both evidence IDs for a negative delta and blocks promotion", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [song("echo", 100n, 90n)],
    });
    expect(daily.tracks.get("echo")).toMatchObject({
      status: "anomaly",
      combined: null,
      recordings: [
        {
          signedDelta: -10n,
          previousObservationId: "echo-recording-before",
          currentObservationId: "echo-recording-closing",
          reasons: ["negative-delta"],
        },
      ],
    });
    expect(
      rankChart({
        chart: "ender-hot-100",
        daily,
        provisionalPolicy: threshold,
      }),
    ).toMatchObject({
      status: "incomplete",
      coverage: {
        blockingAnomalies: expect.arrayContaining([
          { id: "echo", reasons: ["negative-delta"] },
        ]),
      },
    });
  });

  it("accepts the replayed calculation when corrected source evidence restores monotonicity", () => {
    const raw = recording("spotify", "echo-s", 100n, 90n);
    const corrected: RecordingInput = {
      ...raw,
      current: {
        id: "echo-s-reviewed-revision",
        count: 109n,
        series: "registered",
      },
    };
    const formula = (rec: RecordingInput) =>
      calculateDaily({
        date: day(1),
        tracks: [{ id: "echo", releaseFamilyId: null, recordings: [rec] }],
      }).tracks.get("echo");
    expect(formula(raw)?.recordings[0]?.signedDelta).toBe(-10n);
    expect(formula(corrected)).toMatchObject({
      combined: 9n,
      recordings: [
        { signedDelta: 9n, currentObservationId: "echo-s-reviewed-revision" },
      ],
    });
  });

  it("blocks incompatible series and duplicate recording assignments", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [
        {
          id: "echo",
          releaseFamilyId: null,
          recordings: [
            recording("spotify", "echo-s", 90n, 100n, {
              currentSeries: "new-scope",
            }),
          ],
        },
      ],
    });
    expect(daily.tracks.get("echo")).toMatchObject({
      combined: null,
      status: "incomplete",
      reasons: ["incompatible-series"],
    });
    const duplicate = { ...song("echo", 1n, 2n), id: "alias" };
    expect(() =>
      calculateDaily({
        date: day(1),
        tracks: [song("echo", 1n, 2n), duplicate],
      }),
    ).toThrow(/distinct recording/);
  });

  it("preserves precision above Number.MAX_SAFE_INTEGER and quarantines combined overflow", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [
        song("exact", 9_007_199_254_740_993n, 9_007_199_254_740_997n),
        {
          id: "overflow",
          releaseFamilyId: null,
          recordings: [
            recording("spotify", "max-s", 0n, maxPgBigInt),
            recording("soundcloud", "max-c", 0n, 1n),
          ],
        },
      ],
    });
    expect(daily.tracks.get("exact")?.combined).toBe(4n);
    expect(daily.tracks.get("overflow")).toMatchObject({
      spotify: maxPgBigInt,
      soundcloud: 1n,
      combined: null,
      status: "anomaly",
      lifetimeOverflow: ["combined"],
      reasons: ["stream-count-overflow"],
    });
  });

  it("requires a real ISO calendar date and rejects invalid raw measurements", () => {
    expect(() => calculateDaily({ date: "2026-02-29", tracks: [] })).toThrow(
      /calendar date/,
    );
    const daily = calculateDaily({
      date: day(1),
      tracks: [song("echo", 0n, maxPgBigInt + 1n)],
    });
    expect(daily.tracks.get("echo")).toMatchObject({
      status: "anomaly",
      combined: null,
      reasons: ["invalid-observation"],
    });
  });
});

describe("release attribution", () => {
  it("aggregates distinct canonical tracks in their primary family only", () => {
    const first = calculateDaily({
      date: day(1),
      tracks: [
        song("echo", 100n, 110n, "debut-family"),
        song("remix", 1n, 4n, "debut-family"),
      ],
      unresolvedReleaseAssignments: [
        { trackId: "echo", familyId: "rerelease-listing" },
        { trackId: "echo", familyId: "rerelease-listing" },
      ],
    });
    const changed = calculateDaily({
      date: day(2),
      tracks: [
        song("echo", 110n, 130n, "second-family"),
        song("remix", 4n, 9n, "debut-family"),
      ],
    });
    expect(first.releases.get("debut-family")).toMatchObject({
      combined: 13n,
      trackIds: ["echo", "remix"],
    });
    expect(first.releases.has("rerelease-listing")).toBe(false);
    expect(changed.releases.get("debut-family")?.combined).toBe(5n);
    expect(changed.releases.get("second-family")?.combined).toBe(20n);
    expect(
      calculateHistory({
        chart: "ender-200",
        subjectId: "debut-family",
        throughDate: day(2),
        dailyHistory: [first, changed],
      }).gained.combined,
    ).toBe(18n);
  });

  it("keeps an unresolved family incomplete and deduplicates repeated listings", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [song("unassigned", 1n, 4n)],
      unresolvedReleaseAssignments: [
        { trackId: "unassigned", familyId: "family" },
        { trackId: "unassigned", familyId: "family" },
      ],
    });
    expect(daily.releases.get("family")).toMatchObject({
      status: "incomplete",
      combined: null,
      trackIds: ["unassigned"],
      reasons: ["unresolved-release-attribution"],
    });
    expect(daily.coverage.releases).toMatchObject({ expected: 1, verified: 0 });
    expect(rankChart({ chart: "ender-200", daily }).status).toBe("incomplete");
    expect(rankChart({ chart: "ender-hot-100", daily }).status).toBe(
      "finalizable",
    );
  });

  it("omits intentional baseline members from a release's ranked streams", () => {
    const daily = calculateDaily({
      date: day(1),
      tracks: [
        song("existing", 100n, 104n, "family"),
        {
          id: "new",
          releaseFamilyId: "family",
          recordings: [
            recording("spotify", "new-s", null, 500n, { baseline: true }),
          ],
        },
      ],
    });
    expect(daily.releases.get("family")).toMatchObject({
      combined: 4n,
      lifetime: { combined: 604n },
      trackIds: ["existing", "new"],
    });
  });

  it("credits eligible constituents even when a track misses the Hot 100", () => {
    const tracks = Array.from({ length: 205 }, (_, index) => {
      const id = String(index).padStart(3, "0");
      return song("track-" + id, 0n, BigInt(index + 1), "family-" + id);
    });
    const daily = calculateDaily({ date: day(1), tracks });
    const hot = rankChart({ chart: "ender-hot-100", daily });
    const ender = rankChart({ chart: "ender-200", daily });
    expect(hot.entries).toHaveLength(100);
    expect(ender.entries).toHaveLength(200);
    expect(hot.entries.at(-1)?.subjectId).toBe("track-105");
    expect(ender.entries.at(-1)?.subjectId).toBe("family-005");
    expect(
      ender.entries.find(({ subjectId }) => subjectId === "family-006")
        ?.combined,
    ).toBe(7n);
  });
});

describe("ranking and historical statistics", () => {
  it("orders streams first, then authoritative rank, seven dates, and bytewise stable ID", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [song("score-first", 1n, 3n), song("score-second", 1n, 2n)],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [
        song("zzz", 1n, 11n),
        song("AAA", 1n, 11n),
        song("top-streams", 1n, 12n),
        song("score-second", 1n, 11n),
        song("score-first", 1n, 11n),
        song("had-rank", 1n, 11n),
      ],
    });
    const editions = [
      historyEdition(day(5), ["had-rank"]),
      historyEdition(day(7), ["AAA"], "provisional"),
    ];
    expect(
      rankChart({
        chart: "ender-hot-100",
        daily,
        dailyHistory,
        editions,
      }).entries.map(({ subjectId }) => subjectId),
    ).toEqual([
      "top-streams",
      "had-rank",
      "score-first",
      "score-second",
      "AAA",
      "zzz",
    ]);
  });

  it("prefers a complete seven-day zero over an incomplete positive partial window", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [
          song("z-complete", 3n, 3n),
          song("a-partial", 0n, index === 3 ? null : 100n),
        ],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [song("a-partial", 5n, 6n), song("z-complete", 0n, 1n)],
    });
    expect(
      rankChart({ chart: "ender-hot-100", daily, dailyHistory }).entries,
    ).toMatchObject([
      { subjectId: "z-complete", sevenDayStreams: 0n },
      { subjectId: "a-partial", sevenDayStreams: null },
    ]);
  });

  it("rejects a seven-day comparison following a recording-scope switch", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [song("switch", 1n, 9n)],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [
        {
          id: "switch",
          releaseFamilyId: null,
          recordings: [recording("spotify", "replacement", 10n, 11n)],
        },
      ],
    });
    expect(
      rankChart({ chart: "ender-hot-100", daily, dailyHistory }).entries[0]
        ?.sevenDayStreams,
    ).toBeNull();
    expect(
      rankChart({ chart: "ender-hot-100", daily, dailyHistory }).entries[0]
        ?.gained.combined,
    ).toBe(57n);
  });

  it("uses authoritative editions to derive position change, peak, and re-entry over gaps", () => {
    const editions = [
      historyEdition(day(0), ["comet", "birch"]),
      historyEdition(day(3), ["birch"], "corrected"),
      historyEdition(day(7), ["comet"], "provisional"),
    ];
    const daily = calculateDaily({
      date: current,
      tracks: [
        song("birch", 4n, 9n),
        song("comet", 8n, 17n),
        song("amber", 3n, 7n),
      ],
    });
    const result = rankChart({ chart: "ender-hot-100", daily, editions });
    expect(result.previousEditionDate).toBe(day(3));
    expect(result.entries).toMatchObject([
      {
        subjectId: "comet",
        rank: 1,
        previousRank: null,
        peakRank: 1,
        daysOnChart: 2,
        daysAtNumberOne: 2,
        reentry: true,
        debut: false,
      },
      {
        subjectId: "birch",
        rank: 2,
        previousRank: 1,
        previousRankDate: day(3),
        rankChange: -1,
        peakRank: 1,
        daysOnChart: 3,
        daysAtNumberOne: 1,
      },
      {
        subjectId: "amber",
        rank: 3,
        previousRank: null,
        peakRank: 3,
        daysOnChart: 1,
        debut: true,
      },
    ]);
  });

  it("is deterministic under input permutation, including at the ranking cutoff", () => {
    const tracks = Array.from({ length: 101 }, (_, i) =>
      song(String(i).padStart(3, "0"), 1n, 2n),
    );
    const first = rankChart({
      chart: "ender-hot-100",
      daily: calculateDaily({ date: current, tracks }),
    });
    const second = rankChart({
      chart: "ender-hot-100",
      daily: calculateDaily({ date: current, tracks: [...tracks].reverse() }),
    });
    expect(first).toEqual(second);
    expect(first.entries.at(-1)?.subjectId).toBe("099");
  });
});

describe("coverage and significance", () => {
  it("permits a private provisional candidate at the configured threshold for a known low-impact miss", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [song("missing", 1n, 2n)],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [song("missing", 7n, null), song("healthy", 5n, 7n)],
    });
    expect(
      rankChart({
        chart: "ender-hot-100",
        daily,
        dailyHistory,
        provisionalPolicy: threshold,
      }),
    ).toMatchObject({
      status: "provisional",
      coverage: { significance: [], provisionalThresholdsMet: true },
      entries: [
        { subjectId: "healthy", rank: 1, daysOnChart: 0, daysAtNumberOne: 0 },
      ],
    });
    expect(
      rankChart({
        chart: "ender-hot-100",
        daily,
        dailyHistory,
        provisionalPolicy: { ...threshold, tracksBasisPoints: 5_001 },
      }).status,
    ).toBe("incomplete");
  });

  it("flags prior rank, recent gains and unknown impacts independently of numeric coverage", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [song("absent", 10n, index === 0 ? null : 30n)],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [
        song("absent", 30n, null),
        ...Array.from({ length: 99 }, (_, i) => song("ok-" + i, 1n, 2n)),
      ],
    });
    const result = rankChart({
      chart: "ender-hot-100",
      daily,
      dailyHistory,
      editions: [historyEdition(day(7), ["absent"])],
      provisionalPolicy: {
        ...threshold,
        tracksBasisPoints: 9_900,
        recordingsBasisPoints: 9_900,
      },
    });
    expect(result).toMatchObject({
      status: "incomplete",
      coverage: {
        provisionalThresholdsMet: true,
        significance: [
          {
            subjectId: "absent",
            reasons: ["prior-rank", "recent-gains", "unknown-impact"],
            knownSevenDayStreams: 120n,
            verifiedDays: 6,
          },
        ],
      },
    });
  });

  it("blocks a high-impact missing release even with permissive provisional coverage", () => {
    const dailyHistory = Array.from({ length: 7 }, (_, index) =>
      calculateDaily({
        date: day(index + 1),
        tracks: [song("absent", 10n, 30n, "missing-family")],
      }),
    );
    const daily = calculateDaily({
      date: current,
      tracks: [
        song("absent", 30n, null, "missing-family"),
        song("healthy", 5n, 10n, "other-family"),
      ],
    });
    const result = rankChart({
      chart: "ender-200",
      daily,
      dailyHistory,
      provisionalPolicy: threshold,
    });
    expect(result).toMatchObject({
      status: "incomplete",
      coverage: {
        provisionalThresholdsMet: true,
        significance: [
          {
            subjectId: "missing-family",
            reasons: ["recent-gains"],
            knownSevenDayStreams: 140n,
            verifiedDays: 7,
          },
        ],
      },
    });
  });
});
