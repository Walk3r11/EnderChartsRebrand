import { PayloadTooLargeException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import {
  maximumImportRows,
  observationColumns,
  readCsv,
} from "../src/admin/intake-csv.js";

const header = observationColumns.join(",");
const row =
  'SPOTIFY,fictional,2025-01-01,2025-01-02T00:03:00Z,,9007199254740993,fixture,,"Receipt ""A"", field test"';

describe("bounded observation CSV", () => {
  it("accepts a BOM, CRLF, escaped quotes, quoted commas and exact large integers", () => {
    const parsed = readCsv(`\uFEFF${header}\r\n${row}\r\n`);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.candidates).toMatchObject([
      {
        row: 2,
        input: {
          evidenceRef: 'Receipt "A", field test',
          count: "9007199254740993",
        },
      },
    ]);
  });

  it("reports malformed CSV at the line of the broken field", () => {
    const parsed = readCsv(`${header}\n${row}\n"unclosed`);
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.invalid[0]).toMatchObject({
      row: 3,
      status: "invalid",
      warnings: [{ code: "malformed_csv" }],
    });
  });

  it("bounds total rows and decoded UTF-8 bytes independently", () => {
    expect(() =>
      readCsv(
        [header, ...Array<string>(maximumImportRows + 1).fill(row)].join("\n"),
      ),
    ).toThrow(PayloadTooLargeException);
    expect(() => readCsv("€".repeat(20_000))).toThrow(PayloadTooLargeException);
  });
});
