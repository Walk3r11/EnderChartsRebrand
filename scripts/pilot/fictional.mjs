const start = Date.UTC(2026, 9, 1);
const dayMs = 86_400_000;

function boundary(offset) {
  return new Date(start + offset * dayMs).toISOString().slice(0, 10);
}

export function fictionalPilot() {
  const rights = {
    acquisitionRef: "fictional-collection",
    retentionRef: "fictional-retention",
    derivationRef: "fictional-derivation",
    publicationRef: "fictional-publication",
    validFrom: "2026-09-01T00:00:00Z",
    validUntil: "2026-11-01T00:00:00Z",
    retainUntil: "2026-12-01T00:00:00Z",
    revokedAt: null,
  };
  const roster = [
    {
      recordingRef: "stream-1",
      artistRef: "artist-1",
      trackRef: "track-1",
      platform: "spotify",
      cohort: "below-1000",
    },
    {
      recordingRef: "stream-2",
      artistRef: "artist-1",
      trackRef: "track-1",
      platform: "soundcloud",
      cohort: "below-1000",
      timeBasis: "source-reported",
    },
    {
      recordingRef: "stream-3",
      artistRef: "artist-2",
      trackRef: "track-2",
      platform: "spotify",
      cohort: "comparison",
    },
    {
      recordingRef: "stream-4",
      artistRef: "artist-2",
      trackRef: "track-3",
      platform: "soundcloud",
      cohort: "comparison",
      activeFrom: boundary(7),
      baselineDecisionRef: "fictional-new-release",
    },
  ].map((item) => ({
    source: "fixture",
    sourceVersion: "fixture-source-v1",
    series: "fixture-cumulative-v1",
    timeBasis: "observed",
    activeFrom: "2026-09-30",
    activeUntil: boundary(14),
    baselineDecisionRef: null,
    rights: { ...rights },
    ...item,
  }));
  const pilotRef = "fourteen-day-fictional-rehearsal";
  const manifest = {
    version: 1,
    dataset: "fictional",
    pilotRef,
    ownerDecisionRef: "fictional-pilot-scope",
    frozenAt: "2026-09-30T00:00:00Z",
    firstChartDate: boundary(0),
    lastChartDate: boundary(13),
    minimumLowCountRecordings: 2,
    roster,
  };
  const readings = [];
  for (const [index, recording] of roster.entries()) {
    for (let day = index === 3 ? 8 : 0; day <= 14; day++) {
      const observedAt = `${boundary(day)}T00:05:00Z`;
      const effectiveAt = `${boundary(day)}T00:05:00Z`;
      const slot = {
        recordingRef: recording.recordingRef,
        boundaryDate: boundary(day),
        observedAt,
      };
      if (index === 2 && day === 5) continue;
      if (index === 1 && day === 3) {
        readings.push({ ...slot, status: "rate-limited" });
        slot.observedAt = `${boundary(day)}T03:00:00Z`;
      }
      const initial = [0n, 340n, 9_007_199_254_740_993n, 420n][index];
      const change = BigInt(index === 0 ? Math.max(day - 1, 0) : day);
      readings.push({
        ...slot,
        status: "exact",
        effectiveAt,
        count: (initial + change).toString(),
        series: recording.series,
        sourceVersion: recording.sourceVersion,
        evidenceRef: `fictional-evidence-${index}-${day}`,
      });
    }
  }
  readings.push({ ...readings[0] });
  return {
    manifest,
    evidence: { version: 1, pilotRef, asOf: "2026-10-16T00:00:00Z", readings },
  };
}
