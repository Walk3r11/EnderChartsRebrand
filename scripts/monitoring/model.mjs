export const bounds = Object.freeze([
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000,
]);

const hour = 60 * 60 * 1000;
const minimumRequests = 20;
const minimumAvailabilitySamples = 20;
const objectives = {
  sampledAvailability: 0.995,
  apiErrorRate: 0.02,
  apiLatencyP95Ms: 250,
};

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function seconds(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function count(value) {
  return isCount(value) ? value : null;
}

function total(values) {
  return values.reduce((sum, value) => sum + value, 0);
}

export function parseApi(input) {
  if (
    !Array.isArray(input?.latencyBoundsMs) ||
    input.latencyBoundsMs.length !== bounds.length ||
    !bounds.every((value, index) => input.latencyBoundsMs[index] === value) ||
    !Array.isArray(input.requests) ||
    input.requests.length > 1024 ||
    seconds(input.uptimeSeconds) === null
  ) {
    return null;
  }
  const buckets = Array(bounds.length + 1).fill(0);
  let requests = 0;
  let errors = 0;
  for (const entry of input.requests) {
    if (
      !entry ||
      ![1, 2, 3, 4, 5].includes(entry.statusClass) ||
      !isCount(entry.count) ||
      !Array.isArray(entry.latencyBuckets) ||
      entry.latencyBuckets.length !== buckets.length ||
      !entry.latencyBuckets.every(isCount) ||
      total(entry.latencyBuckets) !== entry.count
    ) {
      return null;
    }
    requests += entry.count;
    if (entry.statusClass === 5) errors += entry.count;
    for (const [index, value] of entry.latencyBuckets.entries()) {
      buckets[index] += value;
    }
  }
  if (!isCount(requests)) return null;
  return {
    uptime: input.uptimeSeconds,
    requests,
    errors,
    buckets,
    residentBytes: count(input.residentBytes),
    artworkFreeBytes: count(input.artworkStorage?.availableBytes),
  };
}

export function parseWorker(input) {
  if (
    typeof input?.redisConnected !== "boolean" ||
    typeof input.processorRunning !== "boolean"
  ) {
    return null;
  }
  const queue = input.collection?.queueCounts;
  const counts =
    queue && [queue.wait, queue.delayed, queue.active].every(isCount)
      ? { waiting: queue.wait, delayed: queue.delayed, active: queue.active }
      : null;
  return {
    redisConnected: input.redisConnected,
    processorRunning: input.processorRunning,
    residentBytes: count(input.residentBytes),
    collectionEnabled: Boolean(input.collection),
    failedTicks: count(input.collection?.failedTicks),
    lastDatabaseSuccessAgeMs: count(input.collection?.lastDatabaseSuccessAgeMs),
    queue: counts,
  };
}

function apiDelta(previous, current, previousAt, currentAt) {
  if (!previous || !current) return null;
  const elapsedSeconds = (currentAt - previousAt) / 1000;
  const uptimeDelta = current.uptime - previous.uptime;
  const buckets = current.buckets.map(
    (value, index) => value - previous.buckets[index],
  );
  const requests = current.requests - previous.requests;
  const errors = current.errors - previous.errors;
  if (
    elapsedSeconds <= 0 ||
    uptimeDelta <= 0 ||
    Math.abs(uptimeDelta - elapsedSeconds) > 5 ||
    !isCount(requests) ||
    !isCount(errors) ||
    errors > requests ||
    !buckets.every(isCount) ||
    total(buckets) !== requests
  ) {
    return null;
  }
  let accumulated = 0;
  const index = buckets.findIndex((value) => {
    accumulated += value;
    return requests && accumulated >= Math.ceil(requests * 0.95);
  });
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests : null,
    p95Ms: index < 0 ? null : (bounds[index] ?? bounds.at(-1)),
    p95Overflow: index === bounds.length,
  };
}

export function parseEvidence(data, now) {
  if (
    data?.version !== 1 ||
    typeof data.snapshotAt !== "string" ||
    typeof data.verifiedAt !== "string"
  ) {
    return null;
  }
  const snapshot = Date.parse(data.snapshotAt);
  const verified = Date.parse(data.verifiedAt);
  if (
    !Number.isFinite(snapshot) ||
    !Number.isFinite(verified) ||
    snapshot > verified ||
    verified > now + 60_000
  ) {
    return null;
  }
  return { snapshotAt: snapshot, verifiedAt: verified };
}

