import { describe, expect, it } from "vitest";

import {
  assertEntryImportSize,
  decodeJournalImportBytes,
} from "./journal-import-bytes.js";
import {
  assertEntryImportCsvRowCount,
  assertEntryImportItemCount,
  assertEntryImportLineCount,
  assertEntryLineCount,
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_IMPORT_LINES,
  MAX_ENTRY_LINES,
  MAX_ENTRY_IMPORT_CSV_ROWS,
  MAX_ENTRY_IMPORT_SIZE,
} from "./entry-limits.js";
import { parseJournalTableCsv } from "./journal-table.js";

describe("journal import limits", () => {
  it("rejects oversized files before reading or parsing their contents", () => {
    expect(() => assertEntryImportSize(MAX_ENTRY_IMPORT_SIZE)).not.toThrow();
    expect(() => assertEntryImportSize(MAX_ENTRY_IMPORT_SIZE + 1)).toThrow(
      /size limit/,
    );
  });

  it("rejects malformed UTF-8 instead of silently replacing bytes", () => {
    expect(() => decodeJournalImportBytes(Uint8Array.of(0xc3, 0x28))).toThrow(
      /not valid UTF-8/,
    );
  });

  it("rejects oversized batches before normalizing every row", () => {
    expect(() =>
      assertEntryImportItemCount(MAX_ENTRY_IMPORT_ITEMS),
    ).not.toThrow();
    expect(() =>
      assertEntryImportItemCount(MAX_ENTRY_IMPORT_ITEMS + 1),
    ).toThrow(/too many entries/);
  });

  it("rejects an oversized compound entry before normalizing every line", () => {
    expect(() => assertEntryLineCount(MAX_ENTRY_LINES)).not.toThrow();
    expect(() => assertEntryLineCount(MAX_ENTRY_LINES + 1)).toThrow(
      /too many lines/,
    );
  });

  it("rejects an oversized total across otherwise bounded entries", () => {
    expect(() =>
      assertEntryImportLineCount(MAX_ENTRY_IMPORT_LINES),
    ).not.toThrow();
    expect(() =>
      assertEntryImportLineCount(MAX_ENTRY_IMPORT_LINES + 1),
    ).toThrow(/too many lines/);
  });

  it("stops reading a CSV at the row limit instead of holding every row of an oversized file", () => {
    expect(() =>
      assertEntryImportCsvRowCount(MAX_ENTRY_IMPORT_CSV_ROWS),
    ).not.toThrow();
    expect(() =>
      assertEntryImportCsvRowCount(MAX_ENTRY_IMPORT_CSV_ROWS + 1),
    ).toThrow(/too many rows/);
    const header = "日付,借方科目,借方金額,貸方科目,貸方金額,摘要";
    expect(() =>
      parseJournalTableCsv(
        `${header}${"\n".repeat(MAX_ENTRY_IMPORT_CSV_ROWS + 1)}`,
      ),
    ).toThrow(/too many rows/);
  });
});
