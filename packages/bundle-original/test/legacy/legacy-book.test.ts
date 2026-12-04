import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openPeriodBooks,
  readStoredBookNamesForLegacyMove,
  type PeriodBooks,
  type BookStore,
  openMemoryBook,
} from "@rubydogjp/openkk-db-shared/memory";
import { createMemoryBookStore } from "../../../db-shared/test-support/books.js";
import { openBookFile } from "../../../file-adapter/src/index.js";
import { createInAppBookFiles } from "@rubydogjp/openkk-driver";

import {
  createLegacyBook,
  createLegacyBookWatchRecordStore,
  LEGACY_FINGERPRINT_FORMAT,
  createLegacyMergedFiscalPeriodsRecord,
  createLegacySetAsideFiscalPeriodsRecord,
  createLegacyUnmovedFiscalPeriodsRecord,
  splitLegacyDatabaseIntoPeriods,
  type LegacyBookDependencies,
} from "../../app/legacy/legacy-book";
import { fingerprintLegacyBytes } from "../../app/legacy/legacy-fingerprint";

const USER = "openkk-original-user";
const WATCH_KEY = "openkk.legacy-book.watch";
const tempDirs: string[] = [];
const openAdapters: PeriodBooks[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const line = {
  partnerName: "",
  taxCategoryId: "tax_out_of_scope",
  businessCategoryId: "",
};

async function legacyDatabaseFile(periodCount: number): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-legacy-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "openkk.sqlite3");
  const legacy = await openBookFile(filePath, null);
  const periodIdsInCreationOrder: string[] = [];
  for (let index = 0; index < periodCount; index += 1) {
    const year = 2025 + index;
    const period = await legacy.db.fiscalPeriods.create(USER, {
      name: `${year}年分`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
    });
    periodIdsInCreationOrder.push(period.id);
    await legacy.db.fiscalPeriods.start(period.id);
    await legacy.db.entries.create(USER, period.id, {
      date: `${year}-06-01`,
      description: `${year}年の売上`,
      localId: null,
      businessRate: 1,
      lines: [
        { ...line, side: "debit", bookAccountId: "acct_cash", amount: year },
        { ...line, side: "credit", bookAccountId: "acct_sales", amount: year },
      ],
    });
  }
  legacy.close();
  createdAtDistinctTimes(filePath, periodIdsInCreationOrder);
  return filePath;
}

function createdAtDistinctTimes(
  filePath: string,
  periodIdsInCreationOrder: readonly string[],
): void {
  const database = new DatabaseSync(filePath);
  try {
    const delay = database.prepare(
      "UPDATE fiscal_periods SET created_at = created_at + ? WHERE id = ?",
    );
    periodIdsInCreationOrder.forEach((id, index) => delay.run(index, id));
  } finally {
    database.close();
  }
}

async function legacyDatabaseBytes(periodCount: number): Promise<Uint8Array> {
  return new Uint8Array(fs.readFileSync(await legacyDatabaseFile(periodCount)));
}

const UNREADABLE_PHASE_SQL =
  "UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'unknown_phase') WHERE json_extract(data, '$.name') = ?";
const BLANK_DESCRIPTION_SQL =
  "UPDATE entries SET description = '' WHERE fiscal_period_id = (SELECT id FROM fiscal_periods WHERE json_extract(data, '$.name') = ?)";
const SET_ASIDE_FISCAL_PERIODS_KEY =
  "openkk.legacy-book.set-aside-fiscal-periods";
const UNREADABLE_ROW_SQL =
  "UPDATE fiscal_periods SET data = 'not a record' WHERE json_extract(data, '$.name') = ?";

