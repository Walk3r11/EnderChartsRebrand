import type { DatabaseClient } from "@endercharts/database";
import { describe, expect, it, vi } from "vitest";

import {
  bodyFields,
  boundedInt,
  cachePublic,
  dateValue,
  exactTimestamp,
  historyMetrics,
} from "../src/charts/contract.js";
import { publicEdition } from "../src/charts/public.js";

describe("published chart API contracts", () => {
  it("validates calendar dates, timestamps, limits and accepted request fields", () => {
    expect(dateValue("2024-02-29")).toBe("2024-02-29");
    expect(() => dateValue("2025-02-29")).toThrow();
    expect(() =>
      exactTimestamp("2025-02-01T24:00:00Z", "effectiveAt"),
    ).toThrow();
    expect(() => boundedInt("101", 30, 1, 100, "limit")).toThrow();
    expect(() => boundedInt(["1", "2"], 30, 1, 100, "limit")).toThrow();
    expect(() =>
      bodyFields({ status: "provisional" }, ["editionId"]),
    ).toThrow();
  });

  it("returns precise public metrics and filters coverage, evidence, and basis details", async () => {
    const query = vi.fn(async () => [
      {
        chart: "ender-hot-100",
        date: "2025-02-02",
        id: "published-revision",
        status: "corrected",
        revision: 2,
        previousDate: "2025-01-30",
        nextDate: null,
        methodologyVersion: 4,
        reason: "private-correction-review",
        publishedAt: "2025-02-05T00:00:00.000Z",
        coverage: {
          recordings: {
            expected: 1,
            verified: 1,
            missing: [{ id: "private-recording" }],
          },
          blockingAnomalies: [{ id: "private-anomaly" }],
        },
        entries: [
          {
            rank: 1,
            subject: {
              id: "public-track",
              type: "track",
              slug: "fictional-track",
              title: "Fictional track",
              artists: [
                {
                  id: "public-artist",
                  slug: "fictional-artist",
                  displayName: "Fictional Artist",
                  role: "primary",
                },
              ],
              release: null,
            },
            metrics: {
              spotify: "9007199254740993",
              combined: "9007199254740993",
              soundcloud: null,
              previousRank: 2,
              lifetime: {
                spotify: "9007199254740998",
                observationId: "private-observation",
              },
              decisionId: "private-decision",
            },
          },
        ],
      },
    ]);
    const database = { $queryRaw: query } as unknown as DatabaseClient;
    const result = await publicEdition(
      database,
      "authorized",
      "ender-hot-100",
      null,
      0,
      10,
    );
    expect(result.status).toBe("corrected");
    expect(result.revision).toBe(2);
    expect(result.previousDate).toBe("2025-01-30");
    expect(result.nextDate).toBeNull();
    expect(result.items[0]?.subject.artists[0]?.displayName).toBe(
      "Fictional Artist",
    );
    expect(result.items[0]?.subject.release).toBeNull();
    expect(result.methodologyVersion).toBe(4);
    expect(result.correctionReason).toBe(
      "The edition was recalculated after a change to its chart inputs.",
    );
    expect(result.items[0]?.streams.combined).toBe("9007199254740993");
    expect(result.items[0]?.lifetime.spotify).toBe("9007199254740998");
    expect(result.coverage.recordings).toEqual({ expected: 1, verified: 1 });
    expect(JSON.stringify(result)).not.toMatch(
      /private-|observationId|missing|decisionId/,
    );
  });

  it("returns no totals for unavailable history", () => {
    expect(
      historyMetrics({
        status: "anomaly",
        combined: "22",
        lifetime: { combined: "120" },
        reasons: ["negative-delta"],
      }),
    ).toEqual({
      status: "unavailable",
      streams: { spotify: null, soundcloud: null, combined: null },
      lifetime: { spotify: null, soundcloud: null, combined: null },
    });
  });

  it("revalidates on unchanged public content and invalidates on correction", () => {
    const response = {
      header: vi.fn().mockReturnThis(),
      code: vi.fn().mockReturnThis(),
    };
    const current = { editionId: "published-revision", status: "finalized" };
    expect(cachePublic({ headers: {} }, response, current)).toBe(current);
    expect(response.header).toHaveBeenCalledWith(
      "cache-control",
      "public, max-age=0, must-revalidate",
    );
    const tag = response.header.mock.calls.find(
      ([name]) => name === "etag",
    )?.[1];
    const request = { headers: { "if-none-match": `W/${tag}` } };
    expect(cachePublic(request, response, current)).toBeUndefined();
    expect(response.code).toHaveBeenCalledWith(304);

    const corrected = { editionId: "corrected-revision", status: "corrected" };
    response.code.mockClear();
    expect(cachePublic(request, response, corrected)).toBe(corrected);
    expect(response.code).not.toHaveBeenCalled();
  });
});
