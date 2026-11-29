import { describe, expect, it } from "vitest";
import {
  cataloguePlan,
  fixtureSlug,
  nextCatalogueBoundary,
} from "../src/catalogue-plan.js";

const track = {
  externalId: "phase7-normal-71001",
  title: "Glass Carrier",
  isrc: "QZECY2600001",
};
const album = {
  externalId: "fixture-album-1",
  title: "Glass Weather",
  kind: "ALBUM" as const,
  releaseDate: "2026-11-30",
  tracks: [track],
};

describe("fixture catalogue materialization plan", () => {
  it("uses the cutoff following discovery and preserves a run exactly at midnight", () => {
    expect(nextCatalogueBoundary(new Date("2026-11-29T07:51:09.125Z"))).toEqual(
      new Date("2026-11-30T00:00:00Z"),
    );
    expect(nextCatalogueBoundary(new Date("2026-11-29T00:00:00Z"))).toEqual(
      new Date("2026-11-29T00:00:00Z"),
    );
  });

  it("deduplicates repeated exact recording IDs and retains the earliest release", () => {
    const olderSingle = {
      ...album,
      externalId: "fixture-single-1",
      releaseDate: "2026-11-20",
      kind: "SINGLE" as const,
    };
    const planned = cataloguePlan({
      displayName: "Nova Static",
      tracks: [track],
      releases: [album, olderSingle],
    });
    expect(planned.tracks.size).toBe(1);
    expect(planned.releases.map((release) => release.kind)).toEqual([
      "ALBUM",
      "SINGLE",
    ]);
    expect(planned.earliestReleases.get(track.externalId)).toEqual(
      new Date("2026-11-20T00:00:00Z"),
    );
  });

  it("flags inconsistent ISRCs for a single external recording", () => {
    expect(() =>
      cataloguePlan({
        displayName: "Nova Static",
        tracks: [track],
        releases: [{ ...album, tracks: [{ ...track, isrc: "QZECY2600002" }] }],
      }),
    ).toThrow("identity_conflict");
  });

  it("rejects non-fixture IDs, corrupt dates, and duplicate release-track rows", () => {
    for (const invalid of [
      { ...album, tracks: [{ ...track, externalId: "phase7-normal-15" }] },
      { ...album, releaseDate: "2026-11-31" },
      { ...album, tracks: [track, track] },
    ]) {
      expect(() =>
        cataloguePlan({
          displayName: "Nova Static",
          tracks: [],
          releases: [invalid],
        }),
      ).toThrow("invalid_catalogue");
    }
  });

  it("never treats identical titles as identical platform recordings", () => {
    const other = { ...track, externalId: "phase7-normal-71002" };
    const planned = cataloguePlan({
      displayName: "Nova Static",
      tracks: [track, other],
      releases: [],
    });
    expect(planned.tracks.size).toBe(2);
    expect(fixtureSlug("track", track.externalId)).not.toBe(
      fixtureSlug("track", other.externalId),
    );
  });
});