async function legacyDatabaseBytesWithUnreadable(
  periodCount: number,
  unreadable: ReadonlyArray<{ name: string; sql: string }>,
): Promise<Uint8Array> {
  const filePath = await legacyDatabaseFile(periodCount);
  const database = new DatabaseSync(filePath);
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    for (const { name, sql } of unreadable) database.prepare(sql).run(name);
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

function setup(
  legacyBytes: Uint8Array | null,
  overrides: Partial<LegacyBookDependencies>,
) {
  const state = { moved: false, nextBook: 1 };
  const dependencies: LegacyBookDependencies = {
    marker: {
      isMoved: async () => state.moved,
      markMoved: async () => {
        state.moved = true;
      },
    },
    unmovedFiscalPeriodsRecord:
      createLegacyUnmovedFiscalPeriodsRecord(memoryStorage()),
    mergedFiscalPeriodsRecord:
      createLegacyMergedFiscalPeriodsRecord(memoryStorage()),
    setAsideFiscalPeriodsRecord:
      createLegacySetAsideFiscalPeriodsRecord(memoryStorage()),
    watchRecord: createLegacyBookWatchRecordStore(memoryStorage()),
    fingerprintDatabase: fingerprintLegacyBytes,
    exportLegacyDatabase: vi.fn(async () => legacyBytes),
    splitIntoPeriods: (bytes) => splitLegacyDatabaseIntoPeriods(bytes, USER),
    storedBookNames: readStoredBookNamesForLegacyMove,
    newBookName: () => `moved-${state.nextBook++}.openkk`,
    buildId: "build-1",
    ...overrides,
  };
  return { state, dependencies, legacyBook: createLegacyBook(dependencies) };
}

async function openBooks(store: BookStore): Promise<PeriodBooks> {
  const adapter = await openPeriodBooks({
    store,
    newBookName: () => "new.openkk",
    onFiscalPeriodRemoved: () => {},
    onSaveError: () => {},
  });
  openAdapters.push(adapter);
  return adapter;
}

function emptyStore(): BookStore {
  return createMemoryBookStore(new Map());
}

describe("legacy book", () => {
  it("moves each fiscal period of the previous version into its own book", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(await legacyDatabaseBytes(2), {});

    const { movedFiscalPeriodIds: moved, unmovedFiscalPeriods } =
      await legacyBook.moveInto(store, () => {});
    const books = await openBooks(store);
    const periods = await books.db.fiscalPeriods.getAll(USER);

    expect(moved).toHaveLength(2);
    expect(unmovedFiscalPeriods).toEqual([]);
    expect(state.moved).toBe(true);
    expect(await store.list()).toHaveLength(2);
    expect(periods.map(({ name, phase }) => [name, phase])).toEqual([
      ["2025年分", "journalizing"],
      ["2026年分", "journalizing"],
    ]);
    expect(periods.map(({ id }) => id).sort()).toEqual([...moved].sort());
    for (const period of periods) {
      const entries = await books.db.entries.getAll(period.id);
      expect(entries.map(({ description }) => description)).toEqual([
        `${period.startDate.slice(0, 4)}年の売上`,
      ]);
    }
    expect(books.unreadableBooks).toEqual([]);
  });

  it("does not read the previous version again once it was moved", async () => {
    const store = emptyStore();
    const { legacyBook, dependencies } = setup(
      await legacyDatabaseBytes(1),
      {},
    );

    await legacyBook.moveInto(store, () => {});
    const again = await legacyBook.moveInto(store, () => {});

    expect(again).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(dependencies.exportLegacyDatabase).toHaveBeenCalledTimes(1);
    expect(await store.list()).toHaveLength(1);
  });

  it("does not move again, and so removes or overwrites no book, when only the mark of the finished move is gone", async () => {
    const store = emptyStore();
    const { legacyBook, state, dependencies } = setup(
      await legacyDatabaseBytes(1),
      {},
    );
    await legacyBook.moveInto(store, () => {});
    const books = await openBooks(store);
    const [moved] = await books.db.fiscalPeriods.getAll(USER);
    await books.db.entries.create(USER, moved!.id, {
      date: "2025-08-01",
      description: "新しい版で足した売上",
      localId: null,
      businessRate: 1,
      lines: [
        { ...line, side: "debit", bookAccountId: "acct_cash", amount: 700 },
        { ...line, side: "credit", bookAccountId: "acct_sales", amount: 700 },
      ],
    });
    const madeInTheNewVersion = await books.db.fiscalPeriods.create(USER, {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    await books.flush();
    books.close();
    openAdapters.splice(openAdapters.indexOf(books), 1);
    state.moved = false;

    expect(await legacyBook.moveInto(store, () => {})).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });

    expect(state.moved).toBe(true);
    expect(dependencies.exportLegacyDatabase).toHaveBeenCalledTimes(1);
    const reopened = await openBooks(store);
    expect(
      (await reopened.db.fiscalPeriods.getAll(USER)).map(({ id }) => id).sort(),
    ).toEqual([moved!.id, madeInTheNewVersion.id].sort());
    expect(
      (await reopened.db.entries.getAll(moved!.id)).map(
        ({ description }) => description,
      ),
    ).toEqual(["2025年の売上", "新しい版で足した売上"]);
  });

  it("marks the move as done when there is no previous version", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(null, {});

    expect(await legacyBook.moveInto(store, () => {})).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(state.moved).toBe(true);
    expect(await store.list()).toEqual([]);
  });

  it("marks the move as done when the previous version holds no fiscal period", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(await legacyDatabaseBytes(0), {});

    expect(await legacyBook.moveInto(store, () => {})).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(state.moved).toBe(true);
    expect(await store.list()).toEqual([]);
  });

  function storeFailingOnSecondWrite(inner: BookStore): BookStore {
    let writes = 0;
    return {
      list: () => inner.list(),
      read: (name) => inner.read(name),
      remove: (name) => inner.remove(name),
      async write(name, bytes) {
        writes += 1;
        if (writes === 2) throw new Error("no space left");
        await inner.write(name, bytes);
      },
    };
  }

  it("continues after a stopped move by storing every period again, without storing one twice", async () => {
    const inner = emptyStore();
    const store = storeFailingOnSecondWrite(inner);
    const { legacyBook, state } = setup(await legacyDatabaseBytes(3), {});

    await expect(legacyBook.moveInto(store, () => {})).rejects.toThrow(
      "no space left",
    );
    const movedAfterFailure = state.moved;
    const storedAfterFailure = await inner.list();
    const resumed = await legacyBook.moveInto(store, () => {});
    const books = await openBooks(inner);

    expect(movedAfterFailure).toBe(false);
    expect(storedAfterFailure).toHaveLength(1);
    expect(resumed.movedFiscalPeriodIds).toHaveLength(3);
    expect(state.moved).toBe(true);
    expect(await inner.list()).toHaveLength(3);
    expect(await inner.list()).toContain(storedAfterFailure[0]);
    expect(await books.db.fiscalPeriods.getAll(USER)).toHaveLength(3);
    expect(books.unreadableBooks).toEqual([]);
  });

  it("carries what the previous version changed while the move was stopped into the period it had already stored", async () => {
    const legacyFile = await legacyDatabaseFile(3);
    let legacyBytes = new Uint8Array(fs.readFileSync(legacyFile));
    const inner = emptyStore();
    const store = storeFailingOnSecondWrite(inner);
    const { legacyBook } = setup(null, {
      exportLegacyDatabase: vi.fn(async () => legacyBytes),
    });

    await expect(legacyBook.moveInto(store, () => {})).rejects.toThrow(
      "no space left",
    );
    const legacy = await openBookFile(legacyFile, null);
    const [storedBeforeStop] = await legacy.db.fiscalPeriods.getAll(USER);
    await legacy.db.entries.create(USER, storedBeforeStop!.id, {
      date: "2025-07-01",
      description: "止まっている間に前の版で入れた売上",
      localId: null,
      businessRate: 1,
      lines: [
        { ...line, side: "debit", bookAccountId: "acct_cash", amount: 700 },
        { ...line, side: "credit", bookAccountId: "acct_sales", amount: 700 },
      ],
    });
    legacy.close();
    legacyBytes = new Uint8Array(fs.readFileSync(legacyFile));
    await legacyBook.moveInto(store, () => {});
    const books = await openBooks(inner);

    expect(
      (await books.db.entries.getAll(storedBeforeStop!.id)).map(
        (entry) => entry.description,
      ),
    ).toEqual(["2025年の売上", "止まっている間に前の版で入れた売上"]);
    expect(await books.db.fiscalPeriods.getAll(USER)).toHaveLength(3);
    expect(await legacyBook.detectChanges()).toBeNull();
  });

  it("removes the book of a period that the previous version deleted while the move was stopped", async () => {
    const legacyFile = await legacyDatabaseFile(3);
    let legacyBytes = new Uint8Array(fs.readFileSync(legacyFile));
    const inner = emptyStore();
    const store = storeFailingOnSecondWrite(inner);
    const { legacyBook } = setup(null, {
      exportLegacyDatabase: vi.fn(async () => legacyBytes),
    });

    await expect(legacyBook.moveInto(store, () => {})).rejects.toThrow(
      "no space left",
    );
    const storedBeforeStop = await openBooks(inner);
    const [deleted] = await storedBeforeStop.db.fiscalPeriods.getAll(USER);
    storedBeforeStop.close();
    openAdapters.splice(openAdapters.indexOf(storedBeforeStop), 1);
    const legacy = new DatabaseSync(legacyFile);
    legacy.exec("PRAGMA foreign_keys = ON");
    legacy.prepare("DELETE FROM fiscal_periods WHERE id = ?").run(deleted!.id);
    legacy.close();
    legacyBytes = new Uint8Array(fs.readFileSync(legacyFile));
    const resumed = await legacyBook.moveInto(store, () => {});
    const books = await openBooks(inner);

    expect(resumed.movedFiscalPeriodIds).toHaveLength(2);
    expect(resumed.movedFiscalPeriodIds).not.toContain(deleted!.id);
    expect(await inner.list()).toHaveLength(2);
    expect(
      (await books.db.fiscalPeriods.getAll(USER)).map((period) => period.id),
    ).not.toContain(deleted!.id);
    expect(await legacyBook.detectChanges()).toBeNull();
  });

  it("moves the periods it can read and remembers the one it cannot", async () => {
    const store = emptyStore();
    const { legacyBook, state, dependencies } = setup(
      await legacyDatabaseBytesWithUnreadable(3, [
        { name: "2026年分", sql: UNREADABLE_PHASE_SQL },
      ]),
      {},
    );
    const unmoved = [
      {
        fiscalPeriodId: expect.any(String),
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
    ];

    const first = await legacyBook.moveInto(store, () => {});
    const again = await legacyBook.moveInto(store, () => {});
    const books = await openBooks(store);
    const periods = await books.db.fiscalPeriods.getAll(USER);

    expect(first.movedFiscalPeriodIds).toHaveLength(2);
    expect(first.unmovedFiscalPeriods).toEqual(unmoved);
    expect(state.moved).toBe(true);
    expect(again).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: unmoved,
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(dependencies.exportLegacyDatabase).toHaveBeenCalledTimes(1);
    expect(periods.map(({ name }) => name)).toEqual(["2025年分", "2027年分"]);
    for (const period of periods) {
      expect(await books.db.entries.getAll(period.id)).toHaveLength(1);
    }
    expect(books.unreadableBooks).toEqual([]);
  });

  it("moves a period holding an entry the rules refuse, sets that entry aside as it was, and remembers it for the next start", async () => {
    const storage = memoryStorage();
    const store = emptyStore();
    const { legacyBook } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2026年分", sql: BLANK_DESCRIPTION_SQL },
      ]),
      {
        setAsideFiscalPeriodsRecord:
          createLegacySetAsideFiscalPeriodsRecord(storage),
      },
    );

    const move = await legacyBook.moveInto(store, () => {});

    expect(move.unmovedFiscalPeriods).toEqual([]);
    expect(move.movedFiscalPeriodIds).toHaveLength(2);
    expect(move.setAsideFiscalPeriods).toEqual([
      {
        fiscalPeriodId: expect.any(String),
        name: "2026年分",
        fixedAssetCount: 0,
        noticeClosed: false,
        entries: [
          {
            date: "2026-06-01",
            description: "",
            localId: null,
            businessRate: 1,
            lines: [
              expect.objectContaining({
                side: "debit",
                bookAccountId: "acct_cash",
                amount: 2026,
              }),
              expect.objectContaining({
                side: "credit",
                bookAccountId: "acct_sales",
                amount: 2026,
              }),
            ],
          },
        ],
      },
    ]);
    expect(
      (await legacyBook.moveInto(store, () => {})).setAsideFiscalPeriods,
    ).toEqual(move.setAsideFiscalPeriods);
  });

  it("moves the periods of the user id 26.1.0 to 26.1.5 used as periods of the book owner, and lists one that overlaps a period of the owner as not moved", async () => {
    const filePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "openkk-old-user-")),
      "openkk.sqlite3",
    );
    tempDirs.push(path.dirname(filePath));
    fs.copyFileSync(
      new URL(
        "../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
        import.meta.url,
      ),
      filePath,
    );
    const legacy = new DatabaseSync(filePath);
    try {
      legacy.exec(
        "UPDATE fiscal_periods SET user_id = 'openkk-prod-user' WHERE json_extract(data, '$.name') = '2027年分' OR id = 'fp_cd9e79d1-5997-477a-8504-a40d38736531'",
      );
      legacy.exec(
        "UPDATE entries SET description = description || ' (26.1.5 で入れた)' WHERE fiscal_period_id = 'fp_cd9e79d1-5997-477a-8504-a40d38736531'",
      );
    } finally {
      legacy.close();
    }

    const split = await splitLegacyDatabaseIntoPeriods(
      new Uint8Array(fs.readFileSync(filePath)),
      USER,
    );

    const year2027 = split.periods.find(
      (period) => period.label.name === "2027年分",
    );
    expect(year2027).toBeDefined();
    const book = await openMemoryBook(year2027!.bytes);
    try {
      expect(
        (await book.db.fiscalPeriods.getAll(USER)).map((period) => period.name),
      ).toEqual(["2027年分"]);
    } finally {
      book.close();
    }
    expect(split.periods.map((period) => period.fiscalPeriodId)).not.toContain(
      "fp_cd9e79d1-5997-477a-8504-a40d38736531",
    );
    expect(split.unmovedFiscalPeriods).toEqual([
      {
        fiscalPeriodId: "fp_cd9e79d1-5997-477a-8504-a40d38736531",
        name: "2025年分",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      },
    ]);
  });

  it("merges a period of the user id 26.1.0 to 26.1.5 used into a period of the owner holding the same entries and fixed assets", async () => {
    const filePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "openkk-old-user-same-")),
      "openkk.sqlite3",
    );
    tempDirs.push(path.dirname(filePath));
    fs.copyFileSync(
      new URL(
        "../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
        import.meta.url,
      ),
      filePath,
    );
    const legacy = new DatabaseSync(filePath);
    try {
      legacy.exec(
        "UPDATE fiscal_periods SET user_id = 'openkk-prod-user' WHERE id = 'fp_cd9e79d1-5997-477a-8504-a40d38736531'",
      );
    } finally {
      legacy.close();
    }

    const split = await splitLegacyDatabaseIntoPeriods(
      new Uint8Array(fs.readFileSync(filePath)),
      USER,
    );

    expect(split.unmovedFiscalPeriods).toEqual([]);
    expect(
      split.periods.filter((period) => period.label.name === "2025年分"),
    ).toHaveLength(1);
    expect(split.mergedFiscalPeriods).toEqual([
      { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    ]);
  });

  it("does not merge a period with entries set aside into another of the same dates, so those entries are not lost", async () => {
    const filePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "openkk-set-aside-")),
      "openkk.sqlite3",
    );
    tempDirs.push(path.dirname(filePath));
    fs.copyFileSync(
      new URL(
        "../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
        import.meta.url,
      ),
      filePath,
    );
    const legacy = new DatabaseSync(filePath);
    try {
      legacy.exec(
        "UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'journalizing', '$.documentsReceivedCompleted', json('false')) WHERE json_extract(data, '$.name') = '2025年分'",
      );
      legacy.exec(
        "INSERT INTO entries(id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) VALUES('entry-outside', 'fp_cd9e79d1-5997-477a-8504-a40d38736531', '2024-12-31', '', '期間の外の売上', 1, 1, 1)",
      );
      legacy.exec(
        "INSERT INTO entry_lines(entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES('entry-outside', 'l-1', 'debit', 'acct_cash', 330000, '', 'tax_out_of_scope', '', 0), ('entry-outside', 'l-2', 'credit', 'acct_sales', 330000, '', 'tax_out_of_scope', '', 1)",
      );
    } finally {
      legacy.close();
    }

    const split = await splitLegacyDatabaseIntoPeriods(
      new Uint8Array(fs.readFileSync(filePath)),
      USER,
    );

    const year2025 = split.periods.filter(
      (period) => period.label.name === "2025年分",
    );
    expect(year2025.map((period) => period.fiscalPeriodId).sort()).toEqual([
      "fp_cd9e79d1-5997-477a-8504-a40d38736531",
      "fp_e6478541-4cdf-4647-8094-4486efc5eb57",
    ]);
    expect(
      year2025.flatMap(
        (period) =>
          period.setAside?.entries.map((entry) => entry.description) ?? [],
      ),
    ).toEqual(["期間の外の売上"]);
    expect(
      split.mergedFiscalPeriods.map((period) => period.name),
    ).not.toContain("2025年分");
  });

  it("does not move a period with entries set aside when they cannot be remembered, and lists it as not moved instead", async () => {
    const store = emptyStore();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { legacyBook } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2026年分", sql: BLANK_DESCRIPTION_SQL },
      ]),
      {
        setAsideFiscalPeriodsRecord: {
          read: () => [],
          write: () => {
            throw new Error("storage is full");
          },
        },
      },
    );

    const move = await legacyBook.moveInto(store, () => {});

    expect(move.setAsideFiscalPeriods).toEqual([]);
    expect(move.movedFiscalPeriodIds).toHaveLength(1);
    expect(move.unmovedFiscalPeriods.map((period) => period.name)).toEqual([
      "2026年分",
    ]);
    expect(await store.list()).toHaveLength(1);
    logged.mockRestore();
  });

  it("offers again at the next start, with the same build, a period it did not move because its entries set aside could not be remembered", async () => {
    const store = emptyStore();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { legacyBook } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2026年分", sql: BLANK_DESCRIPTION_SQL },
      ]),
      {
        setAsideFiscalPeriodsRecord: {
          read: () => [],
          write: () => {
            throw new Error("storage is full");
          },
        },
      },
    );
    await legacyBook.moveInto(store, () => {});

    const offered = await legacyBook.detectChanges();

    expect(offered?.changed.map(({ label }) => label.name)).toEqual([
      "2026年分",
    ]);
  });

  it.each([
    [
      "a fixed asset acquired after the period ends",
      {
        assets: [{ acquisitionDate: "2028-01-10" }],
        reversalDate: null,
        fixedAssetCount: 1,
        reversals: 0,
      },
    ],
    [
      "a fixed asset sold on a day outside the period",
      {
        assets: [
          {
            acquisitionDate: "2025-03-01",
            status: "sold",
            disposalDate: "2026-12-20",
            disposalPrice: 1000,
          },
        ],
        reversalDate: null,
        fixedAssetCount: 1,
        reversals: 0,
      },
    ],
    [
      "a fixed asset with a useful life of 120 years",
      {
        assets: [{ usefulLife: 120 }],
        reversalDate: null,
        fixedAssetCount: 1,
        reversals: 0,
      },
    ],
    [
      "an opening reversal dated outside the period",
      {
        assets: [],
        reversalDate: "2026-12-31",
        fixedAssetCount: 0,
        reversals: 1,
      },
    ],
  ] as const)(
    "moves a period 26.1 saved with %s, setting that aside and keeping the rest",
    async (_label, { assets, reversalDate, fixedAssetCount, reversals }) => {
      const year2027 = "fp_4825b0f8-7259-4530-843a-b5e516ba0c20";
      const filePath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "openkk-26-1-unchecked-")),
        "openkk.sqlite3",
      );
      tempDirs.push(path.dirname(filePath));
      fs.copyFileSync(
        new URL(
          "../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
          import.meta.url,
        ),
        filePath,
      );
      const legacy = new DatabaseSync(filePath);
      try {
        legacy
          .prepare(
            "INSERT INTO entries(id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) VALUES(?, ?, '2027-02-01', '', '売上', 1, 1800000000000, 1800000000000)",
          )
          .run("entry-kept", year2027);
        for (const [side, account, position] of [
          ["debit", "acct_bank", 0],
          ["credit", "acct_sales", 1],
        ] as const) {
          legacy
            .prepare(
              "INSERT INTO entry_lines(entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES('entry-kept', ?, ?, ?, 1000, '', 'tax_10', 'biz_5', ?)",
            )
            .run(`entry-kept-${side}`, side, account, position);
        }
        for (const [index, patch] of assets.entries()) {
          const id = `fa-unchecked-${index}`;
          legacy
            .prepare(
              "INSERT INTO fixed_assets(id, fiscal_period_id, data, created_at, updated_at) VALUES(?, ?, ?, 1800000000000, 1800000000000)",
            )
            .run(
              id,
              year2027,
              JSON.stringify({
                id,
                fiscalPeriodId: year2027,
                name: "26.1 で入れた資産",
                acquisitionDate: "2027-03-01",
                acquisitionCost: 300000,
                usefulLife: 5,
                depreciationMethod: "straight_line",
                businessRate: 1,
                status: "active",
                disposalDate: "",
                disposalPrice: 0,
                bookAccountId: "acct_equipment",
                ...patch,
              }),
            );
        }
        if (reversalDate != null) {
          legacy
            .prepare(
              "UPDATE opening_journals SET date = ? WHERE opening_id = ?",
            )
            .run(reversalDate, `op-${year2027}`);
        }
      } finally {
        legacy.close();
      }

      const split = await splitLegacyDatabaseIntoPeriods(
        new Uint8Array(fs.readFileSync(filePath)),
        USER,
      );

      expect(split.unmovedFiscalPeriods).toEqual([]);
      const moved = split.periods.find(
        (period) => period.fiscalPeriodId === year2027,
      );
      expect(moved?.setAside).toMatchObject({
        fixedAssetCount,
        entries: Array.from({ length: reversals }, () =>
          expect.objectContaining({ date: reversalDate }),
        ),
      });
      const book = await openMemoryBook(moved!.bytes);
      try {
        expect(
          (await book.db.entries.getAll(year2027)).map(
            (entry) => entry.description,
          ),
        ).toContain("売上");
        expect(
          (await book.db.fixedAssets.getAll(year2027)).map(
            (asset) => asset.name,
          ),
        ).not.toContain("26.1 で入れた資産");
        expect(
          (await book.db.fiscalPeriods.getById(year2027))?.opening.journals,
        ).toHaveLength(1 - reversals);
      } finally {
        book.close();
      }
    },
  );

  it("may hold data that was not moved while entries set aside are remembered", async () => {
    const storage = memoryStorage();
    const { legacyBook } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2026年分", sql: BLANK_DESCRIPTION_SQL },
      ]),
      {
        setAsideFiscalPeriodsRecord:
          createLegacySetAsideFiscalPeriodsRecord(storage),
      },
    );

    await legacyBook.moveInto(emptyStore(), () => {});

    expect(await legacyBook.mayHoldDataNotMoved()).toBe(true);
    legacyBook.rememberSetAsideFiscalPeriods([]);
    expect(await legacyBook.mayHoldDataNotMoved()).toBe(false);
  });

  it("reads back only the remembered entries set aside that still have their shape", () => {
    const storage = memoryStorage();
    const record = createLegacySetAsideFiscalPeriodsRecord(storage);
    const kept = {
      fiscalPeriodId: "fp-1",
      name: "2026年分",
      fixedAssetCount: 1,
      noticeClosed: true,
      entries: [
        {
          date: "2026-06-01",
          description: "",
          localId: "u-1",
          businessRate: 1,
          lines: [
            {
              side: "debit" as const,
              bookAccountId: "acct_cash",
              amount: 100.5,
              partnerName: "",
              taxCategoryId: "tax_out_of_scope",
              businessCategoryId: "",
            },
          ],
        },
      ],
    };
    record.write([kept]);
    expect(record.read()).toEqual([kept]);

    storage.setItem(
      SET_ASIDE_FISCAL_PERIODS_KEY,
      JSON.stringify([
        kept,
        { ...kept, fiscalPeriodId: 7 },
        { ...kept, entries: [{ ...kept.entries[0], lines: [{ side: "up" }] }] },
      ]),
    );
    expect(record.read()).toEqual([kept]);
    const { noticeClosed: _, ...withoutTheNotice } = kept;
    storage.setItem(
      SET_ASIDE_FISCAL_PERIODS_KEY,
      JSON.stringify([withoutTheNotice]),
    );
    expect(record.read()).toEqual([{ ...kept, noticeClosed: false }]);
    storage.setItem(SET_ASIDE_FISCAL_PERIODS_KEY, "{not json");
    expect(record.read()).toEqual([]);
  });

  it("may hold data that was not moved until every period is moved", async () => {
    const healthy = setup(await legacyDatabaseBytes(2), {});
    const damaged = setup(
      await legacyDatabaseBytesWithUnreadable(3, [
        { name: "2026年分", sql: UNREADABLE_PHASE_SQL },
      ]),
      {},
    );

    expect(await healthy.legacyBook.mayHoldDataNotMoved()).toBe(true);
    await healthy.legacyBook.moveInto(emptyStore(), () => {});
    await damaged.legacyBook.moveInto(emptyStore(), () => {});

    expect(await healthy.legacyBook.mayHoldDataNotMoved()).toBe(false);
    expect(await damaged.legacyBook.mayHoldDataNotMoved()).toBe(true);
  });

  it("starts with no book when it can read none of the periods", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2025年分", sql: UNREADABLE_PHASE_SQL },
        { name: "2026年分", sql: UNREADABLE_ROW_SQL },
      ]),
      {},
    );

    const move = await legacyBook.moveInto(store, () => {});

    expect(move).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [
        {
          fiscalPeriodId: expect.any(String),
          name: "2025年分",
          startDate: "2025-01-01",
          endDate: "2025-12-31",
        },
        {
          fiscalPeriodId: expect.any(String),
          name: null,
          startDate: null,
          endDate: null,
        },
      ],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(state.moved).toBe(true);
    expect(await store.list()).toEqual([]);
  });

  it("remembers one nameless period when the previous version is not a book at all", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(
      new TextEncoder().encode("this is not a database"),
      {},
    );

    const move = await legacyBook.moveInto(store, () => {});

    expect(move).toEqual({
      movedFiscalPeriodIds: [],
      unmovedFiscalPeriods: [
        { fiscalPeriodId: null, name: null, startDate: null, endDate: null },
      ],
      setAsideFiscalPeriods: [],
      mergedFiscalPeriods: [],
    });
    expect(state.moved).toBe(true);
  });

  it("finds the same unreadable period again after a stopped move", async () => {
    const inner = emptyStore();
    let writes = 0;
    const failingOnSecondWrite: BookStore = {
      list: () => inner.list(),
      read: (name) => inner.read(name),
      remove: (name) => inner.remove(name),
      async write(name, bytes) {
        writes += 1;
        if (writes === 2) throw new Error("no space left");
        await inner.write(name, bytes);
      },
    };
    const { legacyBook, state } = setup(
      await legacyDatabaseBytesWithUnreadable(3, [
        { name: "2025年分", sql: UNREADABLE_PHASE_SQL },
      ]),
      {},
    );

    await expect(
      legacyBook.moveInto(failingOnSecondWrite, () => {}),
    ).rejects.toThrow("no space left");
    const movedAfterFailure = state.moved;
    const resumed = await legacyBook.moveInto(failingOnSecondWrite, () => {});

    expect(movedAfterFailure).toBe(false);
    expect(resumed.movedFiscalPeriodIds).toHaveLength(2);
    expect(resumed.unmovedFiscalPeriods).toEqual([
      {
        fiscalPeriodId: expect.any(String),
        name: "2025年分",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      },
    ]);
    expect(await inner.list()).toHaveLength(2);
  });

  it("finishes the move and starts even when the list of unmoved periods cannot be stored, and stores no period twice next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = emptyStore();
    const storage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const { legacyBook, state } = setup(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2025年分", sql: UNREADABLE_PHASE_SQL },
      ]),
      {
        unmovedFiscalPeriodsRecord:
          createLegacyUnmovedFiscalPeriodsRecord(storage),
      },
    );

    const first = await legacyBook.moveInto(store, () => {});
    const again = await legacyBook.moveInto(store, () => {});

    expect(first.movedFiscalPeriodIds).toHaveLength(1);
    expect(first.unmovedFiscalPeriods).toEqual([
      {
        fiscalPeriodId: expect.any(String),
        name: "2025年分",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      },
    ]);
    expect(state.moved).toBe(true);
    expect(again.movedFiscalPeriodIds).toEqual([]);
    expect(await store.list()).toHaveLength(1);
  });

  it("writes down why a period could not be moved", async () => {
    const logged: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });

    await splitLegacyDatabaseIntoPeriods(
      await legacyDatabaseBytesWithUnreadable(2, [
        { name: "2025年分", sql: UNREADABLE_PHASE_SQL },
      ]),
      USER,
    );

    expect(logged.map(([message]) => String(message))).toEqual([
      expect.stringMatching(/cannot be read/),
    ]);
    expect(String(logged[0]?.[1])).toMatch(/phase/);
  });

  it("ignores a remembered list it cannot read", () => {
    const storage = memoryStorage();
    const record = createLegacyUnmovedFiscalPeriodsRecord(storage);
    storage.setItem("openkk.legacy-book.unmoved-fiscal-periods", "{broken");

    expect(record.read()).toEqual([]);
  });

  it("stores nothing and does not mark the move when the previous version cannot be split", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(await legacyDatabaseBytes(2), {
      splitIntoPeriods: async () => {
        throw new Error("split mismatch");
      },
    });

    await expect(legacyBook.moveInto(store, () => {})).rejects.toThrow(
      "split mismatch",
    );
    expect(state.moved).toBe(false);
    expect(await store.list()).toEqual([]);
  });

  it("does not mark the move when the previous version cannot be read", async () => {
    const store = emptyStore();
    const { legacyBook, state } = setup(null, {
      exportLegacyDatabase: async () => {
        throw new Error("read failed");
      },
    });

    await expect(legacyBook.moveInto(store, () => {})).rejects.toThrow(
      "read failed",
    );
    expect(state.moved).toBe(false);
  });

  it("tells when it waits for a tab of the previous version", async () => {
    const onWaiting = vi.fn();
    const { legacyBook } = setup(null, {
      exportLegacyDatabase: async (onWaitingForAnotherTab) => {
        onWaitingForAnotherTab();
        return null;
      },
    });

    await legacyBook.moveInto(emptyStore(), onWaiting);

    expect(onWaiting).toHaveBeenCalledTimes(1);
  });
});

