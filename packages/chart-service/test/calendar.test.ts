import { describe, expect, it } from "vitest";
import { nextChartDate, resolveCutoff } from "../src/calendar.js";

describe("tracking calendar", () => {
  it("validates calendar dates and resolves the next day across leap and year boundaries", () => {
    expect(nextChartDate("2024-02-29")).toBe("2024-03-01");
    expect(nextChartDate("2026-12-31")).toBe("2027-01-01");
    expect(() => nextChartDate("2025-02-29")).toThrow(RangeError);
    expect(() => nextChartDate("2026-1-01")).toThrow(RangeError);
  });

  it("uses the first valid wall time in the spring gap", () => {
    expect(
      resolveCutoff("2026-03-08", "02:30", "America/New_York").toISOString(),
    ).toBe("2026-03-08T07:00:00.000Z");
  });

  it("uses the earlier instant in the fall fold", () => {
    expect(
      resolveCutoff("2026-11-01", "01:30", "America/New_York").toISOString(),
    ).toBe("2026-11-01T05:30:00.000Z");
  });

  it("uses local calendar adjacency across 23 and 25-hour days", () => {
    const open = (date: string) =>
      resolveCutoff(date, "00:00", "America/New_York").valueOf();
    expect((open("2026-03-09") - open("2026-03-08")) / 3_600_000).toBe(23);
    expect((open("2026-11-02") - open("2026-11-01")) / 3_600_000).toBe(25);
    expect(resolveCutoff("2026-11-02", "00:00", "UTC").toISOString()).toBe(
      "2026-11-02T00:00:00.000Z",
    );
  });

  it("rejects invalid clocks and unknown time zones", () => {
    expect(() => resolveCutoff("2026-01-01", "24:00", "UTC")).toThrow(
      RangeError,
    );
    expect(() => resolveCutoff("2026-01-01", "00:00", "Not/A_Zone")).toThrow(
      RangeError,
    );
  });
});
