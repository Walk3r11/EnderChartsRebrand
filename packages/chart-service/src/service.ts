import { createHash } from "node:crypto";
import { rankChart } from "@endercharts/chart-engine";
import type { ChartKey, DailyResult } from "@endercharts/chart-engine";

import type {
  AuthoritativeState,
  Candidate,
  ChartStore,
  ChartTransaction,
  DayBasis,
  JsonValue,
  PublicationCommand,
  PublicationItem,
  PublicationRecord,
  StoredEdition,
} from "./ports.js";

const algorithmVersion = "phase-3-v1";
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

type AuthoritativeEdition = StoredEdition & { state: AuthoritativeState };

export type PublicationApproval = {
  actor: string;
  reason: string;
  requestKey: string;
  expectedEditionId: string | null;
  expectedPreviewDigest?: string;
};

type ErrorCode =
  "invalid_input" | "not_found" | "conflict" | "publication_blocked";

async function prepareCorrection(
  transaction: ChartTransaction,
  chart: ChartKey,
  fromDate: string,
  expectedEditionId: string,
) {
  const { days, published } = await transaction.loadTimeline(chart);
  const editions = authoritative(published);
  const anchor = editions.find((edition) => edition.date === fromDate);
  if (!anchor) {
    throw new ChartServiceError(
      "not_found",
      "Corrections require a published starting edition.",
    );
  }
  if (anchor.id !== expectedEditionId) {
    throw new ChartServiceError(
      "conflict",
      "The correction starting edition has changed.",
    );
  }

  const suffix = editions.filter((edition) => edition.date >= fromDate);
  const history = editions.filter((edition) => edition.date < fromDate);
  const changes: PublicationItem[] = [];
  const review: {
    prior: AuthoritativeEdition;
    candidate: StoredEdition;
    blocked: boolean;
  }[] = [];

  for (const prior of suffix) {
    const day = findDay(days, prior.date);
    const candidate = makeCandidate(chart, day, days, history);
    const blocked = !day.mayPublish || candidate.state !== "finalizable";
    if (!blocked && candidate.inputDigest === prior.inputDigest) {
      history.push(prior);
      continue;
    }

    const replacement = await transaction.saveEdition(candidate);
    review.push({ prior, candidate: replacement, blocked });
    // Later positions depend on this date's authoritative rank history.
    if (blocked) break;
    if (!matchesCandidate(replacement, candidate)) {
      throw new ChartServiceError(
        "conflict",
        "Stored correction candidate did not match its evidence.",
      );
    }
    changes.push({
      periodId: replacement.periodId,
      editionId: replacement.id,
      date: replacement.date,
      state: "corrected",
    });
    history.push({ ...replacement, state: "corrected" });
  }

  const expectedHeads = suffix.map(({ periodId, id }) => ({
    periodId,
    editionId: id,
  }));
  const blockedDate =
    review.find((item) => item.blocked)?.candidate.date ?? null;
  return {
    expectedHeads,
    changes,
    review,
    blockedDate,
    previewDigest: blockedDate
      ? null
      : digest({ chart, fromDate, expectedHeads, changes }),
  };
}

export class ChartServiceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChartServiceError";
  }
}

function compare(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function toJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (
    typeof value !== "object" ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError("Cannot serialize a non-JSON chart value.");
  }

  const entries = Object.entries(value).sort(([left], [right]) =>
    compare(left, right),
  );
  return Object.fromEntries(
    entries.map(([key, entry]) => [key, toJsonValue(entry)]),
  );
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(toJsonValue(value)))
    .digest("hex");
}

function orderedMetrics<Metric>(
  metrics: ReadonlyMap<string, Metric>,
): readonly (readonly [string, Metric])[] {
  return [...metrics].sort(([left], [right]) => compare(left, right));
}

function encodeDaily(result: DailyResult) {
  return {
    date: result.date,
    tracks: orderedMetrics(result.tracks),
    releases: orderedMetrics(result.releases),
    coverage: result.coverage,
  };
}

function validateDate(date: string): void {
  if (!isoDate.test(date)) {
    throw new ChartServiceError(
      "invalid_input",
      "Use a chart calendar date in YYYY-MM-DD form.",
    );
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new ChartServiceError(
      "invalid_input",
      "The chart calendar date does not exist.",
    );
  }
}