async function changeLegacyDatabase(
  filePath: string,
  change: (legacy: Awaited<ReturnType<typeof openBookFile>>) => Promise<void>,
): Promise<Uint8Array> {
  const legacy = await openBookFile(filePath, null);
  try {
    await change(legacy);
  } finally {
    legacy.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

async function periodIdNamed(
  legacy: Awaited<ReturnType<typeof openBookFile>>,
  name: string,
): Promise<string> {
  const periods = await legacy.db.fiscalPeriods.getAll(USER);
  return periods.find((period) => period.name === name)!.id;
}

async function addLegacySale(
  legacy: Awaited<ReturnType<typeof openBookFile>>,
  fiscalPeriodId: string,
  description: string,
): Promise<void> {
  await legacy.db.entries.create(USER, fiscalPeriodId, {
    date: "2025-07-01",
    description,
    localId: null,
    businessRate: 1,
    lines: [
      { ...line, side: "debit", bookAccountId: "acct_cash", amount: 500 },
      { ...line, side: "credit", bookAccountId: "acct_sales", amount: 500 },
    ],
  });
}

function watchedSetup(filePath: string, storage = memoryStorage()) {
  const current: { bytes: Uint8Array } = {
    bytes: new Uint8Array(fs.readFileSync(filePath)),
  };
  const splitIntoPeriods = vi.fn((bytes: Uint8Array) =>
    splitLegacyDatabaseIntoPeriods(bytes, USER),
  );
  const prepared = setup(null, {
    watchRecord: createLegacyBookWatchRecordStore(storage),
    exportLegacyDatabase: vi.fn(async () => current.bytes),
    splitIntoPeriods,
  });
  return { ...prepared, current, splitIntoPeriods, storage };
}

describe("legacy book: changes made in the previous version after the move", () => {
  it("remembers the fingerprint of each period and the stamp of the book it moved into", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, storage } = watchedSetup(filePath);

    await legacyBook.moveInto(store, () => {});
    const books = await openBooks(store);
    const record = JSON.parse(storage.getItem("openkk.legacy-book.watch")!);

    expect(record.databaseFingerprint).toBe(
      await fingerprintLegacyBytes(new Uint8Array(fs.readFileSync(filePath))),
    );
    expect(
      record.periods.map(
        (period: { label: { name: string }; movedLastChangedAt: number }) => [
          period.label.name,
          period.movedLastChangedAt,
        ],
      ),
    ).toEqual(
      record.periods.map(
        (period: { fiscalPeriodId: string; label: { name: string } }) => [
          period.label.name,
          books.lastChangedAt(period.fiscalPeriodId),
        ],
      ),
    );
    expect(record.periods).toHaveLength(2);
  });

  it("does not split the previous version again while it has not changed", async () => {
    const store = emptyStore();
    const { legacyBook, splitIntoPeriods } = watchedSetup(
      await legacyDatabaseFile(2),
    );
    await legacyBook.moveInto(store, () => {});
    splitIntoPeriods.mockClear();

    expect(await legacyBook.detectChanges()).toBeNull();
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  it("watches again with fingerprints of the current format, telling nothing, when the remembered ones are of another format and the previous version did not change", async () => {
    const store = emptyStore();
    const { legacyBook, splitIntoPeriods, storage } = watchedSetup(
      await legacyDatabaseFile(2),
    );
    await legacyBook.moveInto(store, () => {});
    const remembered = JSON.parse(storage.getItem(WATCH_KEY)!);
    storage.setItem(
      WATCH_KEY,
      JSON.stringify({
        ...remembered,
        fingerprintFormat: LEGACY_FINGERPRINT_FORMAT + 1,
        periods: remembered.periods.map((period: { fingerprint: string }) => ({
          ...period,
          fingerprint: `another-format-${period.fingerprint}`,
        })),
      }),
    );
    splitIntoPeriods.mockClear();

    expect(await legacyBook.detectChanges()).toBeNull();
    expect(JSON.parse(storage.getItem(WATCH_KEY)!)).toEqual(remembered);
    splitIntoPeriods.mockClear();
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  it.each([
    ["without a format", "fingerprintFormat"],
    ["without the removed periods", "removed"],
    ["without the build that split it", "splitByBuildId"],
  ])(
    "does not read a remembered record %s, which no release wrote",
    async (_label, field) => {
      const store = emptyStore();
      const { legacyBook, storage } = watchedSetup(await legacyDatabaseFile(1));
      await legacyBook.moveInto(store, () => {});
      const remembered = JSON.parse(storage.getItem(WATCH_KEY)!);
      expect(remembered.fingerprintFormat).toBe(LEGACY_FINGERPRINT_FORMAT);
      delete remembered[field];
      storage.setItem(WATCH_KEY, JSON.stringify(remembered));

      expect(createLegacyBookWatchRecordStore(storage).read()).toBeNull();
    },
  );

  it("finds nothing before the move", async () => {
    const { legacyBook, dependencies } = watchedSetup(
      await legacyDatabaseFile(1),
    );

    expect(await legacyBook.detectChanges()).toBeNull();
    expect(dependencies.exportLegacyDatabase).not.toHaveBeenCalled();
  });

  it("remembers only the periods that were moved again, and finds the others next time", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, current } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) => {
      await addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      );
      await legacy.db.entries.create(
        USER,
        await periodIdNamed(legacy, "2026年分"),
        {
          date: "2026-07-01",
          description: "前の版で足したもう 1 つの売上",
          localId: null,
          businessRate: 1,
          lines: [
            { ...line, side: "debit", bookAccountId: "acct_cash", amount: 600 },
            {
              ...line,
              side: "credit",
              bookAccountId: "acct_sales",
              amount: 600,
            },
          ],
        },
      );
    });

    const first = await legacyBook.detectChanges();
    const moved2025 = first!.changed.find(
      ({ label }) => label.name === "2025年分",
    )!;
    first!.accept(new Map([[moved2025.fiscalPeriodId, 4242]]));
    const second = await legacyBook.detectChanges();

    expect(first?.changed.map(({ label }) => label.name)).toEqual([
      "2025年分",
      "2026年分",
    ]);
    expect(
      second?.changed.map(({ label, movedLastChangedAt }) => [
        label.name,
        movedLastChangedAt,
      ]),
    ).toEqual([
      [
        "2026年分",
        first!.changed.find(({ label }) => label.name === "2026年分")!
          .movedLastChangedAt,
      ],
    ]);
    second!.accept(
      new Map([
        [moved2025.fiscalPeriodId, 4242],
        [second!.changed[0]!.fiscalPeriodId, 4343],
      ]),
    );
    expect(await legacyBook.detectChanges()).toBeNull();
  });

  it("does not split the previous version again at each start while the periods it could not move stay unreadable to the same build", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const unreadablePath = `${filePath}.unreadable`;
    fs.copyFileSync(filePath, unreadablePath);
    const database = new DatabaseSync(unreadablePath);
    try {
      database.exec("PRAGMA ignore_check_constraints = ON");
      database.prepare(UNREADABLE_PHASE_SQL).run("2026年分");
    } finally {
      database.close();
    }
    const { legacyBook, splitIntoPeriods } = watchedSetup(unreadablePath);
    const move = await legacyBook.moveInto(store, () => {});
    splitIntoPeriods.mockClear();

    expect(move.unmovedFiscalPeriods.map(({ name }) => name)).toEqual([
      "2026年分",
    ]);
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  it("offers a period it could not move once a new build can read it, even when the previous version did not change, until the period is off the list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const readable = new Uint8Array(fs.readFileSync(filePath));
    const unreadablePath = `${filePath}.unreadable`;
    fs.copyFileSync(filePath, unreadablePath);
    const database = new DatabaseSync(unreadablePath);
    try {
      database.exec("PRAGMA ignore_check_constraints = ON");
      database.prepare(UNREADABLE_PHASE_SQL).run("2026年分");
    } finally {
      database.close();
    }
    const moving = watchedSetup(unreadablePath);
    const move = await moving.legacyBook.moveInto(store, () => {});
    const unmovedId = move.unmovedFiscalPeriods[0]?.fiscalPeriodId ?? null;
    const splitIntoPeriods = moving.splitIntoPeriods;
    splitIntoPeriods.mockImplementation(() =>
      splitLegacyDatabaseIntoPeriods(readable, USER),
    );
    const legacyBook = createLegacyBook({
      ...moving.dependencies,
      buildId: "build-2",
    });

    const offered = await legacyBook.detectChanges();
    const offeredAgain = await legacyBook.detectChanges();

    expect(move.unmovedFiscalPeriods.map(({ name }) => name)).toEqual([
      "2026年分",
    ]);
    expect(unmovedId).not.toBeNull();
    expect(
      offered?.changed.map(({ fiscalPeriodId, label, movedLastChangedAt }) => [
        fiscalPeriodId,
        label.name,
        movedLastChangedAt,
      ]),
    ).toEqual([[unmovedId, "2026年分", null]]);
    expect(offered?.removed).toEqual([]);
    expect(
      offeredAgain?.changed.map(({ fiscalPeriodId }) => fiscalPeriodId),
    ).toEqual([unmovedId]);
    offeredAgain!.accept(new Map([[unmovedId!, 4242]]));
    legacyBook.rememberUnmovedFiscalPeriods([]);
    splitIntoPeriods.mockClear();
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  it("offers every period of a database no period of which a build could read, once a new build can read it, listing them as not moved until they are", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const moving = watchedSetup(filePath);
    moving.splitIntoPeriods.mockImplementationOnce(async () => ({
      periods: [],
      unmovedFiscalPeriods: [
        { fiscalPeriodId: null, name: null, startDate: null, endDate: null },
      ],
      mergedFiscalPeriods: [],
      fiscalPeriodIdsInLegacyDatabase: null,
    }));
    const move = await moving.legacyBook.moveInto(store, () => {});
    const sameBuild = await moving.legacyBook.detectChanges();
    const legacyBook = createLegacyBook({
      ...moving.dependencies,
      buildId: "build-2",
    });

    const offered = await legacyBook.detectChanges();

    expect(move.movedFiscalPeriodIds).toEqual([]);
    expect(sameBuild).toBeNull();
    expect(
      offered?.changed.map(({ label, movedLastChangedAt }) => [
        label.name,
        movedLastChangedAt,
      ]),
    ).toEqual([
      ["2025年分", null],
      ["2026年分", null],
    ]);
    expect(
      moving.dependencies.unmovedFiscalPeriodsRecord
        .read()
        .map(({ fiscalPeriodId, name }) => [fiscalPeriodId != null, name]),
    ).toEqual([
      [true, "2025年分"],
      [true, "2026年分"],
    ]);
  });

  it("does not offer to move again a period it moved once, when a file opened later lists that period as not moved", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, splitIntoPeriods } = watchedSetup(filePath);
    const move = await legacyBook.moveInto(store, () => {});
    const movedOnce = move.movedFiscalPeriodIds[0]!;
    legacyBook.rememberUnmovedFiscalPeriods([
      {
        fiscalPeriodId: movedOnce,
        name: "2025年分",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      },
    ]);
    splitIntoPeriods.mockClear();

    expect(move.movedFiscalPeriodIds).toHaveLength(2);
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  async function moveWhileBothPeriodsAreUnreadable() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const filePath = await legacyDatabaseFile(2);
    const unreadablePath = `${filePath}.unreadable`;
    fs.copyFileSync(filePath, unreadablePath);
    const database = new DatabaseSync(unreadablePath);
    try {
      database.exec("PRAGMA ignore_check_constraints = ON");
      database.prepare(UNREADABLE_PHASE_SQL).run("2025年分");
      database.prepare(UNREADABLE_PHASE_SQL).run("2026年分");
    } finally {
      database.close();
    }
    const moving = watchedSetup(unreadablePath);
    const move = await moving.legacyBook.moveInto(emptyStore(), () => {});
    return { filePath, moving, move };
  }

  async function moveOneOfTheTwoMadeReadableInThePreviousVersion() {
    const { filePath, moving, move } =
      await moveWhileBothPeriodsAreUnreadable();
    moving.current.bytes = new Uint8Array(fs.readFileSync(filePath));
    const offered = await moving.legacyBook.detectChanges();
    const [moved, inTheWay] = offered!.changed;
    offered!.accept(new Map([[moved!.fiscalPeriodId, 4242]]));
    moving.legacyBook.rememberUnmovedFiscalPeriods(
      move.unmovedFiscalPeriods.filter(
        ({ fiscalPeriodId }) => fiscalPeriodId === inTheWay!.fiscalPeriodId,
      ),
    );
    return { filePath, moving, moved: moved!, inTheWay: inTheWay! };
  }

  it("keeps offering a period that became readable but could not be moved when another one was, while the previous version's database is not the one it remembers", async () => {
    const { moving, inTheWay } =
      await moveOneOfTheTwoMadeReadableInThePreviousVersion();

    const atTheNextStart = await moving.legacyBook.detectChanges();
    const atTheStartAfter = await moving.legacyBook.detectChanges();

    expect(
      [atTheNextStart, atTheStartAfter].map((offered) =>
        offered?.changed.map(({ fiscalPeriodId }) => fiscalPeriodId),
      ),
    ).toEqual([[inTheWay.fiscalPeriodId], [inTheWay.fiscalPeriodId]]);
  });

  it("tells that a period was removed in the previous version only when it once moved that period", async () => {
    const { filePath, moving, moved, inTheWay } =
      await moveOneOfTheTwoMadeReadableInThePreviousVersion();
    moving.current.bytes = await changeLegacyDatabase(
      filePath,
      async (legacy) => {
        await legacy.db.fiscalPeriods.remove(inTheWay.fiscalPeriodId);
        await legacy.db.fiscalPeriods.remove(moved.fiscalPeriodId);
      },
    );

    const changes = await moving.legacyBook.detectChanges();

    expect(changes?.changed).toEqual([]);
    expect(changes?.removed).toEqual([moved.label]);
  });

  it("keeps offering, at each start of the same build, a period that became readable but could not be moved when another one was", async () => {
    const { filePath, moving, move } =
      await moveWhileBothPeriodsAreUnreadable();
    const readable = new Uint8Array(fs.readFileSync(filePath));
    moving.splitIntoPeriods.mockImplementation(() =>
      splitLegacyDatabaseIntoPeriods(readable, USER),
    );
    const legacyBook = createLegacyBook({
      ...moving.dependencies,
      buildId: "build-2",
    });
    const offered = await legacyBook.detectChanges();
    const [moved, inTheWay] = offered!.changed;

    offered!.accept(new Map([[moved!.fiscalPeriodId, 4242]]));
    legacyBook.rememberUnmovedFiscalPeriods(
      move.unmovedFiscalPeriods.filter(
        ({ fiscalPeriodId }) => fiscalPeriodId === inTheWay!.fiscalPeriodId,
      ),
    );
    const atTheNextStart = await legacyBook.detectChanges();

    expect(move.unmovedFiscalPeriods.map(({ name }) => name).sort()).toEqual([
      "2025年分",
      "2026年分",
    ]);
    expect(offered?.changed).toHaveLength(2);
    expect(
      atTheNextStart?.changed.map(({ fiscalPeriodId, movedLastChangedAt }) => [
        fiscalPeriodId,
        movedLastChangedAt,
      ]),
    ).toEqual([[inTheWay!.fiscalPeriodId, null]]);
    atTheNextStart!.accept(new Map([[inTheWay!.fiscalPeriodId, 4343]]));
    legacyBook.rememberUnmovedFiscalPeriods([]);
    moving.splitIntoPeriods.mockClear();
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(moving.splitIntoPeriods).not.toHaveBeenCalled();
  });

  it("finds the periods changed, added and removed in the previous version", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, current, storage } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    const moved = JSON.parse(storage.getItem("openkk.legacy-book.watch")!);
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) => {
      await addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      );
      await legacy.db.fiscalPeriods.remove(
        await periodIdNamed(legacy, "2026年分"),
      );
      await legacy.db.fiscalPeriods.create(USER, {
        name: "2027年分",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
    });

    const changes = await legacyBook.detectChanges();

    expect(
      changes?.changed.map(({ label, movedLastChangedAt }) => [
        label.name,
        movedLastChangedAt,
      ]),
    ).toEqual([
      [
        "2025年分",
        moved.periods.find(
          (period: { label: { name: string } }) =>
            period.label.name === "2025年分",
        ).movedLastChangedAt,
      ],
      ["2027年分", null],
    ]);
    expect(changes?.removed).toEqual([
      { name: "2026年分", startDate: "2026-01-01", endDate: "2026-12-31" },
    ]);
  });

  it("does not call a period removed when the previous version still holds it in a form that cannot be read", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, current } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    const database = new DatabaseSync(filePath);
    try {
      database.exec("PRAGMA ignore_check_constraints = ON");
      database.prepare(UNREADABLE_PHASE_SQL).run("2026年分");
    } finally {
      database.close();
    }
    current.bytes = new Uint8Array(fs.readFileSync(filePath));

    expect(await legacyBook.detectChanges()).toBeNull();
    expect(
      await (await openBooks(store)).db.fiscalPeriods.getAll(USER),
    ).toHaveLength(2);
  });

  it("keeps telling of a period the previous version removed without splitting it again while it does not change", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, current, splitIntoPeriods } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) =>
      legacy.db.fiscalPeriods.remove(await periodIdNamed(legacy, "2026年分")),
    );

    const first = await legacyBook.detectChanges();
    splitIntoPeriods.mockClear();
    const again = await legacyBook.detectChanges();

    for (const changes of [first, again]) {
      expect(changes?.changed).toEqual([]);
      expect(changes?.removed.map(({ name }) => name)).toEqual(["2026年分"]);
    }
    expect(splitIntoPeriods).not.toHaveBeenCalled();
  });

  it("still tells of a removed period after the changed ones are moved again", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const { legacyBook, current } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) => {
      await addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      );
      await legacy.db.fiscalPeriods.remove(
        await periodIdNamed(legacy, "2026年分"),
      );
    });

    const changes = await legacyBook.detectChanges();
    changes!.accept(new Map([[changes!.changed[0]!.fiscalPeriodId, 12345]]));
    const afterwards = await legacyBook.detectChanges();

    expect(afterwards?.changed).toEqual([]);
    expect(afterwards?.removed.map(({ name }) => name)).toEqual(["2026年分"]);
  });

  it("finds the same changes again until they are accepted, and nothing after", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(1);
    const { legacyBook, current, storage } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) =>
      addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      ),
    );

    const first = await legacyBook.detectChanges();
    const second = await legacyBook.detectChanges();
    const fiscalPeriodId = second!.changed[0]!.fiscalPeriodId;
    second!.accept(new Map([[fiscalPeriodId, 12345]]));
    const record = JSON.parse(storage.getItem("openkk.legacy-book.watch")!);

    expect(first?.changed).toHaveLength(1);
    expect(second?.changed).toHaveLength(1);
    expect(await legacyBook.detectChanges()).toBeNull();
    expect(record.periods).toEqual([
      expect.objectContaining({ fiscalPeriodId, movedLastChangedAt: 12345 }),
    ]);
  });

  it("takes the previous version as it is when nothing was remembered, and watches it from then on", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(1);
    const { legacyBook, current, storage } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    storage.removeItem("openkk.legacy-book.watch");

    const firstLook = await legacyBook.detectChanges();
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) =>
      addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      ),
    );
    const changes = await legacyBook.detectChanges();

    expect(firstLook).toBeNull();
    expect(
      changes?.changed.map(({ label, movedLastChangedAt }) => [
        label.name,
        movedLastChangedAt,
      ]),
    ).toEqual([["2025年分", null]]);
  });

  it("finishes the move and starts even when what it moved cannot be remembered, and then watches nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = emptyStore();
    const broken = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const { legacyBook, state } = watchedSetup(
      await legacyDatabaseFile(1),
      broken,
    );

    const moved = await legacyBook.moveInto(store, () => {});

    expect(moved.movedFiscalPeriodIds).toHaveLength(1);
    expect(state.moved).toBe(true);
    expect(await store.list()).toHaveLength(1);
    expect(await legacyBook.detectChanges()).toBeNull();
  });

  it("reads the same fingerprints again from the same database, and another one only for the period whose stored rows changed", async () => {
    const filePath = await legacyDatabaseFile(2);
    const before = await splitLegacyDatabaseIntoPeriods(
      new Uint8Array(fs.readFileSync(filePath)),
      USER,
    );
    const again = await splitLegacyDatabaseIntoPeriods(
      new Uint8Array(fs.readFileSync(filePath)),
      USER,
    );
    const after = await splitLegacyDatabaseIntoPeriods(
      await changeLegacyDatabase(filePath, async (legacy) =>
        addLegacySale(
          legacy,
          await periodIdNamed(legacy, "2025年分"),
          "前の版で足した売上",
        ),
      ),
      USER,
    );
    const fingerprints = (split: typeof before) =>
      split.periods.map(({ label, fingerprint }) => [label.name, fingerprint]);

    expect(fingerprints(again)).toEqual(fingerprints(before));
    expect(
      fingerprints(after).map(([name, fingerprint], index) => [
        name,
        fingerprint === fingerprints(before)[index]![1],
      ]),
    ).toEqual([
      ["2025年分", false],
      ["2026年分", true],
    ]);
  });

  it("moves the changes of the previous version into the books, asking only when the app changed the period too", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(1);
    const { legacyBook, current } = watchedSetup(filePath);
    await legacyBook.moveInto(store, () => {});
    current.bytes = await changeLegacyDatabase(filePath, async (legacy) =>
      addLegacySale(
        legacy,
        await periodIdNamed(legacy, "2025年分"),
        "前の版で足した売上",
      ),
    );
    const books = await openBooks(store);
    const files = createInAppBookFiles({
      books,
      platform: {
        storage: memoryStorage(),
        files: { save: () => {}, saveBookFile: async () => "saved" },
      },
      legacyUnmovedFiscalPeriods: [],
      rememberLegacyUnmovedFiscalPeriods: null,
      legacySetAsideFiscalPeriods: [],
      rememberLegacySetAsideFiscalPeriods: null,
      legacyMergedFiscalPeriods: [],
      rememberLegacyMergedFiscalPeriods: null,
      splitLegacyDatabaseFile: null,
      saveLegacyDatabaseFile: null,
      legacyMovedFiscalPeriodIds: [],
      legacyBookWatch: legacyBook,
      userId: USER,
      now: () => Date.now(),
    });
    await vi.waitFor(() =>
      expect(files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );
    const [period] = await books.db.fiscalPeriods.getAll(USER);

    expect(files.saveTracking.legacyChangesOverwritingApp()).toEqual([]);
    await books.db.entries.create(USER, period!.id, {
      date: "2025-08-01",
      description: "アプリで足した売上",
      localId: null,
      businessRate: 1,
      lines: [
        { ...line, side: "debit", bookAccountId: "acct_cash", amount: 700 },
        { ...line, side: "credit", bookAccountId: "acct_sales", amount: 700 },
      ],
    });
    expect(files.saveTracking.legacyChangesOverwritingApp()).toEqual([
      { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    ]);
    await files.saveTracking.moveLegacyBookChanges();

    expect(
      (await books.db.entries.getAll(period!.id)).map(
        ({ description }) => description,
      ),
    ).toEqual(["2025年の売上", "前の版で足した売上"]);
    expect(files.saveTracking.getLegacyBookChanges()).toBeNull();
    expect(await legacyBook.detectChanges()).toBeNull();
  });
});

