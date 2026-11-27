import { PayloadTooLargeException } from "@nestjs/common";

import {
  chartDate,
  csvObservation,
  externalId,
  observationFields,
  platform,
  type Candidate,
  type IntakePlan,
  type IntakeStatus,
  type Warning,
} from "./intake-preview.js";

export const maximumImportBytes = 48 * 1024;
export const maximumImportRows = 250;
export const observationColumns = [
  "platform",
  "externalId",
  "chartDate",
  "observedAt",
  "effectiveAt",
  "count",
  "seriesKey",
  "authorizationId",
  "evidenceRef",
] as const;

type RecordRow = { line: number; cells: string[] };
type ParseError = { line: number; message: string };
type CsvRecords = { records: RecordRow[]; error?: ParseError };

function csvRecords(csv: string): CsvRecords {
  if (Buffer.byteLength(csv) > maximumImportBytes)
    throw new PayloadTooLargeException();
  const text = csv.startsWith("\uFEFF") ? csv.slice(1) : csv;
  const records: RecordRow[] = [];
  let cells: string[] = [];
  let field = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  let line = 1;
  let start = line;
  const fail = (message: string): CsvRecords => ({
    records,
    error: { line: start, message },
  });
  function finishField() {
    cells.push(field);
    field = "";
    state = "plain";
  }
  function finishRow() {
    finishField();
    if (cells.some((cell) => cell.length > 0))
      records.push({ line: start, cells });
    if (records.length > maximumImportRows + 1)
      throw new PayloadTooLargeException();
    cells = [];
  }

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    const lineBreak = char === "\n" || char === "\r";
    if (state === "quoted") {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else state = "closed";
      } else if (lineBreak) {
        if (char === "\r" && text[index + 1] === "\n") index++;
        field += "\n";
        line++;
      } else field += char;
    } else if (char === ",") {
      finishField();
      if (cells.length > observationColumns.length)
        return fail("The row has too many columns.");
    } else if (lineBreak) {
      finishRow();
      if (char === "\r" && text[index + 1] === "\n") index++;
      start = ++line;
    } else if (state === "closed") {
      return fail(
        "A closing quote must be followed by a comma or a line break.",
      );
    } else if (char === '"') {
      if (field) return fail("A quote inside a field must be escaped.");
      state = "quoted";
    } else {
      field += char;
    }
    if (field.length > 256) return fail("A cell exceeds 256 characters.");
  }

  if (state === "quoted")
    return fail("The row contains an unclosed quoted field.");
  finishRow();
  return { records };
}

export type ImportRow = {
  row: number;
  platform: string | null;
  externalId: string | null;
  chartDate: string | null;
  count: string | null;
  status: IntakeStatus;
  dailyDelta: string | null;
  warnings: Warning[];
};

const diagnostics: Record<string, Warning> = {
  platform: {
    code: "invalid_platform",
    message: "Platform must be SPOTIFY or SOUNDCLOUD.",
  },
  externalId: {
    code: "invalid_identifier",
    message: "Enter the registered platform recording ID.",
  },
  chartDate: {
    code: "invalid_date",
    message: "Chart date must be a valid YYYY-MM-DD date.",
  },
  observedAt: {
    code: "invalid_observed_at",
    message: "Observed time must be a UTC ISO timestamp.",
  },
  effectiveAt: {
    code: "invalid_effective_at",
    message: "Effective time must be a UTC ISO timestamp or blank.",
  },
  count: {
    code: "invalid_count",
    message:
      "Use an exact nonnegative decimal value within the PostgreSQL BIGINT range.",
  },
  seriesKey: {
    code: "invalid_series",
    message: "Provide a counter series key of 1–128 characters.",
  },
  authorizationId: {
    code: "invalid_authorization",
    message:
      "Enter the source authorization UUID or leave it blank for fictional evidence.",
  },
  evidenceRef: {
    code: "invalid_evidence",
    message: "Provide an evidence reference of 1–256 characters.",
  },
};

