import { applyDecorators } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";
import { z } from "zod";

const uuid = z.string().meta({ format: "uuid" });
const day = z.iso.date();
const timestamp = z.iso.datetime();
const boundedText = (max: number) => z.string().min(1).max(max);
const reason = boundedText(2048);
const count = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .nullable();
const chart = z.enum(["ender-hot-100", "ender-200"]);

const methodologyPeriod = z.strictObject({ date: day, methodologyId: uuid });
const generate = z.strictObject({ date: day });
const publish = z.strictObject({
  date: day,
  editionId: uuid,
  requestKey: boundedText(128),
  reason,
  expectedEditionId: uuid.nullable().optional(),
});
const correct = z.strictObject({
  fromDate: day,
  requestKey: boundedText(128),
  reason,
  expectedEditionId: uuid,
});
const append = z.strictObject({
  recordingId: uuid,
  boundaryId: uuid,
  source: z.enum(["manual", "fixture"]).optional(),
  sourceKey: boundedText(128),
  seriesKey: boundedText(128),
  count: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,18})$/)
    .meta({
      description: "Exact count up to signed PostgreSQL BIGINT maximum.",
    })
    .nullable(),
  observedAt: timestamp,
  effectiveAt: timestamp.optional(),
  timeBasis: z.enum(["observed", "source_as_of"]).optional(),
  validationStatus: z
    .enum(["valid", "invalid", "stale", "unavailable"])
    .optional(),
  evidenceRef: boundedText(256),
  authorizationId: uuid.nullish().meta({
    description:
      "Required for manual observations. Fixture observations use null or omission.",
  }),
});
const authorizeSource = z.strictObject({
  recordingId: uuid,
  seriesKey: boundedText(128),
  validFrom: timestamp,
  validUntil: timestamp.nullish(),
  evidenceRef: boundedText(256),
  mayPublish: z.boolean(),
});
const selection = z.strictObject({
  observationId: uuid.nullable(),
  expectedDecisionId: uuid.nullable(),
  reason,
});
export const chartRequests = {
  methodologyPeriod,
  generate,
  publish,
  correct,
  append,
  authorizeSource,
  selection,
};

const publication = {
  editionId: uuid,
  date: day,
  methodologyVersion: z.number().int(),
  correctionReason: z.string().nullable(),
};
const publishedStatus = z.enum(["finalized", "corrected"]);
const optionalInteger = z.number().int().nullable();
const streamCounts = z.strictObject({
  spotify: count,
  soundcloud: count,
  combined: count,
});
const ranks = {
  previousRank: optionalInteger,
  previousRankDate: day.nullable(),
  peakRank: optionalInteger,
  rankChange: optionalInteger,
  daysOnChart: optionalInteger,
  daysAtNumberOne: optionalInteger,
  debut: z.boolean(),
  reentry: z.boolean(),
  sevenDayStreams: count,
  streams: streamCounts,
  lifetime: streamCounts,
  gained: streamCounts,
};
const totals = z.strictObject({
  expected: optionalInteger,
  verified: optionalInteger,
});
const edition = z.strictObject({
  ...publication,
  chart,
  status: publishedStatus,
  publishedAt: timestamp,
  coverage: z.strictObject({
    recordings: totals,
    tracks: totals,
    releases: totals,
  }),
  items: z.array(
    z.strictObject({
      rank: z.number().int(),
      subject: z.strictObject({
        id: uuid,
        type: z.enum(["track", "release-family"]),
        slug: z.string(),
        title: z.string(),
      }),
      ...ranks,
    }),
  ),
  nextAfterRank: optionalInteger,
});
const archive = z.strictObject({
  chart,
  items: z.array(z.strictObject({ ...publication, status: publishedStatus })),
  nextBefore: day.nullable(),
});
const historyRow = z.strictObject({
  ...publication,
  editionStatus: publishedStatus,
});
const historyBase = z.strictObject({
  subjectId: uuid,
  chart,
  nextBefore: day.nullable(),
});
const rankHistory = historyBase.extend({
  items: z.array(historyRow.extend({ rank: z.number().int(), ...ranks })),
});
const streamHistory = historyBase.extend({
  items: z.array(
    historyRow.extend({
      status: z.enum(["verified", "baseline", "unavailable"]),
      streams: streamCounts,
      lifetime: streamCounts,
    }),
  ),
});
export const chartResponses = { edition, archive, rankHistory, streamHistory };

const pageLimit = {
  name: "limit",
  required: false,
  schema: { type: "integer", minimum: 1, maximum: 100, default: 30 },
} as const;

export function ApiChartPage(field: "afterRank" | "before") {
  return applyDecorators(
    ApiQuery(pageLimit),
    ApiQuery({
      name: field,
      required: false,
      schema:
        field === "afterRank"
          ? { type: "integer", minimum: 0, maximum: 200, default: 0 }
          : { type: "string", format: "date" },
    }),
  );
}
