import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { BookFileFormatError } from "../../sql/book-file-checks.js";
import { MAX_BOOK_FILE_BYTES, openMemoryBook } from "../memory-book.js";
import type {
  EntryDbRecord,
  FiscalPeriodDbRecord,
} from "@rubydogjp/openkk-engine";

import {
  bookBytesAsTheLastReleaseWroteThem,
  closeTestBooks,
  seededBookBytes,
  tempBookPath,
} from "../../../test-support/books.js";
import {
  MAX_FISCAL_PERIODS_IN_A_BOOK_FILE,
  splitBookFile,
} from "../book-file.js";
import {
  splitLegacyBookFilePeriods,
  splitLegacyDatabaseFilePeriods,
} from "./legacy-book-split.js";

afterEach(closeTestBooks);

const USER = "user-1";
const TIMEOUT_FOR_A_DATABASE_OF_A_HUNDRED_PERIODS_MS = 30_000;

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
const NOT_A_RECORD_SQL =
  "UPDATE fiscal_periods SET data = 'not a record' WHERE id = ?";

async function storedEntryIdsOf(
  bytes: Uint8Array,
  fiscalPeriodId: string,
): Promise<string[]> {
  const book = await openMemoryBook(bytes);
  try {
    return (await book.db.entries.getAll(fiscalPeriodId)).map(
      (entry) => entry.id,
    );
  } finally {
    book.close();
  }
}

describe("splitLegacyBookFilePeriods", () => {
  it("leaves out the entries made at closing from a period that is not closed, as the other ways in do, and keeps them in a closed one", async () => {
    const madeAtClosing = (
      fiscalPeriodId: string,
      year: number,
    ): EntryDbRecord => ({
      id: `made-at-closing-${fiscalPeriodId}`,
      userId: USER,
      fiscalPeriodId,
      date: `${year}-12-31`,
      description: "本締めで作る仕訳",
      localId: "virtual:virtual-fixed-asset-fa-1",
      businessRate: 1,
      lines: [
        {
          id: `debit-${fiscalPeriodId}`,
          side: "debit",
          bookAccountId: "acct_depreciation",
          amount: 99999,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
        {
          id: `credit-${fiscalPeriodId}`,
          side: "credit",
          bookAccountId: "acct_equipment",
          amount: 99999,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "",
        },
      ],
      createdAt: "2025-12-31T00:00:00.000Z",
      updatedAt: "2025-12-31T00:00:00.000Z",
    });
    const open = seedPeriod("fp-open", 2026);
    const closed = {
      ...seedPeriod("fp-closed", 2025),
      phase: "post_closing" as const,
    };
    const bytes = await seededBookBytes({
      fiscalPeriods: [open, closed],
      entries: [
        madeAtClosing("fp-open", 2026),
        madeAtClosing("fp-closed", 2025),
      ],
      fixedAssets: [],
    });

    const split = await splitLegacyBookFilePeriods(bytes, USER);
    const entriesOf = async (fiscalPeriodId: string) => {
      const period = split.periods.find(
        (item) => item.fiscalPeriod.id === fiscalPeriodId,
      );
      return {
        records: period?.entries.map((entry) => entry.id),
        stored: await storedEntryIdsOf(period!.bytes, fiscalPeriodId),
      };
    };

    expect(await entriesOf("fp-open")).toEqual({ records: [], stored: [] });
    expect(await entriesOf("fp-closed")).toEqual({
      records: ["made-at-closing-fp-closed"],
      stored: ["made-at-closing-fp-closed"],
    });
  });

  it("splits out the periods it can read and names the one it cannot", async () => {
    const bytes = await bookBytesWithChangedRows(
      [
        seedPeriod("fp-2025", 2025),
        seedPeriod("fp-2026", 2026),
        seedPeriod("fp-2027", 2027),
      ],
      [{ sql: UNKNOWN_PHASE_SQL, id: "fp-2026" }],
    );

    const split = await splitLegacyBookFilePeriods(bytes, USER);

    expect(split.periods.map(({ fiscalPeriod }) => fiscalPeriod.id)).toEqual([
      "fp-2025",
      "fp-2027",
    ]);
    expect(
      split.unreadable.map(({ fiscalPeriodId, name, startDate, endDate }) => ({
        fiscalPeriodId,
        name,
        startDate,
        endDate,
      })),
    ).toEqual([
      {
        fiscalPeriodId: "fp-2026",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
    ]);
    for (const period of split.periods) {
      expect(
        (await splitBookFile(period.bytes, USER)).periods.map(
          ({ fiscalPeriod }) => fiscalPeriod.id,
        ),
      ).toEqual([period.fiscalPeriod.id]);
    }
  });

  it("tells the change stamp each split-out book holds", async () => {
    const bytes = await seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2025", 2025), seedPeriod("fp-2026", 2026)],
      entries: [],
      fixedAssets: [],
    });
    const single = await seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2027", 2027)],
      entries: [],
      fixedAssets: [],
    });

    for (const { source, fiscalPeriodIds } of [
      { source: bytes, fiscalPeriodIds: ["fp-2025", "fp-2026"] },
      { source: single, fiscalPeriodIds: ["fp-2027"] },
    ]) {
      const { periods } = await splitLegacyBookFilePeriods(source, USER);
      expect(periods.map(({ fiscalPeriod }) => fiscalPeriod.id)).toEqual(
        fiscalPeriodIds,
      );
      for (const period of periods) {
        const book = await openMemoryBook(period.bytes);
        try {
          expect(book.lastChangedAt()).toBe(period.bookLastChangedAt);
        } finally {
          book.close();
        }
      }
    }
  });

  it("leaves the name empty when the stored period is not a record", async () => {
    const bytes = await bookBytesWithChangedRows(
      [seedPeriod("fp-2025", 2025), seedPeriod("fp-2026", 2026)],
      [
        { sql: UNKNOWN_PHASE_SQL, id: "fp-2025" },
        { sql: NOT_A_RECORD_SQL, id: "fp-2026" },
      ],
    );

    const split = await splitLegacyBookFilePeriods(bytes, USER);

    expect(split.periods).toEqual([]);
    expect(
      split.unreadable.map(({ fiscalPeriodId, name }) => [
        fiscalPeriodId,
        name,
      ]),
    ).toEqual([
      ["fp-2025", "2025年分"],
      ["fp-2026", null],
    ]);
  });

  it("answers one unreadable period without an id for bytes that are not a book", async () => {
    const split = await splitLegacyBookFilePeriods(
      new TextEncoder().encode("this is not a database"),
      USER,
    );

    expect(split.periods).toEqual([]);
    expect(split.unreadable).toHaveLength(1);
    expect(split.unreadable[0]).toMatchObject({
      fiscalPeriodId: null,
      name: null,
      startDate: null,
      endDate: null,
    });
    expect(split.unreadable[0]?.error).toBeInstanceOf(BookFileFormatError);
  });
});