function validateApproval(approval: PublicationApproval): void {
  if (
    !approval.actor.trim() ||
    approval.actor.length > 128 ||
    !approval.reason.trim() ||
    approval.reason.length > 2_048 ||
    !approval.requestKey.trim() ||
    approval.requestKey.length > 128
  ) {
    throw new ChartServiceError(
      "invalid_input",
      "Actor, reason and request key are required.",
    );
  }
}

function findDay(days: readonly DayBasis[], date: string): DayBasis {
  const basis = days.find((day) => day.date === date);
  if (!basis)
    throw new ChartServiceError(
      "not_found",
      "No chart period exists for that date.",
    );
  return basis;
}

function authoritative(
  editions: readonly StoredEdition[],
): AuthoritativeEdition[] {
  return editions
    .filter(
      (edition): edition is AuthoritativeEdition =>
        edition.state === "finalized" || edition.state === "corrected",
    )
    .sort((left, right) => compare(left.date, right.date));
}

function makeCandidate(
  chartKey: ChartKey,
  target: DayBasis,
  timelineDays: readonly DayBasis[],
  published: readonly AuthoritativeEdition[],
): Candidate {
  const priorDays = timelineDays
    .filter((day) => day.date < target.date)
    .sort((left, right) => compare(left.date, right.date));
  const priorEditions = published.filter(
    (edition) => edition.date < target.date,
  );

  const ranked = rankChart({
    chart: chartKey,
    daily: target.result,
    dailyHistory: priorDays.map((day) => day.result),
    editions: priorEditions.map((edition) => ({
      chart: edition.chartKey,
      date: edition.date,
      status: edition.state,
      entries: edition.entries,
    })),
    ...(target.policy ? { provisionalPolicy: target.policy } : {}),
  });

  const basis = toJsonValue({
    algorithmVersion,
    chartKey,
    periodId: target.periodId,
    date: target.date,
    lineage: target.lineage,
    mayPublish: target.mayPublish,
    coveragePolicy: target.policy ?? null,
    dailyMetrics: encodeDaily(target.result),
    priorDays: priorDays.map((day) => ({
      periodId: day.periodId,
      date: day.date,
      evidenceDigest: digest({
        lineage: day.lineage,
        mayPublish: day.mayPublish,
        dailyMetrics: encodeDaily(day.result),
      }),
    })),
    priorEditions: priorEditions.map((edition) => ({
      id: edition.id,
      date: edition.date,
      periodId: edition.periodId,
      inputDigest: edition.inputDigest,
    })),
    resultDigest: digest(ranked),
  });

  return {
    chartKey,
    periodId: target.periodId,
    date: target.date,
    inputDigest: digest(basis),
    state: ranked.status,
    entries: ranked.entries,
    coverage: ranked.coverage,
    basis,
  };
}

function matchesCandidate(
  edition: StoredEdition,
  candidate: Candidate,
): boolean {
  return (
    edition.state === "finalizable" &&
    edition.inputDigest === candidate.inputDigest &&
    edition.periodId === candidate.periodId &&
    digest(edition.entries) === digest(candidate.entries) &&
    digest(edition.coverage) === digest(candidate.coverage) &&
    digest(edition.basis) === digest(candidate.basis)
  );
}

function assertFinalizable(candidate: Candidate, day: DayBasis): void {
  if (!day.mayPublish || candidate.state !== "finalizable") {
    throw new ChartServiceError(
      "publication_blocked",
      `Chart date ${candidate.date} does not pass the launch publication checks.`,
    );
  }
}

function commandFor(
  kind: PublicationCommand["kind"],
  chartKey: ChartKey,
  fromDate: string,
  approval: PublicationApproval,
  selectedEditionId: string | null,
): Omit<PublicationCommand, "expectedHeads"> {
  const { actor, reason, requestKey, expectedEditionId } = approval;
  const requestDigest = digest({
    kind,
    chartKey,
    fromDate,
    actor,
    reason,
    expectedEditionId,
    selectedEditionId,
    ...(approval.expectedPreviewDigest === undefined
      ? {}
      : { expectedPreviewDigest: approval.expectedPreviewDigest }),
  });

  return { kind, chartKey, fromDate, actor, reason, requestKey, requestDigest };
}

