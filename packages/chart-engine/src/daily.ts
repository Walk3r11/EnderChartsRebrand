import { compareIds, dateTimestamp, maxStreamCount } from "./shared.js";
import type {
  CoverageDimension,
  DailyInput,
  DailyResult,
  MetricReason,
  MetricStatus,
  Observation,
  Platform,
  RecordingInput,
  RecordingMetric,
  ReleaseMetric,
  StreamCounts,
  TrackInput,
  TrackMetric,
} from "./types.js";

const countFields = ["spotify", "soundcloud", "combined"] as const;

function usableObservation(observation: Observation): boolean {
  return (
    observation.id.length > 0 &&
    observation.series.length > 0 &&
    typeof observation.count === "bigint" &&
    observation.count >= 0n &&
    observation.count <= maxStreamCount
  );
}

function calculateRecording(input: RecordingInput): RecordingMetric {
  const { id, platform, previous, current, baseline } = input;
  const verifiedCurrent =
    current && usableObservation(current) ? current : null;
  const verifiedPrevious =
    previous && usableObservation(previous) ? previous : null;
  const effectiveSeries =
    verifiedCurrent?.series ?? verifiedPrevious?.series ?? null;
  const compatible =
    verifiedCurrent === null ||
    verifiedPrevious === null ||
    verifiedCurrent.series === verifiedPrevious.series;
  const metric: RecordingMetric = {
    id,
    platform,
    expected: !baseline,
    status: "incomplete",
    streams: null,
    lifetime: verifiedCurrent?.count ?? null,
    series: compatible ? effectiveSeries : null,
    signedDelta: null,
    previousObservationId: previous?.id ?? null,
    currentObservationId: current?.id ?? null,
    reasons: [],
  };

  if (
    (current !== null && verifiedCurrent === null) ||
    (!baseline && previous !== null && verifiedPrevious === null) ||
    (!baseline && current !== null && current.id === previous?.id)
  ) {
    return { ...metric, status: "anomaly", reasons: ["invalid-observation"] };
  }

  if (baseline)
    return { ...metric, status: "baseline", reasons: ["baseline-transition"] };

  if (verifiedCurrent === null || verifiedPrevious === null) {
    const reasons: MetricReason[] = [];
    if (verifiedCurrent === null) reasons.push("missing-current");
    if (verifiedPrevious === null) reasons.push("missing-previous");
    return { ...metric, reasons };
  }

  if (!compatible) return { ...metric, reasons: ["incompatible-series"] };

  const signedDelta = verifiedCurrent.count - verifiedPrevious.count;
  if (signedDelta < 0n) {
    return {
      ...metric,
      signedDelta,
      status: "anomaly",
      reasons: ["negative-delta"],
    };
  }

  return { ...metric, signedDelta, streams: signedDelta, status: "verified" };
}

function sumComplete<T>(
  values: readonly T[],
  read: (value: T) => bigint | null,
): bigint | null {
  if (values.length === 0) return null;
  let result = 0n;
  for (const value of values) {
    const count = read(value);
    if (count === null) return null;
    result += count;
  }
  return result;
}

function bounded(counts: StreamCounts): {
  counts: StreamCounts;
  overflow: (keyof StreamCounts)[];
} {
  const overflow = countFields.filter((field) => {
    const count = counts[field];
    return count !== null && count > maxStreamCount;
  });
  for (const field of overflow) counts[field] = null;
  return { counts, overflow };
}

function recordingPlatform(
  recordings: readonly RecordingMetric[],
  platform: Platform,
): RecordingMetric | undefined {
  return recordings.find((recording) => recording.platform === platform);
}

function trackLifetime(
  recordings: readonly RecordingMetric[],
): ReturnType<typeof bounded> {
  return bounded({
    spotify: recordingPlatform(recordings, "spotify")?.lifetime ?? null,
    soundcloud: recordingPlatform(recordings, "soundcloud")?.lifetime ?? null,
    combined: sumComplete(recordings, (recording) => recording.lifetime),
  });
}