function invalidRow(row: number, code: string, message: string): ImportRow {
  return {
    row,
    platform: null,
    externalId: null,
    chartDate: null,
    count: null,
    status: "invalid",
    dailyDelta: null,
    warnings: [{ code, message }],
  };
}

function visible<T>(
  parsed: { success: true; data: T } | { success: false },
): T | null {
  return parsed.success ? parsed.data : null;
}

export function readCsv(csv: string): {
  candidates: Candidate[];
  invalid: ImportRow[];
} {
  const { records, error } = csvRecords(csv);
  const [header, ...data] = records;
  if (
    !header ||
    header.cells.length !== observationColumns.length ||
    !observationColumns.every((name, index) => header.cells[index] === name)
  ) {
    return {
      candidates: [],
      invalid: [
        invalidRow(
          1,
          "invalid_header",
          "Use the header and column order from the observations template.",
        ),
      ],
    };
  }

  const candidates: Candidate[] = [];
  const invalid: ImportRow[] = [];
  for (const { line, cells } of data) {
    if (cells.length !== observationColumns.length) {
      invalid.push(
        invalidRow(line, "wrong_columns", "This row must have nine columns."),
      );
      continue;
    }
    const values = Object.fromEntries(
      observationColumns.map((name, index) => [name, cells[index]!.trim()]),
    );
    values.platform = values.platform!.toUpperCase();
    const parsed = csvObservation.safeParse({
      ...values,
      effectiveAt: values.effectiveAt || undefined,
      authorizationId: values.authorizationId || null,
    });
    if (parsed.success) {
      candidates.push({ row: line, input: parsed.data });
    } else {
      const warnings = parsed.error.issues.map(
        ({ path }) =>
          diagnostics[String(path[0])] ?? {
            code: "invalid_row",
            message: "The observation fields are invalid.",
          },
      );
      invalid.push({
        row: line,
        platform: visible(platform.safeParse(values.platform)),
        externalId: visible(externalId.safeParse(values.externalId)),
        chartDate: visible(chartDate.safeParse(values.chartDate)),
        count: visible(observationFields.count.safeParse(values.count)),
        status: "invalid",
        dailyDelta: null,
        warnings,
      });
    }
  }
  if (error)
    invalid.push(invalidRow(error.line, "malformed_csv", error.message));
  if (candidates.length === 0 && invalid.length === 0)
    invalid.push(
      invalidRow(
        header.line + 1,
        "empty_csv",
        "Add at least one data row to the template.",
      ),
    );
  return { candidates, invalid };
}

export function reportRow(plan: IntakePlan): ImportRow {
  const { input, review } = plan;
  return {
    row: plan.row,
    platform: "platform" in input ? input.platform : null,
    externalId: "externalId" in input ? input.externalId : null,
    chartDate: input.chartDate,
    count: input.count,
    status: review.status,
    dailyDelta: review.dailyDelta,
    warnings: review.warnings,
  };
}

export function summarize(rows: ImportRow[]) {
  const withCode = (code: string) =>
    rows.filter(({ warnings }) =>
      warnings.some((warning) => warning.code === code),
    ).length;
  const statusCount = (status: IntakeStatus) =>
    rows.filter((row) => row.status === status).length;
  const duplicates = statusCount("duplicate");
  const invalid =
    statusCount("invalid") +
    statusCount("conflict") +
    statusCount("regression");
  return {
    total: rows.length,
    valid: rows.length - duplicates - invalid,
    invalid,
    duplicates,
    unknownRecordings: withCode("unknown_recording"),
    invalidPlatforms:
      withCode("invalid_platform") + withCode("invalid_identifier"),
    invalidDates: rows.filter(({ warnings }) =>
      warnings.some((warning) =>
        [
          "invalid_date",
          "invalid_observed_at",
          "invalid_effective_at",
          "invalid_timestamp",
          "unregistered_date",
          "outside_window",
        ].includes(warning.code),
      ),
    ).length,
    invalidCounts: withCode("invalid_count"),
    anomalies: statusCount("gap") + statusCount("regression"),
    conflicts: statusCount("conflict"),
  };
}