async function replay(
  transaction: ChartTransaction,
  command: Omit<PublicationCommand, "expectedHeads">,
): Promise<PublicationRecord | null> {
  const previous = await transaction.getPublicationByRequest(
    command.requestKey,
  );
  if (previous && previous.requestDigest !== command.requestDigest) {
    throw new ChartServiceError(
      "conflict",
      "The request key has already been used for another command.",
    );
  }
  return previous;
}

export class ChartService {
  constructor(private readonly store: ChartStore) {}

  async generate(chartKey: ChartKey, date: string): Promise<StoredEdition> {
    validateDate(date);
    return this.store.transaction(async (transaction) => {
      const { days, published } = await transaction.loadTimeline(
        chartKey,
        date,
      );
      const candidate = makeCandidate(
        chartKey,
        findDay(days, date),
        days,
        authoritative(published),
      );
      return transaction.saveEdition(candidate);
    });
  }

  async publish(
    chartKey: ChartKey,
    date: string,
    editionId: string,
    approval: PublicationApproval,
  ): Promise<PublicationRecord> {
    validateDate(date);
    validateApproval(approval);
    const command = commandFor("publish", chartKey, date, approval, editionId);

    return this.store.transaction(async (transaction) => {
      const previous = await replay(transaction, command);
      if (previous) return previous;

      const edition = await transaction.getEdition(editionId);
      if (edition?.chartKey !== chartKey || edition.date !== date) {
        throw new ChartServiceError(
          "not_found",
          "No matching chart edition exists.",
        );
      }

      const { days, published } = await transaction.loadTimeline(chartKey);
      const history = authoritative(published);
      const day = findDay(days, date);
      if (
        approval.expectedEditionId !== null ||
        history.some((item) => item.date >= date)
      ) {
        throw new ChartServiceError(
          "conflict",
          "An original publication requires an empty head and chronological publication.",
        );
      }

      const candidate = makeCandidate(chartKey, day, days, history);
      assertFinalizable(candidate, day);
      if (!matchesCandidate(edition, candidate)) {
        throw new ChartServiceError(
          "conflict",
          "Chart inputs changed after generation.",
        );
      }

      return transaction.publishBatch(
        [
          {
            periodId: day.periodId,
            editionId: edition.id,
            date,
            state: "finalized",
          },
        ],
        {
          ...command,
          expectedHeads: [{ periodId: day.periodId, editionId: null }],
        },
      );
    });
  }

  async previewCorrection(
    chartKey: ChartKey,
    fromDate: string,
    expectedEditionId: string,
  ) {
    validateDate(fromDate);
    return this.store.transaction((transaction) =>
      prepareCorrection(transaction, chartKey, fromDate, expectedEditionId),
    );
  }

  async correct(
    chartKey: ChartKey,
    fromDate: string,
    approval: PublicationApproval,
  ): Promise<PublicationRecord> {
    validateDate(fromDate);
    validateApproval(approval);
    const command = commandFor("correct", chartKey, fromDate, approval, null);

    return this.store.transaction(async (transaction) => {
      const previous = await replay(transaction, command);
      if (previous) return previous;

      if (approval.expectedEditionId === null) {
        throw new ChartServiceError(
          "conflict",
          "A starting edition is required.",
        );
      }
      const plan = await prepareCorrection(
        transaction,
        chartKey,
        fromDate,
        approval.expectedEditionId,
      );
      if (plan.blockedDate) {
        throw new ChartServiceError(
          "publication_blocked",
          `Chart date ${plan.blockedDate} does not pass the launch publication checks.`,
        );
      }
      if (
        approval.expectedPreviewDigest !== undefined &&
        approval.expectedPreviewDigest !== plan.previewDigest
      ) {
        throw new ChartServiceError(
          "conflict",
          "Correction inputs changed after review.",
        );
      }

      return transaction.publishBatch(plan.changes, {
        ...command,
        expectedHeads: plan.expectedHeads,
      });
    });
  }
}
