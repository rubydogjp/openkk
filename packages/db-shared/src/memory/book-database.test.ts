import { afterEach, describe, expect, it, vi } from "vitest";

import type { DbSnapshot, EntryDbRecord } from "@rubydogjp/openkk-engine";

import { closeTestBooks, seededBookBytes } from "../../test-support/books.js";
import {
  bookFileWithSoundIndexes,
  initializeSqliteWasm,
  loadBytesInto,
  serializedBytes,
} from "./book-database.js";
import { openMemoryBook } from "./memory-book.js";

const USER = "user-1";
const ENTRY_INDEX = "idx_entries_fp_date_created";

afterEach(() => {
  closeTestBooks();
  vi.restoreAllMocks();
});

function entry(id: string, date: string): EntryDbRecord {
  const line = (side: "debit" | "credit", bookAccountId: string) => ({
    id: `${id}-${side}`,
    side,
    bookAccountId,
    amount: 1000,
    partnerName: "",
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  });
  return {
    id,
    userId: USER,
    fiscalPeriodId: "fp-2026",
    date,
    description: id,
    localId: null,
    businessRate: 1,
    lines: [line("debit", "acct_cash"), line("credit", "acct_sales")],
    createdAt: `${date}T00:00:00.000Z`,
    updatedAt: `${date}T00:00:00.000Z`,
  };
}

const SEED: DbSnapshot = {
  fiscalPeriods: [
    {
      id: "fp-2026",
      userId: USER,
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "journalizing",
      archiveStatus: "active",
      archivedAt: null,
      openingBalancesCompleted: true,
      documentsReceivedCompleted: false,
      masterSetId: "jp-2026",
      opening: { balanceLines: [], journals: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  entries: [entry("e-1", "2026-03-01"), entry("e-2", "2026-02-01")],
  fixedAssets: [],
};

async function withIndexDefinedAs(
  bytes: Uint8Array,
  definition: string,
): Promise<Uint8Array> {
  const sqlite3 = await initializeSqliteWasm();
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    loadBytesInto(sqlite3, database, bytes);
    database.exec("PRAGMA writable_schema = ON");
    database.exec({
      sql: "UPDATE sqlite_master SET sql = ? WHERE name = ?",
      bind: [definition, ENTRY_INDEX],
    });
    database.exec("PRAGMA writable_schema = OFF");
    return serializedBytes(sqlite3, database);
  } finally {
    database.close();
  }
}

describe("bookFileWithSoundIndexes", () => {
  it("rebuilds indexes that do not match their tables, so every entry is read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const damaged = await withIndexDefinedAs(
      await seededBookBytes(SEED),
      `CREATE INDEX ${ENTRY_INDEX} ON entries(fiscal_period_id, created_at, date)`,
    );

    const book = await openMemoryBook(await bookFileWithSoundIndexes(damaged));
    try {
      expect(
        (await book.db.entries.getAll("fp-2026"))
          .map((stored) => stored.id)
          .sort(),
      ).toEqual(["e-1", "e-2"]);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining("they were rebuilt"),
      );
    } finally {
      book.close();
    }
  });

  it("refuses a book whose indexes do not match and cannot be rebuilt, instead of reading through them", async () => {
    const damaged = await withIndexDefinedAs(
      await seededBookBytes(SEED),
      `CREATE UNIQUE INDEX ${ENTRY_INDEX} ON entries(fiscal_period_id)`,
    );

    await expect(bookFileWithSoundIndexes(damaged)).rejects.toMatchObject({
      problem: "invalid_content",
    });
  });
});