function calculateTrack(
  input: TrackInput,
  recordings: RecordingMetric[],
): TrackMetric {
  const plannedBaseline = recordings.some((recording) => !recording.expected);
  let status: MetricStatus = "verified";
  const reasons = new Set(recordings.flatMap((recording) => recording.reasons));

  if (recordings.length === 0) {
    status = "inapplicable";
    reasons.add("no-enrolled-recordings");
  } else if (plannedBaseline) {
    status = "baseline";
    reasons.add("baseline-transition");
  } else if (recordings.some((recording) => recording.status === "anomaly")) {
    status = "anomaly";
  } else if (recordings.some((recording) => recording.status !== "verified")) {
    status = "incomplete";
  }

  const lifetime = trackLifetime(recordings);
  const streams = bounded({
    spotify: recordingPlatform(recordings, "spotify")?.streams ?? null,
    soundcloud: recordingPlatform(recordings, "soundcloud")?.streams ?? null,
    combined:
      status === "verified"
        ? sumComplete(recordings, (recording) => recording.streams)
        : null,
  });
  if (streams.overflow.length > 0) {
    reasons.add("stream-count-overflow");
    status = "anomaly";
  }

  const scopeKey =
    recordings.length > 0 &&
    !plannedBaseline &&
    recordings.every((recording) => recording.series !== null)
      ? JSON.stringify(
          recordings.map((recording) => [
            recording.platform,
            recording.id,
            recording.series,
          ]),
        )
      : null;

  return {
    id: input.id,
    releaseFamilyId: input.releaseFamilyId,
    status,
    ...streams.counts,
    lifetime: lifetime.counts,
    lifetimeOverflow: lifetime.overflow,
    scopeKey,
    recordings,
    reasons: [...reasons].sort(compareIds),
  };
}

function isExpectedSubject(track: Pick<TrackMetric, "status">): boolean {
  return track.status !== "baseline" && track.status !== "inapplicable";
}

function includesPlatform(track: TrackMetric, platform: Platform): boolean {
  return track.recordings.some((recording) => recording.platform === platform);
}

function releaseLifetime(
  members: readonly TrackMetric[],
): ReturnType<typeof bounded> {
  const tracks = members.filter((track) => track.status !== "inapplicable");
  const aggregate = bounded({
    spotify: sumComplete(
      tracks.filter((track) => includesPlatform(track, "spotify")),
      (track) => track.lifetime.spotify,
    ),
    soundcloud: sumComplete(
      tracks.filter((track) => includesPlatform(track, "soundcloud")),
      (track) => track.lifetime.soundcloud,
    ),
    combined: sumComplete(tracks, (track) => track.lifetime.combined),
  });
  const overflow = new Set(tracks.flatMap((track) => track.lifetimeOverflow));
  return {
    counts: aggregate.counts,
    overflow: [...new Set([...overflow, ...aggregate.overflow])],
  };
}

function calculateRelease(
  id: string,
  members: TrackMetric[],
  unresolved: TrackMetric[],
): ReleaseMetric {
  const expected = members.filter(isExpectedSubject);
  const reasons = new Set(expected.flatMap((track) => track.reasons));
  let status: MetricStatus = "verified";
  if (unresolved.length > 0) {
    reasons.add("unresolved-release-attribution");
    status = "incomplete";
  } else if (expected.length === 0) {
    const baseline = members.some((track) => track.status === "baseline");
    status = baseline ? "baseline" : "inapplicable";
    reasons.add(baseline ? "baseline-transition" : "no-enrolled-recordings");
  } else if (expected.some((track) => track.status === "anomaly")) {
    status = "anomaly";
  } else if (expected.some((track) => track.status !== "verified")) {
    status = "incomplete";
  }

  const lifetime = releaseLifetime(members);
  const streams = bounded({
    spotify: sumComplete(
      expected.filter((track) => includesPlatform(track, "spotify")),
      (track) => track.spotify,
    ),
    soundcloud: sumComplete(
      expected.filter((track) => includesPlatform(track, "soundcloud")),
      (track) => track.soundcloud,
    ),
    combined:
      status === "verified"
        ? sumComplete(expected, (track) => track.combined)
        : null,
  });
  if (streams.overflow.length > 0) {
    reasons.add("stream-count-overflow");
    status = "anomaly";
  }

  const scopeKey =
    unresolved.length === 0 &&
    expected.length > 0 &&
    expected.every((track) => track.scopeKey !== null)
      ? JSON.stringify(expected.map((track) => [track.id, track.scopeKey]))
      : null;
  const allMembers = [...members, ...unresolved].sort((a, b) =>
    compareIds(a.id, b.id),
  );

  return {
    id,
    status,
    ...streams.counts,
    lifetime: lifetime.counts,
    lifetimeOverflow: lifetime.overflow,
    scopeKey,
    reasons: [...reasons].sort(compareIds),
    recordings: allMembers.flatMap((track) => track.recordings),
    trackIds: allMembers.map((track) => track.id),
  };
}