describe("legacy book: a database no build could read, moved once a new build can", () => {
  it("forgets the periods it moved from the periods not moved, in the app and in the record", async () => {
    const store = emptyStore();
    const filePath = await legacyDatabaseFile(2);
    const moving = watchedSetup(filePath);
    moving.splitIntoPeriods.mockImplementationOnce(async () => ({
      periods: [],
      unmovedFiscalPeriods: [
        { fiscalPeriodId: null, name: null, startDate: null, endDate: null },
      ],
      mergedFiscalPeriods: [],
      fiscalPeriodIdsInLegacyDatabase: null,
    }));
    await moving.legacyBook.moveInto(store, () => {});
    const legacyBook = createLegacyBook({
      ...moving.dependencies,
      buildId: "build-2",
    });
    const books = await openBooks(store);
    const files = createInAppBookFiles({
      books,
      platform: {
        storage: memoryStorage(),
        files: { save: () => {}, saveBookFile: async () => "saved" },
      },
      legacyUnmovedFiscalPeriods:
        moving.dependencies.unmovedFiscalPeriodsRecord.read(),
      rememberLegacyUnmovedFiscalPeriods: (periods) =>
        legacyBook.rememberUnmovedFiscalPeriods(periods),
      legacySetAsideFiscalPeriods: [],
      rememberLegacySetAsideFiscalPeriods: null,
      legacyMergedFiscalPeriods: [],
      rememberLegacyMergedFiscalPeriods: null,
      splitLegacyDatabaseFile: null,
      saveLegacyDatabaseFile: null,
      legacyMovedFiscalPeriodIds: [],
      legacyBookWatch: legacyBook,
      userId: USER,
      now: () => Date.now(),
    });
    await vi.waitFor(() =>
      expect(files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    const moved = await files.saveTracking.moveLegacyBookChanges();

    expect(moved.fiscalPeriodIds).toHaveLength(2);
    expect(
      (await books.db.fiscalPeriods.getAll(USER)).map(({ name }) => name),
    ).toEqual(["2025年分", "2026年分"]);
    expect(files.saveTracking.getLegacyUnmovedFiscalPeriods()).toEqual([]);
    expect(moving.dependencies.unmovedFiscalPeriodsRecord.read()).toEqual([]);
  });
});
