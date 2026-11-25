import { calculateDaily } from "@endercharts/chart-engine";
import type { ChartKey } from "@endercharts/chart-engine";
import { describe, expect, it } from "vitest";

import type {
  ChartStore,
  ChartTransaction,
  DayBasis,
  PublicationRecord,
  StoredEdition,
} from "../src/ports.js";
import { ChartService } from "../src/service.js";

const chart: ChartKey = "ender-hot-100";
const firstDate = "2026-02-01";
const secondDate = "2026-02-02";

class MemoryStore implements ChartStore {
  days: DayBasis[] = [];
  editions = new Map<string, StoredEdition>();
  heads = new Map<string, StoredEdition>();
  publications = new Map<string, PublicationRecord>();

  async transaction<Result>(
    run: (transaction: ChartTransaction) => Promise<Result>,
  ): Promise<Result> {
    const editions = new Map(this.editions);
    const heads = new Map(this.heads);
    const publications = new Map(this.publications);
    const result = await run({
      loadTimeline: async (chartKey, through) => ({
        days: this.days.filter((value) => !through || value.date <= through),
        published: [...heads.values()].filter(
          (value) =>
            value.chartKey === chartKey && (!through || value.date <= through),
        ),
      }),
      saveEdition: async (candidate) => {
        const existing = [...editions.values()].find(
          (value) => value.inputDigest === candidate.inputDigest,
        );
        if (existing) return existing;
        const edition = { ...candidate, id: `edition-${editions.size + 1}` };
        editions.set(edition.id, edition);
        return edition;
      },
      getEdition: async (id) => editions.get(id) ?? null,
      getPublicationByRequest: async (key) => publications.get(key) ?? null,
      publishBatch: async (items, { expectedHeads, ...command }) => {
        for (const head of expectedHeads) {
          const period = `${command.chartKey}:${head.periodId}`;
          if ((heads.get(period)?.id ?? null) !== head.editionId)
            throw new Error("Head conflict.");
        }
        for (const item of items) {
          const edition = editions.get(item.editionId);
          if (!edition) throw new Error("Missing edition.");
          heads.set(`${command.chartKey}:${item.periodId}`, {
            ...edition,
            state: item.state,
          });
        }
        const publication = { ...command, editions: items };
        publications.set(command.requestKey, publication);
        return publication;
      },
    });

    this.editions = editions;
    this.heads = heads;
    this.publications = publications;
    return result;
  }

  head(date: string) {
    return this.heads.get(`${chart}:period-${date}`);
  }
}

function day(
  date: string,
  tracks: readonly (readonly [string, bigint | null])[],
  options: { permitted?: boolean; revision?: string } = {},
): DayBasis {
  return {
    periodId: `period-${date}`,
    date,
    mayPublish: options.permitted ?? true,
    lineage: { date, revision: options.revision ?? "original" },
    policy: undefined,
    result: calculateDaily({
      date,
      tracks: tracks.map(([id, gain]) => ({
        id,
        releaseFamilyId: null,
        recordings: [
          {
            id: `recording-${id}`,
            platform: "spotify",
            baseline: false,
            previous: { id: `${date}-${id}-previous`, count: 10n, series: id },
            current:
              gain === null
                ? null
                : {
                    id: `${date}-${id}-current`,
                    count: 10n + gain,
                    series: id,
                  },
          },
        ],
      })),
    }),
  };
}

function approval(requestKey: string, expectedEditionId: string | null = null) {
  return {
    actor: "operator",
    reason: "Verified chart evidence",
    requestKey,
    expectedEditionId,
  };
}

async function publishExample(service: ChartService, date: string) {
  const edition = await service.generate(chart, date);
  await service.publish(chart, date, edition.id, approval(`original-${date}`));
  return edition;
}

