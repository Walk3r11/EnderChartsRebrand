import { createHash } from "node:crypto";

import { BadRequestException } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

type Fields = Record<string, unknown>;
export type ChartKey = "ender-hot-100" | "ender-200";

export function chartKey(value: unknown): ChartKey {
  if (value === "ender-hot-100" || value === "ender-200") return value;
  throw new BadRequestException("Unknown chart.");
}

export function dateValue(value: unknown, field = "date"): string {
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !value.startsWith("0000")
  ) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    )
      return value;
  }
  throw new BadRequestException(
    `${field} must be a valid YYYY-MM-DD calendar date.`,
  );
}

export function uuid(value: unknown, field = "id"): string {
  if (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    return value.toLowerCase();
  }
  throw new BadRequestException(`${field} must be a UUID.`);
}

export function maybeUuid(value: unknown, field: string): string | null {
  return value === null ? null : uuid(value, field);
}

export function boundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  field: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value === "string" && /^(0|[1-9]\d{0,9})$/.test(value)) {
    const number = Number(value);
    if (number >= min && number <= max) return number;
  }
  throw new BadRequestException(
    `${field} must be an integer from ${min} to ${max}.`,
  );
}

export function bodyFields(data: unknown, allowed: readonly string[]): Fields {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new BadRequestException("A JSON object is required.");
  }
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key))
      throw new BadRequestException("Unexpected request field.");
  }
  return data as Fields;
}

export function bodyText(value: unknown, field: string, max: number): string {
  if (
    typeof value === "string" &&
    value.length <= max &&
    !value.includes("\0") &&
    value.trim().length > 0
  ) {
    return value.trim();
  }
  throw new BadRequestException(
    `${field} must contain between 1 and ${max} characters.`,
  );
}

export function exactTimestamp(value: unknown, field: string): Date {
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  ) {
    dateValue(value.slice(0, 10), field);
    const parsed = new Date(value);
    if (
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 19) === value.slice(0, 19)
    ) {
      return parsed;
    }
  }
  throw new BadRequestException(`${field} must be an ISO timestamp in UTC.`);
}

export function asObject(value: unknown): Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : {};
}

function exactCount(value: unknown): string | null {
  if (typeof value === "bigint" && value >= 0n) return value.toString();
  if (typeof value === "string" && /^(0|[1-9]\d{0,99})$/.test(value))
    return value;
  return null;
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function isoDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : null;
}

/** At the public boundary we copy only calculated, explicitly approved fields. */
export function streamCounts(data: unknown) {
  const value = asObject(data);
  return {
    spotify: exactCount(value.spotify),
    soundcloud: exactCount(value.soundcloud),
    combined: exactCount(value.combined),
  };
}

export function rankStatistics(data: unknown) {
  const metrics = asObject(data);
  return {
    previousRank: integer(metrics.previousRank),
    previousRankDate: isoDate(metrics.previousRankDate),
    peakRank: integer(metrics.peakRank),
    rankChange: integer(metrics.rankChange),
    daysOnChart: integer(metrics.daysOnChart),
    daysAtNumberOne: integer(metrics.daysAtNumberOne),
    debut: metrics.debut === true,
    reentry: metrics.reentry === true,
    sevenDayStreams: exactCount(metrics.sevenDayStreams),
    streams: streamCounts(metrics),
    lifetime: streamCounts(metrics.lifetime),
    gained: streamCounts(metrics.gained),
  };
}

export function historyMetrics(data: unknown) {
  const metric = asObject(data);
  const status =
    metric.status === "verified"
      ? "verified"
      : metric.status === "baseline"
        ? "baseline"
        : "unavailable";
  return {
    status,
    streams: streamCounts(status === "verified" ? metric : null),
    lifetime: streamCounts(status === "unavailable" ? null : metric.lifetime),
  };
}

export function coverageTotals(data: unknown) {
  const coverage = asObject(data);
  const dimension = (value: unknown) => {
    const counts = asObject(value);
    return {
      expected: integer(counts.expected),
      verified: integer(counts.verified),
    };
  };
  return {
    recordings: dimension(coverage.recordings),
    tracks: dimension(coverage.tracks),
    releases: dimension(coverage.releases),
  };
}

/**
 * Revalidation uses the current public pointer on every request. Hashing the
 * bounded DTO also accounts for catalog names that can change between editions.
 */
export function cachePublic<T>(
  request: Pick<FastifyRequest, "headers">,
  response: Pick<FastifyReply, "header" | "code">,
  body: T,
): T | undefined {
  const tag = `"${createHash("sha256").update(JSON.stringify(body)).digest("base64url")}"`;
  response.header("cache-control", "public, max-age=0, must-revalidate");
  response.header("etag", tag);
  const supplied = request.headers["if-none-match"];
  if (
    typeof supplied === "string" &&
    supplied.split(",").some((item) => {
      const value = item.trim();
      return value === "*" || value.replace(/^W\//, "") === tag;
    })
  ) {
    response.code(304);
    return undefined;
  }
  return body;
}
