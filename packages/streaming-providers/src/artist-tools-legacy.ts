import { decodeProviderJson, object } from "./api-transport.js";
import {
  inCollectionWindow,
  normalizeProviderCount,
  type CollectionFailure,
} from "./index.js";

type LegacyArtistToolsReading =
  { status: "success"; count: string; effectiveAt: Date } | CollectionFailure;

const exactFields = new Set(["total", "totalStreams", "streams"]);
const maximumBootstrapLength = 2 * 1024 * 1024;
const maximumSnapshots = 5_000;

function observedAt(input: unknown): Date | null {
  if (
    typeof input !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(input)
  )
    return null;
  const value = new Date(input);
  if (!Number.isFinite(value.valueOf())) return null;
  const canonical = input.length === 20 ? input.slice(0, -1) + ".000Z" : input;
  return value.toISOString() === canonical ? value : null;
}

/** Decode the reviewed legacy bootstrap format without performing a request. */
export function parseLegacyArtistToolsRecording(
  html: string,
  {
    externalId,
    windowOpensAt,
    windowClosesAt,
  }: {
    externalId: string;
    windowOpensAt: Date;
    windowClosesAt: Date;
  },
): LegacyArtistToolsReading {
  if (
    !/^[A-Za-z0-9]{22}$/.test(externalId) ||
    html.length > maximumBootstrapLength
  )
    return { status: "invalid_response" };
  const bootstrap =
    /<script\s[^>]*\bid=["']entity-page-bootstrap["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    )?.[1];
  if (!bootstrap) return { status: "unavailable_count" };

  try {
    const decoded = object(decodeProviderJson(bootstrap, exactFields));
    const data = object(object(decoded.result).data);
    if (
      data.spotifyId !== externalId ||
      (data.entityType !== "track" && data.type !== "track") ||
      (data.entityType !== undefined && data.entityType !== "track") ||
      (data.type !== undefined && data.type !== "track")
    )
      return { status: "invalid_response" };
    const snapshots = data.snapshots ?? [];
    if (!Array.isArray(snapshots) || snapshots.length > maximumSnapshots)
      return { status: "invalid_response" };

    const values = new Map<number, string>();
    for (const entry of [data, ...snapshots]) {
      const row = object(entry);
      if (
        (row.spotifyId != null && row.spotifyId !== externalId) ||
        (row.entityType != null && row.entityType !== "track") ||
        (row.type != null && row.type !== "track")
      )
        return { status: "invalid_response" };
      const timestamp = observedAt(row.observedAt ?? row.capturedAt);
      if (!timestamp) continue;
      if (
        row.observedAt != null &&
        row.capturedAt != null &&
        timestamp.valueOf() !== observedAt(row.capturedAt)?.valueOf()
      )
        return { status: "invalid_response" };
      const streams =
        row.streams != null && typeof row.streams === "object"
          ? object(row.streams).total
          : row.streams;
      const candidates = [streams, row.totalStreams]
        .filter((value) => value != null)
        .map(normalizeProviderCount);
      if (!candidates.length) continue;
      const count = candidates[0]!;
      if (candidates.some((candidate) => candidate !== count))
        return { status: "invalid_response" };
      const previous = values.get(timestamp.valueOf());
      if (previous !== undefined && previous !== count)
        return { status: "invalid_response" };
      values.set(timestamp.valueOf(), count);
    }
    let selected: { count: string; effectiveAt: Date } | undefined;
    for (const [timestamp, count] of values) {
      const effectiveAt = new Date(timestamp);
      if (
        inCollectionWindow(effectiveAt, windowOpensAt, windowClosesAt) &&
        (!selected || effectiveAt > selected.effectiveAt)
      )
        selected = { count, effectiveAt };
    }
    return selected
      ? { status: "success", ...selected }
      : { status: values.size ? "stale_observation" : "unavailable_count" };
  } catch {
    return { status: "invalid_response" };
  }
}