describe("chart generation and publication", () => {
  it("keeps generation private, repeatable and independent of metric insertion order", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    const count = 9_007_199_254_740_993n;
    store.days = [
      day(firstDate, [
        ["active", count],
        ["unranked", 0n],
      ]),
    ];

    const first = await service.generate(chart, firstDate);
    store.days = [
      day(firstDate, [
        ["unranked", 0n],
        ["active", count],
      ]),
    ];
    const second = await service.generate(chart, firstDate);

    expect(second.id).toBe(first.id);
    expect(store.head(firstDate)).toBeUndefined();
    expect(first.entries.map((entry) => entry.subjectId)).toEqual(["active"]);
    expect(first.basis).toMatchObject({
      dailyMetrics: {
        tracks: [
          [
            "active",
            {
              combined: "9007199254740993",
              recordings: [{ streams: "9007199254740993" }],
            },
          ],
          ["unranked", { combined: "0" }],
        ],
      },
    });
  });

  it("checks current rights and candidate fingerprint at approval", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    const tracks = [["active", 50n]] as const;
    store.days = [day(firstDate, tracks)];
    const edition = await service.generate(chart, firstDate);
    store.days = [day(firstDate, tracks, { permitted: false })];

    await expect(
      service.publish(chart, firstDate, edition.id, approval("revoked")),
    ).rejects.toMatchObject({
      code: "publication_blocked",
    });

    store.days = [day(firstDate, tracks, { revision: "rights-update" })];
    await expect(
      service.publish(chart, firstDate, edition.id, approval("stale")),
    ).rejects.toMatchObject({
      code: "conflict",
    });
    expect(store.head(firstDate)).toBeUndefined();
  });

  it("keeps incomplete drafts private and replays matching publication requests", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    store.days = [
      day(firstDate, [
        ["a", 1n],
        ["b", null],
      ]),
    ];
    const incomplete = await service.generate(chart, firstDate);
    expect(incomplete.state).toBe("incomplete");
    await expect(
      service.publish(chart, firstDate, incomplete.id, approval("initial")),
    ).rejects.toMatchObject({ code: "publication_blocked" });

    store.days = [
      day(firstDate, [
        ["a", 1n],
        ["b", 2n],
      ]),
    ];
    const edition = await service.generate(chart, firstDate);
    const approver = approval("initial");
    const publication = await service.publish(
      chart,
      firstDate,
      edition.id,
      approver,
    );
    expect(publication.editions).toEqual([
      {
        periodId: edition.periodId,
        editionId: edition.id,
        date: firstDate,
        state: "finalized",
      },
    ]);
    await expect(
      service.publish(chart, firstDate, edition.id, approver),
    ).resolves.toEqual(publication);
    await expect(
      service.publish(chart, firstDate, edition.id, {
        ...approver,
        reason: "different request",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(store.publications.size).toBe(1);
  });

  it("rejects an original publication that would leave a later authoritative edition stale", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    store.days = [day(firstDate, [["a", 4n]]), day(secondDate, [["a", 5n]])];
    const earlier = await service.generate(chart, firstDate);
    await publishExample(service, secondDate);

    await expect(
      service.publish(chart, firstDate, earlier.id, approval("late-original")),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(store.head(firstDate)).toBeUndefined();
  });
});

describe("historical correction", () => {
  it("replaces the authoritative suffix chronologically and preserves original editions", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    const continuation = day(secondDate, [
      ["a", 2n],
      ["b", 2n],
    ]);
    store.days = [
      day(firstDate, [
        ["a", 6n],
        ["b", 3n],
      ]),
      continuation,
    ];
    const original = await publishExample(service, firstDate);
    const observedTie = await publishExample(service, secondDate);
    expect(observedTie.entries.map((entry) => entry.subjectId)).toEqual([
      "a",
      "b",
    ]);

    store.days = [
      day(
        firstDate,
        [
          ["a", 1n],
          ["b", 10n],
        ],
        { revision: "replacement" },
      ),
      continuation,
    ];
    const approver = approval("correction", original.id);
    const correction = await service.correct(chart, firstDate, approver);
    expect(correction.editions.map(({ date, state }) => [date, state])).toEqual(
      [
        [firstDate, "corrected"],
        [secondDate, "corrected"],
      ],
    );
    expect(
      store
        .head(secondDate)
        ?.entries.map((entry) => [entry.subjectId, entry.previousRank]),
    ).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
    expect(store.editions.get(original.id)).toEqual(original);
    expect(store.editions.get(observedTie.id)).toEqual(observedTie);
    await expect(service.correct(chart, firstDate, approver)).resolves.toEqual(
      correction,
    );
    await expect(
      service.correct(chart, firstDate, approval("stale-head", original.id)),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("rolls back the entire suffix if a later date fails current publication gates", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    store.days = [day(firstDate, [["a", 6n]]), day(secondDate, [["a", 3n]])];
    const originalFirst = await publishExample(service, firstDate);
    const originalSecond = await publishExample(service, secondDate);

    store.days = [day(firstDate, [["a", 7n]]), day(secondDate, [["a", null]])];
    await expect(
      service.correct(
        chart,
        firstDate,
        approval("blocked-correction", originalFirst.id),
      ),
    ).rejects.toMatchObject({ code: "publication_blocked" });
    expect(store.head(firstDate)?.id).toBe(originalFirst.id);
    expect(store.head(secondDate)?.id).toBe(originalSecond.id);
    expect(store.editions.size).toBe(2);
    expect(store.publications.has("blocked-correction")).toBe(false);
  });

  it("records no-op requests without creating new revisions", async () => {
    const store = new MemoryStore();
    const service = new ChartService(store);
    store.days = [day(firstDate, [["a", 1n]])];
    const original = await publishExample(service, firstDate);
    const approver = approval("no-op", original.id);

    const correction = await service.correct(chart, firstDate, approver);
    expect(correction.editions).toEqual([]);
    expect(store.editions.size).toBe(1);
    expect(store.head(firstDate)?.state).toBe("finalized");
    await expect(service.correct(chart, firstDate, approver)).resolves.toEqual(
      correction,
    );
  });
});
