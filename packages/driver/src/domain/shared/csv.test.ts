import { describe, expect, it } from "vitest";

import {
  formatCsv,
  isBlankCsvRow,
  parseCsv,
  protectSpreadsheetFormula,
  stripByteOrderMark,
  unprotectSpreadsheetFormula,
} from "./csv.js";

describe("formatCsv", () => {
  it.each([
    '"',
    'A4 "特売"',
    "a,b",
    "1 行目\n2 行目",
    "1 行目\r\n2 行目",
    "普通の摘要",
    "",
  ])("writes %j so that it is read back unchanged", (value) => {
    const rows = [["日付", value, "末尾"]];
    const read = parseCsv(stripByteOrderMark(formatCsv(rows)), () => {});
    expect(read.filter((row) => !isBlankCsvRow(row))).toEqual(rows);
  });
});

describe("spreadsheet formula guard", () => {
  it.each([
    "=SUM(A1)",
    "+1",
    "-割引",
    "@cell",
    "＝全角",
    "＋全角",
    "－全角",
    "＠全角",
    "'=already quoted",
    "''-two quotes",
    "'plain quote",
    "普通の摘要",
    "",
  ])(
    "writes %j so a spreadsheet does not run it and reads it back unchanged",
    (value) => {
      const written = protectSpreadsheetFormula(value);
      expect(/^[=+\-@＝＋－＠]/.test(written)).toBe(false);
      expect(unprotectSpreadsheetFormula(written)).toBe(value);
    },
  );
});
