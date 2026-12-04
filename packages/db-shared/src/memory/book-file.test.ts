import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import type {
  EntryDbRecord,
  FiscalPeriodDbRecord,
} from "@rubydogjp/openkk-engine";

import {
  closeTestBooks,
  seededBookBytes,
  tempBookPath,
} from "../../test-support/books.js";
import {
  MAX_FISCAL_PERIODS_IN_A_BOOK_FILE,
  splitBookFile,
} from "./book-file.js";
import { openMemoryBook } from "./memory-book.js";

afterEach(closeTestBooks);

const USER = "user-1";

function seedPeriod(id: string, year: number): FiscalPeriodDbRecord {
  return {
    id,
    userId: USER,
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    phase: "journalizing",
    archiveStatus: "active",
    archivedAt: null,
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    opening: { balanceLines: [], journals: [] },
    createdAt: `${year}-01-01T00:00:00.000Z`,
    updatedAt: `${year}-01-01T00:00:00.000Z`,
  };
}

async function bookBytesWithChangedRows(
  periods: FiscalPeriodDbRecord[],
  changes: ReadonlyArray<{ sql: string; id: string }>,
): Promise<Uint8Array> {
  const bytes = await seededBookBytes({
    fiscalPeriods: periods,
    entries: [],
    fixedAssets: [],
  });
  const filePath = tempBookPath();
  fs.writeFileSync(filePath, bytes);
  const database = new DatabaseSync(filePath);
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    for (const { sql, id } of changes) database.prepare(sql).run(id);
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

const UNKNOWN_PHASE_SQL =
  "UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'unknown_phase') WHERE id = ?";

describe("splitBookFile", () => {
  it("leaves out the entries made at closing from a period that is not closed yet, and keeps the others", async () => {
    const madeAtClosing: EntryDbRecord = {
      id: "entry-made-at-closing",
      userId: USER,
      fiscalPeriodId: "fp-2026",
      date: "2026-12-31",
      description: "本締めで作る仕訳",
      localId: "virtual:virtual-fixed-asset-fa-1",
      businessRate: 1,
      lines: [
        {
          id: "line-debit",
          side: "debit",
          bookAccountId: "acct_depreciation",
          amount: 1000,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
        {
          id: "line-credit",
          side: "credit",
          bookAccountId: "acct_equipment",
          amount: 1000,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
      ],
      createdAt: "2026-12-31T00:00:00.000Z",
      updatedAt: "2026-12-31T00:00:00.000Z",
    };
    const ordinary: EntryDbRecord = {
      ...madeAtClosing,
      id: "entry-typed",
      description: "手で入れた仕訳",
      localId: null,
    };
    const bytes = await seededBookBytes({
      fiscalPeriods: [{ ...seedPeriod("fp-2026", 2026), phase: "pre_closing" }],
      entries: [madeAtClosing, ordinary],
      fixedAssets: [],
    });

    const {
      periods: [period],
    } = await splitBookFile(bytes, USER);
    expect(period?.entries.map((entry) => entry.id)).toEqual(["entry-typed"]);
    const { periods: reopened } = await splitBookFile(period!.bytes, USER);
    expect(reopened[0]?.entries.map((entry) => entry.id)).toEqual([
      "entry-typed",
    ]);
  });

  it("keeps the entries made at closing in a closed period, in its records and in the book it rebuilds", async () => {
    const madeAtClosing: EntryDbRecord = {
      id: "entry-made-at-closing",
      userId: USER,
      fiscalPeriodId: "fp-2026",
      date: "2026-12-31",
      description: "本締めで作った仕訳",
      localId: "virtual:virtual-fixed-asset-fa-1",
      businessRate: 1,
      lines: [
        {
          id: "line-debit",
          side: "debit",
          bookAccountId: "acct_depreciation",
          amount: 1000,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
        {
          id: "line-credit",
          side: "credit",
          bookAccountId: "acct_equipment",
          amount: 1000,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
      ],
      createdAt: "2026-12-31T00:00:00.000Z",
      updatedAt: "2026-12-31T00:00:00.000Z",
    };
    const bytes = await seededBookBytes({
      fiscalPeriods: [
        { ...seedPeriod("fp-2026", 2026), phase: "post_closing" },
      ],
      entries: [madeAtClosing],
      fixedAssets: [],
    });

    const {
      periods: [period],
    } = await splitBookFile(bytes, USER);
    expect(period?.entries.map((entry) => entry.localId)).toEqual([
      "virtual:virtual-fixed-asset-fa-1",
    ]);
    const reopened = await openMemoryBook(period!.bytes);
    try {
      expect(
        (await reopened.db.entries.getAll("fp-2026")).map(
          (entry) => entry.localId,
        ),
      ).toEqual(["virtual:virtual-fixed-asset-fa-1"]);
    } finally {
      reopened.close();
    }
  });

  it("rebuilds only the periods of the owner, tells that the file holds periods of another user, and refuses a book with more periods than a book file may hold", async () => {
    const mine = seedPeriod("fp-2025", 2025);
    const theirs = { ...seedPeriod("fp-2026", 2026), userId: "another-user" };
    const bytes = await seededBookBytes({
      fiscalPeriods: [mine, theirs],
      entries: [],
      fixedAssets: [],
    });

    const split = await splitBookFile(bytes, USER);
    expect(split.periods.map(({ fiscalPeriod }) => fiscalPeriod.id)).toEqual([
      "fp-2025",
    ]);
    expect(split.holdsPeriodsOfAnotherUser).toBe(true);

    const crowded = await seededBookBytes({
      fiscalPeriods: Array.from(
        { length: MAX_FISCAL_PERIODS_IN_A_BOOK_FILE + 1 },
        (_, index) => {
          const day = new Date(Date.UTC(2026, 0, 1 + index))
            .toISOString()
            .slice(0, 10);
          return {
            ...seedPeriod(`fp-${index}`, 2026),
            startDate: day,
            endDate: day,
            name: `${index}`,
          };
        },
      ),
      entries: [],
      fixedAssets: [],
    });
    await expect(splitBookFile(crowded, USER)).rejects.toMatchObject({
      problem: "too_large",
    });
  });

  it("refuses the whole book when one period cannot be read", async () => {
    const bytes = await bookBytesWithChangedRows(
      [seedPeriod("fp-2025", 2025), seedPeriod("fp-2026", 2026)],
      [{ sql: UNKNOWN_PHASE_SQL, id: "fp-2026" }],
    );

    await expect(splitBookFile(bytes, USER)).rejects.toThrow();
  });
});