export function createMonitor({
  intervalSeconds,
  backupRequired,
  backupMaxHours,
  queueLimit,
  diskMinBytes,
  startedAt = Date.now(),
}) {
  const samples = [];
  let previousApi = null;
  let evidence = null;
  let latestApi = null;
  let latestWorker = null;

  function push({ at, health, api, worker, backup }) {
    const delta = apiDelta(previousApi, api, samples.at(-1)?.at, at);
    samples.push({
      at,
      health,
      delta,
      metrics: api !== null && worker !== null,
      queueDepth: worker?.queue
        ? worker.queue.waiting + worker.queue.delayed
        : null,
    });
    const earliest = at - hour;
    const maximum = Math.ceil(3600 / intervalSeconds) + 1;
    while (samples.length > maximum || samples[0].at < earliest) {
      samples.shift();
    }
    previousApi = api;
    latestApi = api;
    latestWorker = worker;
    evidence = backup;
  }

  function status(now = Date.now()) {
    const last = samples.at(-1);
    const current = Boolean(last && now - last.at <= intervalSeconds * 3000);
    const recent = samples.filter((entry) => entry.at >= now - hour);
    const success = recent.filter((entry) =>
      Object.values(entry.health).every(Boolean),
    ).length;
    const availability = recent.length ? success / recent.length : null;
    const lastTwo = current ? recent.slice(-2) : [];
    const sustained = (check) => lastTwo.length === 2 && lastTwo.every(check);
    const freshHours = evidence
      ? Math.max(0, now - evidence.snapshotAt) / hour
      : null;
    const alerts = [
      [
        "monitor-stale",
        "warning",
        "Monitoring samples are stale",
        now - (last?.at ?? startedAt) > intervalSeconds * 3000,
      ],
      [
        "service-unavailable",
        "critical",
        "A service failed two health probes",
        ["web", "api", "worker"].some((key) =>
          sustained((sample) => !sample.health[key]),
        ),
      ],
      [
        "metrics-missing",
        "warning",
        "Diagnostic metrics are unavailable",
        sustained((sample) => !sample.metrics),
      ],
      [
        "availability",
        "warning",
        "Sampled availability is below the objective",
        current &&
          recent.length >= minimumAvailabilitySamples &&
          availability < objectives.sampledAvailability,
      ],
      [
        "api-errors",
        "warning",
        "API failure rate exceeded its objective",
        sustained(
          (sample) =>
            sample.delta?.requests >= minimumRequests &&
            sample.delta.errorRate > objectives.apiErrorRate,
        ),
      ],
      [
        "api-latency",
        "warning",
        "API p95 exceeded its latency objective",
        sustained(
          (sample) =>
            sample.delta?.requests >= minimumRequests &&
            sample.delta.p95Ms > objectives.apiLatencyP95Ms,
        ),
      ],
      [
        "queue-depth",
        "warning",
        "Collection queue backlog exceeded its limit",
        sustained(
          (sample) =>
            sample.queueDepth !== null && sample.queueDepth > queueLimit,
        ),
      ],
      [
        "artwork-space",
        "critical",
        "Artwork filesystem free space is below its reserve",
        current &&
          latestApi?.artworkFreeBytes != null &&
          latestApi.artworkFreeBytes < diskMinBytes,
      ],
      [
        "backup-freshness",
        "warning",
        "A timely verified backup is missing",
        backupRequired && (freshHours === null || freshHours > backupMaxHours),
      ],
    ]
      .filter((entry) => entry[3])
      .map(([id, severity, label]) => ({ id, severity, label }));
    return {
      sampledAt: last ? new Date(last.at).toISOString() : null,
      current,
      intervalSeconds,
      windowMinutes: 60,
      availability: {
        sampled: availability,
        probes: recent.length,
        target: objectives.sampledAvailability,
        minimumSamples: minimumAvailabilitySamples,
      },
      services: current ? last.health : { web: null, api: null, worker: null },
      api:
        current && latestApi
          ? {
              interval: last.delta,
              p95TargetMs: objectives.apiLatencyP95Ms,
              errorRateTarget: objectives.apiErrorRate,
              residentBytes: latestApi.residentBytes,
              artworkFreeBytes: latestApi.artworkFreeBytes,
            }
          : null,
      worker: current ? latestWorker : null,
      backup: {
        required: backupRequired,
        maxHours: backupMaxHours,
        ageHours: freshHours,
        verifiedAt: evidence
          ? new Date(evidence.verifiedAt).toISOString()
          : null,
      },
      alerts,
    };
  }
  return { push, status };
}
