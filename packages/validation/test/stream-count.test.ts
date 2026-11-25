import { describe, expect, it } from "vitest";
import { parseStreamCount, serializeStreamCount } from "../src/index.js";

describe("stream count boundaries", () => {
  it("round-trips large counts with exact integer precision", () => {
    for (const value of [
      "0",
      "9007199254740993",
      "9223372036854775807",
    ] as const) {
      expect(serializeStreamCount(parseStreamCount(value))).toBe(value);
    }
  });

  it("rejects missing, ambiguous and out-of-range numbers", () => {
    for (const value of [
      "",
      "01",
      "-1",
      "1.5",
      " 1",
      "9223372036854775808",
      9_007_199_254_740_992,
      [9],
      null,
    ]) {
      expect(() => parseStreamCount(value)).toThrow(RangeError);
    }
    expect(() => serializeStreamCount(-1n)).toThrow(RangeError);
  });
});
