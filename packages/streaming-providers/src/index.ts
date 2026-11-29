import { parseStreamCount } from "@endercharts/validation";
import { phase71FixtureReading } from "./fixture-catalogue.js";

export type ProviderKey = "spotify" | "soundcloud" | "fixture";
export type RecordingPlatform = "SPOTIFY" | "SOUNDCLOUD";

export type CollectionRequest = {
  recordingId: string;
  externalId: string;
  platform: RecordingPlatform;
  chartDate: string;
  authorizationId: string;
  seriesKey: string;
  windowOpensAt: Date;
  windowClosesAt: Date;
  deadlineAt: Date;
  attempt: number;
  signal: AbortSignal;
};

export type CollectionSuccess = {
  status: "success";
  count: string;
  observedAt: Date;
  effectiveAt: Date;
  metricVersion: string;
  sourceVersion: string;
  evidenceRef: string;
};

type FailureStatus =
  | "temporary_failure"
  | "missing_recording"
  | "unavailable_count"
  | "hidden_count"
  | "permission_denied"
  | "stale_observation"
  | "invalid_response"
  | "authentication_failure"
  | "expired";

export type CollectionFailure =
  { status: FailureStatus } | { status: "rate_limited"; retryAfterMs?: number };

export type CollectionOutcome = CollectionSuccess | CollectionFailure;

export interface StreamingProvider {
  readonly key: ProviderKey;
  collect(request: CollectionRequest): Promise<CollectionOutcome>;
}

export const providerCapabilities = {
  spotify: { mode: "disabled", reason: "no_approved_exact_count_source" },
  soundcloud: {
    mode: "disabled",
    reason: "retention_and_publication_rights_pending",
  },
  fixture: { mode: "isolated_fixture", reason: "synthetic_data_only" },
} as const satisfies Record<ProviderKey, { mode: string; reason: string }>;

export const fixtureMetricVersion = "fixture.cumulative.v1";
export const fixtureSourceVersion = "fixture-provider.v1";

/** Accept a raw decimal token or decimal string before any Number conversion. */
export function normalizeProviderCount(input: unknown): string {
  return parseStreamCount(input).toString();
}

export function inCollectionWindow(
  at: Date,
  opens: Date,
  closes: Date,
): boolean {
  return at.valueOf() >= opens.valueOf() && at.valueOf() < closes.valueOf();
}

export type FixtureReading =
  | {
      status: "success";
      count: string;
      effectiveAt?: Date;
    }
  | CollectionFailure;

type FixtureOptions = {
  now?: () => Date;
  resolve?: (request: CollectionRequest) => FixtureReading;
};

const permanentScenarios = {
  missing: "missing_recording",
  unavailable: "unavailable_count",
  hidden: "hidden_count",
  denied: "permission_denied",
  stale: "stale_observation",
  invalid: "invalid_response",
  auth: "authentication_failure",
} as const;

const epochDay = Date.UTC(2026, 0, 1);
const dayMs = 86_400_000;

function fixtureReading(request: CollectionRequest): FixtureReading {
  // The fixture adapter reads only the explicit synthetic recording namespace.
  // A source-rights check is still required in the caller before collection.
  const match = /^phase7-([a-z0-9]+)(?:-(\d{1,5}))?$/.exec(request.externalId);
  if (!match) return { status: "missing_recording" };
  const scenario = match[1] ?? "";
  const seed = Number(match[2] ?? 0);
  const elapsed =
    (Date.parse(request.chartDate + "T00:00:00Z") - epochDay) / dayMs;
  if (!Number.isSafeInteger(elapsed) || elapsed < 0)
    return { status: "invalid_response" };
  if (
    scenario === "normal" &&
    (request.platform === "SPOTIFY"
      ? seed >= 71001 && seed <= 71007
      : seed >= 71101 && seed <= 71107)
  ) {
    return phase71FixtureReading(request, seed, elapsed);
  }
  if (
    scenario in permanentScenarios &&
    Object.hasOwn(permanentScenarios, scenario)
  ) {
    const key = scenario as keyof typeof permanentScenarios;
    return { status: permanentScenarios[key] };
  }
  if (scenario === "rate" && request.attempt === 1) {
    return { status: "rate_limited", retryAfterMs: 2_000 };
  }
  if (scenario === "transient" && request.attempt === 1) {
    return { status: "temporary_failure" };
  }
  if (
    !["normal", "large", "zero", "regression", "rate", "transient"].includes(
      scenario,
    )
  ) {
    return { status: "missing_recording" };
  }
  const base = scenario === "large" ? 9_007_199_254_740_993n : 10_000n;
  const platformGain = request.platform === "SPOTIFY" ? 71n : 37n;
  const dayOffset = scenario === "zero" ? 0n : BigInt(elapsed) * platformGain;
  const adjustment =
    scenario === "regression" && elapsed % 7 === 6 ? 2_000n : 0n;
  return {
    status: "success",
    count: (base + BigInt(seed) + dayOffset - adjustment).toString(),
  };
}

export function createFixtureProvider({
  now = () => new Date(),
  resolve = fixtureReading,
}: FixtureOptions = {}): StreamingProvider {
  return {
    key: "fixture",
    async collect(request) {
      const observedAt = now();
      if (request.signal.aborted) return { status: "temporary_failure" };
      if (observedAt.valueOf() < request.windowOpensAt.valueOf()) {
        return { status: "temporary_failure" };
      }
      if (
        !inCollectionWindow(
          observedAt,
          request.windowOpensAt,
          request.windowClosesAt,
        ) ||
        observedAt.valueOf() >= request.deadlineAt.valueOf()
      ) {
        return { status: "expired" };
      }
      const reading = resolve(request);
      if (reading.status !== "success") return reading;
      const effectiveAt = reading.effectiveAt ?? observedAt;
      if (
        !inCollectionWindow(
          effectiveAt,
          request.windowOpensAt,
          request.windowClosesAt,
        )
      ) {
        return { status: "stale_observation" };
      }
      if (effectiveAt.valueOf() > observedAt.valueOf())
        return { status: "invalid_response" };
      try {
        return {
          status: "success",
          count: normalizeProviderCount(reading.count),
          observedAt,
          effectiveAt,
          metricVersion: fixtureMetricVersion,
          sourceVersion: fixtureSourceVersion,
          evidenceRef: `fixture:collection:${request.recordingId}:${request.chartDate}`,
        };
      } catch {
        return { status: "invalid_response" };
      }
    },
  };
}

export { planCollectionRetry } from "./policy.js";

export { normalizedIsrc, parseArtistEnrollmentUrl } from "./catalogue.js";
export type {
  ArtistEnrollmentTarget,
  CatalogueProvider,
  DiscoveredArtistCatalogue,
  DiscoveredRecording,
  DiscoveredRelease,
} from "./catalogue.js";
export {
  createFixtureCatalogueProvider,
  fixtureArtistUrls,
  fixtureNewReleaseDate,
  isFixtureArtistEnrollment,
} from "./fixture-catalogue.js";
export {
  createSpotifyCatalogueProvider,
  createSpotifyStreamingProvider,
} from "./spotify-api.js";
export {
  createSoundCloudCatalogueProvider,
  createSoundCloudStreamingProvider,
  soundCloudMetricVersion,
  soundCloudSourceVersion,
} from "./soundcloud-api.js";
export {
  ProviderReadError,
  type AuthorizedProviderTransport,
} from "./api-transport.js";
export { parseLegacyArtistToolsRecording } from "./artist-tools-legacy.js";
export type { PermittedPublicScraperAdapter } from "./permitted-scraper.js";
