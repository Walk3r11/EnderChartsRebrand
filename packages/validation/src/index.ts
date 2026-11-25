import type { StreamCountString } from "@endercharts/shared-types";

const maximumStreamCount = 9_223_372_036_854_775_807n;

export function parseStreamCount(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value)) {
    throw new RangeError(
      "Stream counts require canonical unsigned decimal strings",
    );
  }
  const count = BigInt(value);
  if (count > maximumStreamCount)
    throw new RangeError("Stream count exceeds the database range");
  return count;
}

export function serializeStreamCount(count: bigint): StreamCountString {
  if (count < 0n || count > maximumStreamCount) {
    throw new RangeError("Stream count exceeds the database range");
  }
  return `${count}`;
}