describe("splitLegacyDatabaseFilePeriods", () => {
  const daysOf2026 = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const day = new Date(Date.UTC(2026, 0, 1 + index))
        .toISOString()
        .slice(0, 10);
      return {
        ...seedPeriod(`fp-${index}`, 2026),
        startDate: day,
        endDate: day,
        name: `${index}`,
      };
    });

  it("splits the database of a legacy release as the move does, and leaves a book of this version to the usual import", async () => {
    const seed = {
      fiscalPeriods: [seedPeriod("fp-2025", 2025), seedPeriod("fp-2026", 2026)],
      entries: [],
      fixedAssets: [],
    };
    const legacy = await bookBytesAsTheLastReleaseWroteThem(seed, []);

    const split = await splitLegacyDatabaseFilePeriods(legacy, USER);

    const asTheMoveSplits = await splitLegacyBookFilePeriods(legacy, USER);
    expect(split?.periods.map(({ fiscalPeriod }) => fiscalPeriod)).toEqual(
      asTheMoveSplits.periods.map(({ fiscalPeriod }) => fiscalPeriod),
    );
    expect(split?.periods.map(({ fiscalPeriod }) => fiscalPeriod.id)).toEqual([
      "fp-2025",
      "fp-2026",
    ]);
    expect(split?.unreadable).toEqual([]);
    expect(
      await splitLegacyDatabaseFilePeriods(await seededBookBytes(seed), USER),
    ).toBeNull();
  });

  it("splits as the move does a database of a legacy release whose periods cannot be listed, naming nothing it could read", async () => {
    const withoutPeriods = await bookBytesAsTheLastReleaseWroteThem(
      { fiscalPeriods: [], entries: [], fixedAssets: [] },
      ["DROP TABLE fiscal_periods"],
    );

    const split = await splitLegacyDatabaseFilePeriods(withoutPeriods, USER);

    expect(split?.periods).toEqual([]);
    expect(
      split?.unreadable.map(({ fiscalPeriodId }) => fiscalPeriodId),
    ).toEqual([null]);
  });

  it(
    "refuses a database of a legacy release holding more periods than a book file may, and a file larger than a book file may be",
    async () => {
      const crowded = await bookBytesAsTheLastReleaseWroteThem(
        {
          fiscalPeriods: daysOf2026(MAX_FISCAL_PERIODS_IN_A_BOOK_FILE + 1),
          entries: [],
          fixedAssets: [],
        },
        [],
      );
      const full = await bookBytesAsTheLastReleaseWroteThem(
        {
          fiscalPeriods: daysOf2026(MAX_FISCAL_PERIODS_IN_A_BOOK_FILE),
          entries: [],
          fixedAssets: [],
        },
        [],
      );

      await expect(
        splitLegacyDatabaseFilePeriods(crowded, USER),
      ).rejects.toMatchObject({ problem: "too_large" });
      expect(
        (await splitLegacyDatabaseFilePeriods(full, USER))?.periods,
      ).toHaveLength(MAX_FISCAL_PERIODS_IN_A_BOOK_FILE);
      await expect(
        splitLegacyDatabaseFilePeriods(
          new Uint8Array(MAX_BOOK_FILE_BYTES + 1),
          USER,
        ),
      ).rejects.toMatchObject({ problem: "too_large" });
    },
    TIMEOUT_FOR_A_DATABASE_OF_A_HUNDRED_PERIODS_MS,
  );
});