function coverage(
  metrics: readonly {
    id: string;
    status: MetricStatus;
    reasons: readonly MetricReason[];
  }[],
): CoverageDimension {
  const missing = metrics
    .filter((metric) => metric.status !== "verified")
    .map(({ id, reasons }) => ({ id, reasons }));
  return {
    expected: metrics.length,
    verified: metrics.length - missing.length,
    missing,
  };
}

export function calculateDaily(input: DailyInput): DailyResult {
  dateTimestamp(input.date);
  const tracks = new Map<string, TrackMetric>();
  const recordings = new Map<string, RecordingMetric>();
  const releaseMembers = new Map<string, TrackMetric[]>();
  const unresolvedMembers = new Map<string, Map<string, TrackMetric>>();

  for (const track of [...input.tracks].sort((a, b) =>
    compareIds(a.id, b.id),
  )) {
    if (tracks.has(track.id))
      throw new Error("Track IDs must be unique per chart day");
    const platforms = new Set<Platform>();
    const metrics: RecordingMetric[] = [];
    for (const source of [...track.recordings].sort((a, b) =>
      compareIds(a.platform, b.platform),
    )) {
      if (source.platform !== "spotify" && source.platform !== "soundcloud") {
        throw new Error("Unsupported recording platform");
      }
      if (platforms.has(source.platform) || recordings.has(source.id)) {
        throw new Error("Expected a distinct recording per track and platform");
      }
      const metric = calculateRecording(source);
      platforms.add(source.platform);
      recordings.set(source.id, metric);
      metrics.push(metric);
    }

    const metric = calculateTrack(track, metrics);
    tracks.set(track.id, metric);
    if (track.releaseFamilyId !== null) {
      const members = releaseMembers.get(track.releaseFamilyId) ?? [];
      members.push(metric);
      releaseMembers.set(track.releaseFamilyId, members);
    }
  }

  for (const { trackId, familyId } of input.unresolvedReleaseAssignments ??
    []) {
    const track = tracks.get(trackId);
    if (!track)
      throw new Error("Unknown track in unresolved release attribution");
    if (track.releaseFamilyId !== null || !isExpectedSubject(track)) continue;
    const unresolved =
      unresolvedMembers.get(familyId) ?? new Map<string, TrackMetric>();
    unresolved.set(trackId, track);
    unresolvedMembers.set(familyId, unresolved);
  }

  const releaseIds = [
    ...new Set([...releaseMembers.keys(), ...unresolvedMembers.keys()]),
  ].sort(compareIds);
  const releases = new Map<string, ReleaseMetric>();
  for (const id of releaseIds) {
    releases.set(
      id,
      calculateRelease(id, releaseMembers.get(id) ?? [], [
        ...(unresolvedMembers.get(id)?.values() ?? []),
      ]),
    );
  }

  return {
    date: input.date,
    tracks,
    releases,
    coverage: {
      recordings: coverage(
        [...recordings.values()]
          .filter((recording) => recording.expected)
          .sort((a, b) => compareIds(a.id, b.id)),
      ),
      tracks: coverage([...tracks.values()].filter(isExpectedSubject)),
      releases: coverage([...releases.values()].filter(isExpectedSubject)),
    },
  };
}
