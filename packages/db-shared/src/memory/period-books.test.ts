import { afterEach, describe, expect, it } from "vitest";

import { openMemoryBook } from "./memory-book.js";
import type {
  DbSnapshot,
  FiscalPeriodDbRecord,
  OpenkkDbPort,
} from "@rubydogjp/openkk-engine";

import fs from "node:fs";

import { openBookFile } from "../../../file-adapter/src/index.js";
import {
  bookBytesAsTheLastReleaseWroteThem,
  changedBookBytes,
  closeTestBooks,
  emptyStore,
  openTestBooks,
  seededBookBytes,
  seededStore,
  tempBookPath,
  createMemoryBookStore,
} from "../../test-support/books.js";
import { SCHEMA_VERSION } from "../sql/schema.js";
import { splitBookFile } from "./book-file.js";
import {
  type BookImportExpectation,
  type BookStore,
  type InspectedBookPeriod,
} from "./index.js";
import { BookImportChangedError } from "./period-books.js";

afterEach(closeTestBooks);

const USER = "user-1";

const period2026 = {
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
};

const period2027 = {
  name: "2027年分",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
};

const line = {
  partnerName: "",
  taxCategoryId: "tax_out_of_scope",
  businessCategoryId: "",
};

type ChangedBooks = { db: OpenkkDbPort; flush(): Promise<void> };

const CAMERA = {
  name: "カメラ",
  acquisitionDate: "2026-04-01",
  acquisitionCost: 120_000,
  acquisitionPaidFrom: null,
  usefulLife: 4,
  depreciationMethod: "straight_line" as const,
  depreciationRate: 0.25,
  openingBookValue: null,
  businessRate: 0.8,
  bookAccountId: "acct_equipment",
};

function entryInput(description: string, date: string, amount: number) {
  return {
    date,
    description,
    localId: null,
    businessRate: 1,
    lines: [
      { ...line, side: "debit" as const, bookAccountId: "acct_cash", amount },
      { ...line, side: "credit" as const, bookAccountId: "acct_sales", amount },
    ],
  };
}

function seedPeriod(
  id: string,
  range: { name: string; startDate: string; endDate: string },
  userId: string,
): FiscalPeriodDbRecord {
  return {
    id,
    userId,
    ...range,
    phase: "journalizing",
    archiveStatus: "active",
    archivedAt: null,
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    opening: { balanceLines: [], journals: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function seedOf(...fiscalPeriods: FiscalPeriodDbRecord[]): DbSnapshot {
  return { fiscalPeriods, entries: [], fixedAssets: [] };
}

function expectationsOf(
  inspected: readonly InspectedBookPeriod[],
): BookImportExpectation[] {
  return inspected.map(({ fiscalPeriod, relation }) => ({
    fiscalPeriodId: fiscalPeriod.id,
    relation: relation.kind,
    existingFiscalPeriodId:
      relation.kind === "same_period" || relation.kind === "same_dates"
        ? relation.existing.id
        : null,
    existingLastChangedAt:
      relation.kind === "same_period" || relation.kind === "same_dates"
        ? relation.existingLastChangedAt
        : null,
  }));
}

async function closedPeriod(
  books: Awaited<ReturnType<typeof openTestBooks>>,
): Promise<FiscalPeriodDbRecord> {
  const { db } = books.adapter;
  const created = await db.fiscalPeriods.create(USER, period2026);
  await db.fiscalPeriods.start(created.id);
  await db.fiscalPeriods.patch(created.id, { openingBalancesCompleted: true });
  await db.entries.create(
    USER,
    created.id,
    entryInput("売上", "2026-06-01", 5000),
  );
  await db.preClosings.run(created.id);
  await db.closings.run(created.id, []);
  return db.fiscalPeriods.patch(created.id, {
    documentsReceivedCompleted: true,
  });
}

describe("openPeriodBooks storage", () => {
  it("keeps each fiscal period in its own book and reads them back", async () => {
    const first = await openTestBooks(emptyStore());
    const a = await first.adapter.db.fiscalPeriods.create(USER, period2026);
    const b = await first.adapter.db.fiscalPeriods.create(USER, period2027);
    await first.adapter.db.fiscalPeriods.start(a.id);
    await first.adapter.db.entries.create(
      USER,
      a.id,
      entryInput("売上", "2026-06-01", 1000),
    );
    await first.adapter.flush();

    const names = await first.store.list();
    const reopened = await openTestBooks(first.store);

    expect(names).toHaveLength(2);
    for (const name of names) {
      const bytes = await first.store.read(name);
      const book = await openMemoryBook(bytes);
      expect(book.listFiscalPeriodIds()).toHaveLength(1);
      book.close();
    }
    expect(
      (await reopened.adapter.db.fiscalPeriods.getAll(USER)).map(
        (period) => period.id,
      ),
    ).toEqual([a.id, b.id]);
    expect(await reopened.adapter.db.entries.getAll(a.id)).toHaveLength(1);
    expect(reopened.adapter.unreadableBooks).toEqual([]);
  });

  it.each<
    [string, (books: ChangedBooks, fiscalPeriodId: string) => Promise<unknown>]
  >([
    [
      "a fixed asset made",
      ({ db }, fiscalPeriodId) =>
        db.fixedAssets.create(USER, fiscalPeriodId, CAMERA),
    ],
    [
      "a fixed asset changed",
      async ({ db, flush }, fiscalPeriodId) => {
        const asset = await db.fixedAssets.create(USER, fiscalPeriodId, CAMERA);
        await flush();
        return db.fixedAssets.patch(asset.id, { name: "名前を変えたカメラ" });
      },
    ],
    [
      "a fixed asset removed",
      async ({ db, flush }, fiscalPeriodId) => {
        const asset = await db.fixedAssets.create(USER, fiscalPeriodId, CAMERA);
        await flush();
        return db.fixedAssets.remove(asset.id);
      },
    ],
    [
      "a provisional closing",
      ({ db }, fiscalPeriodId) => db.preClosings.run(fiscalPeriodId),
    ],
    [
      "a provisional closing taken back",
      async ({ db, flush }, fiscalPeriodId) => {
        await db.preClosings.run(fiscalPeriodId);
        await flush();
        return db.preClosings.cancel(fiscalPeriodId);
      },
    ],
  ])(
    "keeps %s when it is the last change before the books are opened again",
    async (_label, change) => {
      const first = await openTestBooks(emptyStore());
      const created = await first.adapter.db.fiscalPeriods.create(
        USER,
        period2026,
      );
      await first.adapter.db.fiscalPeriods.start(created.id);
      await first.adapter.db.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
      });
      await first.adapter.flush();

      await change(first.adapter, created.id);
      await first.adapter.flush();
      const reopened = await openTestBooks(first.store);
      const expected = {
        period: await first.adapter.db.fiscalPeriods.getById(created.id),
        fixedAssets: await first.adapter.db.fixedAssets.getAll(created.id),
      };

      expect({
        period: await reopened.adapter.db.fiscalPeriods.getById(created.id),
        fixedAssets: await reopened.adapter.db.fixedAssets.getAll(created.id),
      }).toEqual(expected);
    },
  );

  it("keeps a closed period and its closing entries after the books are opened again", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    await db.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
    });
    await db.entries.create(
      USER,
      created.id,
      entryInput("売上", "2026-06-01", 5000),
    );
    await db.preClosings.run(created.id);
    await db.closings.run(created.id, [
      {
        ...entryInput("本締めで作る仕訳", "2026-12-31", 1000),
        localId: "virtual:closing-kept",
      },
    ]);
    await books.adapter.flush();

    const reopened = await openTestBooks(books.store);

    expect(
      await reopened.adapter.db.fiscalPeriods.getById(created.id),
    ).toMatchObject({ phase: "post_closing" });
    expect(
      (await reopened.adapter.db.entries.getAll(created.id)).map(
        (entry) => entry.localId,
      ),
    ).toContain("virtual:closing-kept");
  });

  it("finds entries and fixed assets by ID in whichever book holds them", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const a = await db.fiscalPeriods.create(USER, period2026);
    const b = await db.fiscalPeriods.create(USER, period2027);
    await db.fiscalPeriods.start(a.id);
    await db.fiscalPeriods.start(b.id);
    const inA = await db.entries.create(
      USER,
      a.id,
      entryInput("A", "2026-06-01", 100),
    );
    const inB = await db.entries.create(
      USER,
      b.id,
      entryInput("B", "2027-06-01", 200),
    );
    const assetInB = await db.fixedAssets.create(USER, b.id, {
      name: "PC",
      acquisitionDate: "2027-04-01",
      acquisitionCost: 200_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      depreciationRate: 0.25,
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await db.entries.update(inB.id, entryInput("B2", "2027-06-02", 300));
    await db.entries.remove(inA.id);
    const patchedAsset = await db.fixedAssets.patch(assetInB.id, {
      name: "PC2",
    });

    expect(await db.entries.getAll(a.id)).toEqual([]);
    expect((await db.entries.getById(inB.id))?.description).toBe("B2");
    expect(await db.entries.getById("missing")).toBeNull();
    expect(patchedAsset.name).toBe("PC2");
    expect(await db.fixedAssets.getById(assetInB.id)).toEqual(patchedAsset);
    expect(await db.fixedAssets.getById("missing")).toBeNull();
    await db.fixedAssets.remove(assetInB.id);
    expect(await db.fixedAssets.getById(assetInB.id)).toBeNull();
    expect(await db.fixedAssets.getAll(b.id)).toEqual([]);
  });

  it("answers the rule of the period's phase before an overlap with another book, as one database does", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    await db.fiscalPeriods.create(USER, period2026);
    const next = await db.fiscalPeriods.create(USER, period2027);
    await db.fiscalPeriods.start(next.id);

    await expect(
      db.fiscalPeriods.patch(next.id, { startDate: "2026-12-01" }),
    ).rejects.toThrow(/cannot update startDate from phase journalizing/);
  });

  it("rejects a period that overlaps a period in another book", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    await db.fiscalPeriods.create(USER, period2026);
    const next = await db.fiscalPeriods.create(USER, period2027);

    await expect(
      db.fiscalPeriods.create(USER, {
        name: "重なる",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
      }),
    ).rejects.toThrow(/overlaps active fiscal period/);
    await expect(
      db.fiscalPeriods.patch(next.id, { startDate: "2026-12-01" }),
    ).rejects.toThrow(/overlaps active fiscal period/);
    await expect(
      db.fiscalPeriods.importArchived(USER, {
        fiscalPeriod: {
          ...period2026,
          phase: "post_closing",
          openingBalancesCompleted: true,
          documentsReceivedCompleted: true,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [],
        fixedAssets: [],
      }),
    ).rejects.toThrow(/overlaps active fiscal period/);
    expect(await books.store.list()).toHaveLength(2);
  });

  it("carries a closed period into a new book and into a started period of another book", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const source = await closedPeriod(books);

    const next = await db.fiscalPeriods.createNext(USER, {
      sourceFiscalPeriodId: source.id,
      ...period2027,
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: true,
    });
    const cash = next.opening.balanceLines.find(
      (balance) => balance.accountId === "a:現金",
    );
    await db.fiscalPeriods.start(next.id);
    const reapplied = await db.fiscalPeriods.applyCarryover(next.id, {
      sourceFiscalPeriodId: source.id,
      carryBalances: true,
      reversalEntryIds: null,
      carryFixedAssets: false,
    });

    expect(await books.store.list()).toHaveLength(2);
    expect(next.openingBalancesCompleted).toBe(true);
    expect(cash?.amount).toBe(5000);
    expect(
      reapplied.opening.balanceLines.map(({ accountId, amount }) => ({
        accountId,
        amount,
      })),
    ).toEqual(
      next.opening.balanceLines.map(({ accountId, amount }) => ({
        accountId,
        amount,
      })),
    );
    await expect(
      db.fiscalPeriods.applyCarryover(next.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: false,
        reversalEntryIds: ["missing-entry"],
        carryFixedAssets: false,
      }),
    ).rejects.toThrow(/Reversal entry missing-entry not found/);
  });

  it("leaves an asset of the old straight-line method, and one on an account that is not depreciated, out of the carried fixed assets", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    await db.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
    });
    const asset = {
      depreciationMethod: "straight_line" as const,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    };
    await db.fixedAssets.create(USER, created.id, {
      ...asset,
      name: "2007 年 3 月に買った店舗",
      acquisitionDate: "2007-03-31",
      acquisitionCost: 3_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 22,
      depreciationRate: 0.046,
      openingBookValue: 1_200_000,
    });
    await db.fixedAssets.create(USER, created.id, {
      ...asset,
      name: "前の版で入れた土地",
      bookAccountId: "acct_land",
      acquisitionDate: "2025-01-01",
      acquisitionCost: 5_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 47,
      depreciationRate: 0.022,
      openingBookValue: 5_000_000,
    });
    const printer = await db.fixedAssets.create(USER, created.id, {
      ...asset,
      name: "償却を終えたプリンター",
      acquisitionDate: "2019-04-01",
      acquisitionCost: 120_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationRate: 0.25,
      openingBookValue: 1,
    });
    await db.fixedAssets.patch(printer.id, { status: "retired" });
    await db.preClosings.run(created.id);
    await db.closings.run(created.id, []);
    await db.fiscalPeriods.patch(created.id, {
      documentsReceivedCompleted: true,
    });

    const next = await db.fiscalPeriods.createNext(USER, {
      sourceFiscalPeriodId: created.id,
      ...period2027,
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: true,
    });

    expect(
      (await db.fixedAssets.getAll(next.id)).map((carried) => carried.name),
    ).toEqual(["償却を終えたプリンター"]);
  });

  it("keeps the assets outside the ledger of the period it carries into, since the period before does not carry them", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    await db.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
    });
    const asset = {
      depreciationMethod: "straight_line" as const,
      businessRate: 1,
      bookAccountId: "acct_equipment",
      usefulLife: 4,
      depreciationRate: 0.25,
    };
    await db.fixedAssets.create(USER, created.id, {
      ...asset,
      name: "前からの機械",
      acquisitionDate: "2024-04-01",
      acquisitionCost: 240_000,
      acquisitionPaidFrom: null,
      openingBookValue: 150_000,
    });
    await db.preClosings.run(created.id);
    await db.closings.run(created.id, []);
    await db.fiscalPeriods.patch(created.id, {
      documentsReceivedCompleted: true,
    });
    const next = await db.fiscalPeriods.createNext(USER, {
      sourceFiscalPeriodId: created.id,
      ...period2027,
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: false,
    });
    await db.fixedAssets.create(USER, next.id, {
      ...asset,
      name: "手で入れた機械",
      acquisitionDate: "2024-04-01",
      acquisitionCost: 240_000,
      acquisitionPaidFrom: null,
      openingBookValue: 90_000,
    });
    await db.fixedAssets.create(USER, next.id, {
      ...asset,
      name: "店の土地",
      bookAccountId: "acct_land",
      acquisitionDate: "2015-04-01",
      acquisitionCost: 5_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 47,
      depreciationRate: 0.022,
      openingBookValue: 5_000_000,
    });
    await db.fixedAssets.create(USER, next.id, {
      ...asset,
      name: "古い倉庫",
      bookAccountId: "acct_building",
      acquisitionDate: "2005-04-01",
      acquisitionCost: 3_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 22,
      depreciationRate: 0.046,
      openingBookValue: 800_000,
    });

    await db.fiscalPeriods.applyCarryover(next.id, {
      sourceFiscalPeriodId: created.id,
      carryBalances: false,
      reversalEntryIds: null,
      carryFixedAssets: true,
    });

    expect(
      (await db.fixedAssets.getAll(next.id)).map((kept) => kept.name).sort(),
    ).toEqual(["前からの機械", "古い倉庫", "店の土地"].sort());
  });

  it("does not leave a book behind when the next period cannot be created", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const open = await db.fiscalPeriods.create(USER, period2026);

    await expect(
      db.fiscalPeriods.createNext(USER, {
        sourceFiscalPeriodId: open.id,
        ...period2027,
        carryBalances: true,
        reversalEntryIds: [],
        carryFixedAssets: true,
      }),
    ).rejects.toThrow(/Carryover requires closing/);

    expect(await books.store.list()).toHaveLength(1);
    expect(await db.fiscalPeriods.getAll(USER)).toHaveLength(1);
  });

  it("removes the book file when its period is removed", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);

    await db.fiscalPeriods.remove(created.id);

    expect(await books.store.list()).toEqual([]);
    expect(await db.fiscalPeriods.getById(created.id)).toBeNull();
    expect(books.removedFiscalPeriodIds).toEqual([created.id]);
  });

  it("skips a book it cannot read and leaves the file in the store", async () => {
    const good = await seededBookBytes(
      seedOf(seedPeriod("fp-good", period2026, USER)),
    );
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", new TextEncoder().encode("not a database at all")],
        ["b.openkk", good],
      ]),
    );

    const books = await openTestBooks(store);

    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual(["fp-good"]);
    expect(
      books.adapter.unreadableBooks.map(({ storedName, fiscalPeriod }) => ({
        storedName,
        fiscalPeriod,
      })),
    ).toEqual([
      {
        storedName: "a.openkk",
        fiscalPeriod: { name: null, startDate: null, endDate: null },
      },
    ]);
    expect(await store.list()).toHaveLength(2);
  });

  it("does not make a period on the dates of a period in a book it cannot read, so the two do not stand side by side once that book reads again", async () => {
    const hidden = changedBookBytes(
      await seededBookBytes(seedOf(seedPeriod("fp-hidden", period2026, USER))),
      [
        `UPDATE openkk_meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema_version'`,
      ],
    );
    const books = await openTestBooks(
      createMemoryBookStore(new Map([["a.openkk", hidden]])),
    );
    expect(
      books.adapter.unreadableBooks.map(({ fiscalPeriodId }) => fiscalPeriodId),
    ).toEqual(["fp-hidden"]);

    await expect(
      books.adapter.db.fiscalPeriods.create(USER, period2026),
    ).rejects.toThrow("overlaps active fiscal period fp-hidden");
    const next = await books.adapter.db.fiscalPeriods.create(USER, period2027);
    await expect(
      books.adapter.db.fiscalPeriods.patch(next.id, {
        startDate: "2026-12-01",
      }),
    ).rejects.toThrow("overlaps active fiscal period fp-hidden");
    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([next.id]);
  });

  it("tells a book file on the dates of a period in a book it cannot read apart from a new one, and does not import it", async () => {
    const hidden = changedBookBytes(
      await seededBookBytes(seedOf(seedPeriod("fp-hidden", period2026, USER))),
      [
        `UPDATE openkk_meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema_version'`,
      ],
    );
    const elsewhere = await openTestBooks(emptyStore());
    const other = await elsewhere.adapter.db.fiscalPeriods.create(USER, {
      name: "2026年度",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
    });
    const file = await elsewhere.adapter.exportBook(other.id);
    const books = await openTestBooks(
      createMemoryBookStore(new Map([["a.openkk", hidden]])),
    );

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);

    expect(inspected[0]?.relation).toEqual({
      kind: "overlapping_unreadable_book",
      existing: books.adapter.unreadableBooks[0]!.fiscalPeriod,
    });
    await expect(
      books.adapter.importBookFile(
        file!.bytes,
        USER,
        expectationsOf(inspected),
      ),
    ).rejects.toBeInstanceOf(BookImportChangedError);
    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
  });

  it("does not take in a backup of the same period whose new dates reach a period in a book it cannot read", async () => {
    const hidden = changedBookBytes(
      await seededBookBytes(seedOf(seedPeriod("fp-hidden", period2026, USER))),
      [
        `UPDATE openkk_meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema_version'`,
      ],
    );
    const books = await openTestBooks(
      createMemoryBookStore(new Map([["a.openkk", hidden]])),
    );
    const mine = await books.adapter.db.fiscalPeriods.create(USER, {
      name: "2025年分",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
    const exported = await books.adapter.exportBook(mine.id);
    const movedIntoTheHiddenYear = changedBookBytes(exported!.bytes, [
      `UPDATE fiscal_periods SET data = json_set(data, '$.startDate', '2025-02-01', '$.endDate', '2026-01-31') WHERE id = '${mine.id}'`,
    ]);

    const inspected = await books.adapter.inspectBookFile(
      movedIntoTheHiddenYear,
      USER,
    );

    expect(inspected[0]?.relation.kind).toBe("overlapping_unreadable_book");
    await expect(
      books.adapter.importBookFile(movedIntoTheHiddenYear, USER, [
        { ...expectationsOf(inspected)[0]!, relation: "same_period" },
      ]),
    ).rejects.toBeInstanceOf(BookImportChangedError);
    expect(
      (await books.adapter.db.fiscalPeriods.getById(mine.id))?.endDate,
    ).toBe("2025-12-31");
  });

  it("does not take in an archive on the dates of a period in a book it cannot read", async () => {
    const hidden = changedBookBytes(
      await seededBookBytes(seedOf(seedPeriod("fp-hidden", period2026, USER))),
      [
        `UPDATE openkk_meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema_version'`,
      ],
    );
    const books = await openTestBooks(
      createMemoryBookStore(new Map([["a.openkk", hidden]])),
    );

    await expect(
      books.adapter.db.fiscalPeriods.importArchived(USER, {
        fiscalPeriod: {
          name: "2026年度",
          startDate: "2026-04-01",
          endDate: "2027-03-31",
          phase: "pre_opening",
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [],
        fixedAssets: [],
      }),
    ).rejects.toThrow("overlaps active fiscal period fp-hidden");
    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
  });

  it("writes back a book it moved to the current form on opening, so the next start keeps its stamp", async () => {
    const legacy = await bookBytesAsTheLastReleaseWroteThem(
      seedOf(seedPeriod("fp-old-form", period2026, USER)),
      [],
    );
    const store = createMemoryBookStore(new Map([["old.openkk", legacy]]));
    const first = await openTestBooks(store);
    const stampOnFirstStart = first.adapter.lastChangedAt("fp-old-form");
    await first.adapter.flush();
    const stored = await store.read("old.openkk");
    first.adapter.close();
    await new Promise((resolve) => setTimeout(resolve, 1_100));

    const second = await openTestBooks(store);

    expect(stored).not.toEqual(legacy);
    expect(second.adapter.lastChangedAt("fp-old-form")).toBe(stampOnFirstStart);
  });

  it("keeps only the first of two books that hold the same period", async () => {
    const bytes = await seededBookBytes(
      seedOf(seedPeriod("fp-same", period2026, USER)),
    );
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", bytes],
        ["b.openkk", bytes],
      ]),
    );

    const books = await openTestBooks(store);

    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toHaveLength(1);
    expect(
      books.adapter.unreadableBooks.map(({ storedName, fiscalPeriod }) => ({
        storedName,
        fiscalPeriod,
      })),
    ).toEqual([{ storedName: "b.openkk", fiscalPeriod: period2026 }]);
  });

  it("removes the other copy of a period with the period, so it does not come back at the next start", async () => {
    const bytes = await seededBookBytes(
      seedOf(seedPeriod("fp-same", period2026, USER)),
    );
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", bytes],
        ["b.openkk", bytes],
      ]),
    );
    const books = await openTestBooks(store);

    await books.adapter.db.fiscalPeriods.remove("fp-same");

    expect(books.adapter.unreadableBooks).toEqual([]);
    expect(await store.list()).toEqual([]);
    const reopened = await openTestBooks(store);
    expect(await reopened.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
  });

  it("keeps the period and both copies, and reports the failure, when its older copy cannot be removed, so the period does not come back at the next start", async () => {
    const bytes = await seededBookBytes(
      seedOf(seedPeriod("fp-same", period2026, USER)),
    );
    const inner = createMemoryBookStore(
      new Map([
        ["a.openkk", bytes],
        ["b.openkk", bytes],
      ]),
    );
    let refusing = true;
    const store = {
      ...inner,
      async remove(name: string) {
        if (refusing && name === "b.openkk") {
          throw new Error("the copy is locked");
        }
        await inner.remove(name);
      },
    };
    const books = await openTestBooks(store);
    expect(books.adapter.unreadableBooks[0]?.olderCopyOf).toBe("fp-same");

    await expect(
      books.adapter.db.fiscalPeriods.remove("fp-same"),
    ).rejects.toThrow("the copy is locked");

    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual(["fp-same"]);
    expect(await inner.list()).toEqual(["a.openkk", "b.openkk"]);
    expect(books.removedFiscalPeriodIds).toEqual([]);

    refusing = false;
    await books.adapter.db.fiscalPeriods.remove("fp-same");
    expect(await inner.list()).toEqual([]);
    const reopened = await openTestBooks(store);
    expect(await reopened.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
  });
});

describe("openPeriodBooks removing a period whose book cannot be removed", () => {
  it("keeps the period and its book, and reports the failure, so the same period cannot be made twice", async () => {
    const bytes = await seededBookBytes(
      seedOf(seedPeriod("fp-2026", period2026, USER)),
    );
    const inner = createMemoryBookStore(new Map([["a.openkk", bytes]]));
    let refusing = true;
    const store = {
      ...inner,
      async remove(name: string) {
        if (refusing) throw new Error("the book is locked");
        await inner.remove(name);
      },
    };
    const books = await openTestBooks(store);

    await expect(
      books.adapter.db.fiscalPeriods.remove("fp-2026"),
    ).rejects.toThrow("the book is locked");

    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual(["fp-2026"]);
    expect(books.removedFiscalPeriodIds).toEqual([]);
    await expect(
      books.adapter.db.fiscalPeriods.create(USER, {
        name: "2026年分",
        startDate: period2026.startDate,
        endDate: period2026.endDate,
      }),
    ).rejects.toThrow(/overlaps/);

    refusing = false;
    await books.adapter.db.fiscalPeriods.remove("fp-2026");
    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
    expect(books.removedFiscalPeriodIds).toEqual(["fp-2026"]);
    expect(await inner.list()).toEqual([]);
  });
});

describe("openPeriodBooks saving", () => {
  function gatedStore(): {
    store: BookStore;
    writes: string[];
    failNext(): void;
    hold(): () => void;
  } {
    const inner = emptyStore();
    const writes: string[] = [];
    let failing = false;
    let gate: Promise<void> | null = null;
    return {
      writes,
      failNext() {
        failing = true;
      },
      hold() {
        let open: () => void = () => {};
        gate = new Promise<void>((resolve) => {
          open = resolve;
        });
        return () => {
          gate = null;
          open();
        };
      },
      store: {
        list: () => inner.list(),
        read: (name) => inner.read(name),
        remove: (name) => inner.remove(name),
        async write(name, bytes) {
          if (gate != null) await gate;
          if (failing) {
            failing = false;
            throw new Error("disk full");
          }
          writes.push(name);
          await inner.write(name, bytes);
        },
      },
    };
  }

  it("returns from a change only after the book is written, and still returns when the write fails, naming only the period of the book it could not write", async () => {
    const gated = gatedStore();
    const books = await openTestBooks(gated.store);
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    expect(books.adapter.storageStatus()).toBe("saved");

    const release = gated.hold();
    let returned = false;
    const creating = db.entries
      .create(USER, created.id, entryInput("売上", "2026-06-01", 100))
      .then(() => {
        returned = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(returned).toBe(false);
    release();
    await creating;
    expect(books.adapter.storageStatus()).toBe("saved");
    expect(await db.entries.getAll(created.id)).toHaveLength(1);

    expect(books.adapter.fiscalPeriodIdsNotStored()).toEqual([]);

    await db.fiscalPeriods.create(USER, period2027);
    await books.adapter.flush();
    gated.failNext();
    await db.entries.create(
      USER,
      created.id,
      entryInput("売上", "2026-06-02", 200),
    );
    expect(books.adapter.storageStatus()).toBe("failed");
    expect(books.adapter.fiscalPeriodIdsNotStored()).toEqual([created.id]);
  });

  it("saves a changed book, writing only the latest content while a save is running", async () => {
    const gated = gatedStore();
    const books = await openTestBooks(gated.store);
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    await books.adapter.flush();
    gated.writes.length = 0;
    const statuses: string[] = [];
    books.adapter.subscribe(() => statuses.push(books.adapter.storageStatus()));

    const release = gated.hold();
    let returned = false;
    const creating = Promise.all(
      [100, 200, 300].map((amount) =>
        db.entries.create(
          USER,
          created.id,
          entryInput("売上", "2026-06-01", amount),
        ),
      ),
    ).then(() => {
      returned = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(returned).toBe(false);
    expect(books.adapter.storageStatus()).toBe("saving");
    release();
    await creating;

    expect(books.adapter.storageStatus()).toBe("saved");
    expect(gated.writes).toHaveLength(2);
    expect(books.adapter.storageStatus()).toBe("saved");
    expect(statuses).toContain("saving");
    const reopened = await openTestBooks(gated.store);
    expect(await reopened.adapter.db.entries.getAll(created.id)).toHaveLength(
      3,
    );
  });

  it("reports a failed save and saves again on the next change", async () => {
    const gated = gatedStore();
    const books = await openTestBooks(gated.store);
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await books.adapter.flush();

    gated.failNext();
    await db.fiscalPeriods.patch(created.id, { name: "2026年" });
    expect(books.adapter.storageStatus()).toBe("failed");
    expect(books.saveErrors).toHaveLength(1);

    await books.adapter.flush();

    expect(books.adapter.storageStatus()).toBe("saved");
    const reopened = await openTestBooks(gated.store);
    expect(
      (await reopened.adapter.db.fiscalPeriods.getById(created.id))?.name,
    ).toBe("2026年");
  });

  it("removes or replaces a book while its last change is still waiting to be saved", async () => {
    const gated = gatedStore();
    const books = await openTestBooks(gated.store);
    const { db } = books.adapter;
    const removed = await db.fiscalPeriods.create(USER, period2026);
    const replaced = await db.fiscalPeriods.create(USER, period2027);
    const exported = await books.adapter.exportBook(replaced.id);
    await books.adapter.flush();
    gated.writes.length = 0;

    const release = gated.hold();
    const changingRemoved = db.fiscalPeriods.patch(removed.id, {
      name: "消す直前に変えた",
    });
    const changingReplaced = db.fiscalPeriods.patch(replaced.id, {
      name: "置き換える直前に変えた",
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const removing = db.fiscalPeriods.remove(removed.id);
    const replacing = books.adapter
      .inspectBookFile(exported!.bytes, USER)
      .then((inspected) =>
        books.adapter.importBookFile(
          exported!.bytes,
          USER,
          expectationsOf(inspected),
        ),
      );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gated.writes).toEqual([]);
    release();
    await Promise.all([changingRemoved, changingReplaced, removing, replacing]);
    await books.adapter.flush();

    expect(await gated.store.list()).toHaveLength(1);
    expect(await db.fiscalPeriods.getById(removed.id)).toBeNull();
    expect((await db.fiscalPeriods.getById(replaced.id))?.name).toBe(
      "2027年分",
    );
    const reopened = await openTestBooks(gated.store);
    expect(
      (await reopened.adapter.db.fiscalPeriods.getAll(USER)).map(
        ({ name }) => name,
      ),
    ).toEqual(["2027年分"]);
  });

  it("keeps saving the book when its replacement cannot be written", async () => {
    const gated = gatedStore();
    const books = await openTestBooks(gated.store);
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    const exported = await books.adapter.exportBook(created.id);
    await db.fiscalPeriods.patch(created.id, { name: "あとで変えた" });
    await books.adapter.flush();
    const inspected = await books.adapter.inspectBookFile(
      exported!.bytes,
      USER,
    );

    gated.failNext();
    await expect(
      books.adapter.importBookFile(
        exported!.bytes,
        USER,
        expectationsOf(inspected),
      ),
    ).rejects.toThrow(/disk full/);
    await db.fiscalPeriods.patch(created.id, { name: "失敗のあとで変えた" });
    await books.adapter.flush();

    const reopened = await openTestBooks(gated.store);
    expect(
      (await reopened.adapter.db.fiscalPeriods.getById(created.id))?.name,
    ).toBe("失敗のあとで変えた");
  });
});

describe("openPeriodBooks book files", () => {
  it("exports a period as a book that holds the same stamp and content", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    await db.entries.create(
      USER,
      created.id,
      entryInput("売上", "2026-06-01", 1000),
    );

    const exported = await books.adapter.exportBook(created.id);
    const file = await openMemoryBook(exported?.bytes ?? null);

    expect(exported?.lastChangedAt).toBe(
      books.adapter.lastChangedAt(created.id),
    );
    expect(file.lastChangedAtOnOpen).toBe(exported?.lastChangedAt);
    expect(await file.db.entries.getAll(created.id)).toHaveLength(1);
    expect(await books.adapter.exportBook("missing")).toBeNull();
    file.close();
  });

  it("leaves no trace of a deleted entry in the bytes it exports", async () => {
    const deletedText = "消した摘要-0123456789";
    const filePath = tempBookPath();
    const file = await openBookFile(filePath, null);
    const created = await file.db.fiscalPeriods.create(USER, period2026);
    await file.db.fiscalPeriods.start(created.id);
    await file.db.entries.create(
      USER,
      created.id,
      entryInput("残す摘要", "2026-06-01", 1000),
    );
    await file.db.entries.create(
      USER,
      created.id,
      entryInput(deletedText, "2026-06-02", 2000),
    );
    file.close();
    const withTrace = changedBookBytes(
      new Uint8Array(fs.readFileSync(filePath)),
      [
        "PRAGMA foreign_keys = ON",
        `DELETE FROM entries WHERE description = '${deletedText}'`,
      ],
    );
    const holdsText = (bytes: Uint8Array) =>
      Buffer.from(bytes).includes(Buffer.from(deletedText));
    expect(holdsText(withTrace)).toBe(true);
    const books = await openTestBooks(
      createMemoryBookStore(new Map([["book-old.openkk", withTrace]])),
    );

    const exported = await books.adapter.exportBook(created.id);

    expect(holdsText(exported!.bytes)).toBe(false);
    const reopened = await openMemoryBook(exported!.bytes);
    expect(
      (await reopened.db.entries.getAll(created.id)).map(
        ({ description }) => description,
      ),
    ).toEqual(["残す摘要"]);
    reopened.close();
  });

  it("sees an exported book as the same period with the same stamp until either side changes", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    const exported = await books.adapter.exportBook(created.id);

    const unchanged = await books.adapter.inspectBookFile(
      exported!.bytes,
      USER,
    );
    await db.fiscalPeriods.patch(created.id, { name: "2026年" });
    const changed = await books.adapter.inspectBookFile(exported!.bytes, USER);

    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]?.relation).toMatchObject({
      kind: "same_period",
      existingLastChangedAt: exported!.lastChangedAt,
    });
    expect(unchanged[0]?.lastChangedAt).toBe(exported!.lastChangedAt);
    expect(changed[0]?.lastChangedAt).toBe(exported!.lastChangedAt);
    expect(changed[0]?.relation).toMatchObject({ kind: "same_period" });
    expect(
      changed[0]?.relation.kind === "same_period" &&
        changed[0].relation.existingLastChangedAt > exported!.lastChangedAt,
    ).toBe(true);
  });

  it("restores a book from a file, replacing what was changed after the file was saved", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    await db.fiscalPeriods.start(created.id);
    const exported = await books.adapter.exportBook(created.id);
    await db.entries.create(
      USER,
      created.id,
      entryInput("あとで足した", "2026-06-01", 1000),
    );

    const inspected = await books.adapter.inspectBookFile(
      exported!.bytes,
      USER,
    );
    const imported = await books.adapter.importBookFile(
      exported!.bytes,
      USER,
      expectationsOf(inspected),
    );
    await books.adapter.flush();

    expect(imported.map(({ id }) => id)).toEqual([created.id]);
    expect(await db.entries.getAll(created.id)).toEqual([]);
    expect(books.adapter.lastChangedAt(created.id)).toBe(
      exported!.lastChangedAt,
    );
    expect(await books.store.list()).toHaveLength(1);
    expect(books.removedFiscalPeriodIds).toEqual([]);
    const reopened = await openTestBooks(books.store);
    expect(await reopened.adapter.db.entries.getAll(created.id)).toEqual([]);
  });

  it("adds a period that is not in the app yet", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const made = await elsewhere.adapter.db.fiscalPeriods.create(
      USER,
      period2027,
    );
    const file = await elsewhere.adapter.exportBook(made.id);
    const books = await openTestBooks(emptyStore());
    await books.adapter.db.fiscalPeriods.create(USER, period2026);

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);
    await books.adapter.importBookFile(
      file!.bytes,
      USER,
      expectationsOf(inspected),
    );

    expect(inspected[0]?.relation).toEqual({ kind: "new" });
    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toHaveLength(2);
    expect(books.adapter.lastChangedAt(made.id)).toBe(file!.lastChangedAt);
    expect(await books.store.list()).toHaveLength(2);
  });

  it("replaces a separately made book of the same dates and reports the removed period", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const other = await elsewhere.adapter.db.fiscalPeriods.create(
      USER,
      period2026,
    );
    const file = await elsewhere.adapter.exportBook(other.id);
    const books = await openTestBooks(emptyStore());
    const mine = await books.adapter.db.fiscalPeriods.create(USER, period2026);

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);
    await books.adapter.importBookFile(
      file!.bytes,
      USER,
      expectationsOf(inspected),
    );

    expect(inspected[0]?.relation).toMatchObject({
      kind: "same_dates",
      existing: { id: mine.id },
    });
    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([other.id]);
    expect(books.removedFiscalPeriodIds).toEqual([mine.id]);
    expect(await books.store.list()).toHaveLength(1);
  });

  it("removes the older copy of a period it replaces with a book of the same dates, so the replaced period does not come back", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const other = await elsewhere.adapter.db.fiscalPeriods.create(
      USER,
      period2026,
    );
    const file = await elsewhere.adapter.exportBook(other.id);
    const mineBytes = await seededBookBytes(
      seedOf(seedPeriod("fp-mine", period2026, USER)),
    );
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", mineBytes],
        ["b.openkk", mineBytes],
      ]),
    );
    const books = await openTestBooks(store);

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);
    await books.adapter.importBookFile(
      file!.bytes,
      USER,
      expectationsOf(inspected),
    );

    expect(books.adapter.unreadableBooks).toEqual([]);
    const reopened = await openTestBooks(store);
    expect(
      (await reopened.adapter.db.fiscalPeriods.getAll(USER)).map(
        ({ id }) => id,
      ),
    ).toEqual([other.id]);
  });

  it("keeps a restored backup at the next start even when an older copy of the period was newer", async () => {
    const backupBytes = await seededBookBytes(
      seedOf(seedPeriod("fp-same", period2026, USER)),
    );
    const source = await openTestBooks(
      createMemoryBookStore(new Map([["x.openkk", backupBytes]])),
    );
    await source.adapter.db.fiscalPeriods.patch("fp-same", {
      openingBalancesCompleted: false,
    });
    await source.adapter.flush();
    const copyBytes = (await source.adapter.exportBook("fp-same"))!.bytes;
    await source.adapter.db.fiscalPeriods.patch("fp-same", {
      openingBalancesCompleted: true,
    });
    await source.adapter.flush();
    const currentBytes = (await source.adapter.exportBook("fp-same"))!.bytes;
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", currentBytes],
        ["b.openkk", copyBytes],
      ]),
    );
    const books = await openTestBooks(store);
    expect(
      books.adapter.unreadableBooks.map(({ storedName }) => storedName),
    ).toEqual(["b.openkk"]);

    const inspected = await books.adapter.inspectBookFile(backupBytes, USER);
    await books.adapter.importBookFile(
      backupBytes,
      USER,
      expectationsOf(inspected),
    );

    expect(books.adapter.unreadableBooks).toEqual([]);
    const reopened = await openTestBooks(store);
    expect(
      (await reopened.adapter.db.fiscalPeriods.getAll(USER)).map(
        ({ openingBalancesCompleted }) => openingBalancesCompleted,
      ),
    ).toEqual([true]);
  });

  it("refuses a book whose dates overlap a different period without matching it", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const other = await elsewhere.adapter.db.fiscalPeriods.create(USER, {
      name: "2026年度",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
    });
    const file = await elsewhere.adapter.exportBook(other.id);
    const books = await openTestBooks(emptyStore());
    const mine = await books.adapter.db.fiscalPeriods.create(USER, period2026);

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);

    expect(inspected[0]?.relation).toMatchObject({
      kind: "overlapping",
      existing: [{ id: mine.id }],
    });
    await expect(
      books.adapter.importBookFile(
        file!.bytes,
        USER,
        expectationsOf(inspected),
      ),
    ).rejects.toBeInstanceOf(BookImportChangedError);
    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([mine.id]);
  });

  it("refuses a book that starts on the same day as a different period but ends on another day", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const other = await elsewhere.adapter.db.fiscalPeriods.create(USER, {
      name: "2026年上期",
      startDate: period2026.startDate,
      endDate: "2026-06-30",
    });
    const file = await elsewhere.adapter.exportBook(other.id);
    const books = await openTestBooks(emptyStore());
    const mine = await books.adapter.db.fiscalPeriods.create(USER, period2026);

    const inspected = await books.adapter.inspectBookFile(file!.bytes, USER);

    expect(inspected[0]?.relation).toMatchObject({
      kind: "overlapping",
      existing: [{ id: mine.id }],
    });
    await expect(
      books.adapter.importBookFile(
        file!.bytes,
        USER,
        expectationsOf(inspected),
      ),
    ).rejects.toBeInstanceOf(BookImportChangedError);
    expect(
      (await books.adapter.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([mine.id]);
  });

  it("refuses to import when the app changed after the file was inspected", async () => {
    const books = await openTestBooks(emptyStore());
    const { db } = books.adapter;
    const created = await db.fiscalPeriods.create(USER, period2026);
    const exported = await books.adapter.exportBook(created.id);
    const inspected = await books.adapter.inspectBookFile(
      exported!.bytes,
      USER,
    );

    await db.fiscalPeriods.patch(created.id, { name: "あとで変えた" });

    await expect(
      books.adapter.importBookFile(
        exported!.bytes,
        USER,
        expectationsOf(inspected),
      ),
    ).rejects.toBeInstanceOf(BookImportChangedError);
    expect((await db.fiscalPeriods.getById(created.id))?.name).toBe(
      "あとで変えた",
    );
  });

  it("splits a book that holds several periods and skips periods of another user", async () => {
    const bytes = await seededBookBytes({
      fiscalPeriods: [
        seedPeriod("fp-2026", period2026, USER),
        seedPeriod("fp-2027", period2027, USER),
        seedPeriod("fp-other", period2026, "someone-else"),
      ],
      entries: [
        {
          id: "entry-1",
          userId: USER,
          fiscalPeriodId: "fp-2026",
          ...entryInput("売上", "2026-06-01", 1000),
          lines: entryInput("売上", "2026-06-01", 1000).lines.map(
            (entryLine, index) => ({ ...entryLine, id: `line-${index}` }),
          ),
          createdAt: "2026-06-01T00:00:00.000Z",
          updatedAt: "2026-06-01T00:00:00.000Z",
        },
      ],
      fixedAssets: [],
    });
    const books = await openTestBooks(emptyStore());

    const split = await splitBookFile(bytes, USER);
    const inspected = await books.adapter.inspectBookFile(bytes, USER);
    await books.adapter.importBookFile(bytes, USER, expectationsOf(inspected));

    expect(
      split.periods.map(({ fiscalPeriod }) => fiscalPeriod.id).sort(),
    ).toEqual(["fp-2026", "fp-2027"]);
    expect(split.holdsPeriodsOfAnotherUser).toBe(true);
    expect(inspected.map(({ fiscalPeriod }) => fiscalPeriod.id)).toEqual([
      "fp-2026",
      "fp-2027",
    ]);
    expect(await books.store.list()).toHaveLength(2);
    expect(await books.adapter.db.entries.getAll("fp-2026")).toHaveLength(1);
    expect(await books.adapter.db.entries.getAll("fp-2027")).toEqual([]);
    const again = await books.adapter.inspectBookFile(bytes, USER);
    expect(
      again.map(
        ({ lastChangedAt, relation }) =>
          relation.kind === "same_period" &&
          relation.existingLastChangedAt === lastChangedAt,
      ),
    ).toEqual([true, true]);
  });

  it("keeps the content of every period when a seeded book is split", async () => {
    const entryOf = (id: string, fiscalPeriodId: string, date: string) => {
      const input = entryInput(id, date, 1000);
      return {
        ...input,
        id,
        userId: USER,
        fiscalPeriodId,
        lines: input.lines.map((entryLine, index) => ({
          ...entryLine,
          id: `${id}-line-${index}`,
        })),
        createdAt: `${date}T00:00:00.000Z`,
        updatedAt: `${date}T00:00:00.000Z`,
      };
    };
    const seed: DbSnapshot = {
      fiscalPeriods: [
        seedPeriod("fp-2026", period2026, USER),
        seedPeriod("fp-2027", period2027, USER),
      ],
      entries: [
        entryOf("entry-2026", "fp-2026", "2026-06-01"),
        entryOf("entry-2027", "fp-2027", "2027-06-01"),
      ],
      fixedAssets: [
        {
          id: "asset-2027",
          userId: USER,
          fiscalPeriodId: "fp-2027",
          name: "PC",
          acquisitionDate: "2027-04-01",
          acquisitionCost: 200_000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          depreciationRate: 0.25,
          openingBookValue: null,
          businessRate: 1,
          status: "active",
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
          createdAt: "2027-04-01T00:00:00.000Z",
          updatedAt: "2027-04-01T00:00:00.000Z",
        },
      ],
    };

    const books = await openTestBooks(await seededStore(seed));

    expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toEqual(
      seed.fiscalPeriods,
    );
    for (const { id } of seed.fiscalPeriods) {
      expect(await books.adapter.db.entries.getAll(id)).toEqual(
        seed.entries.filter((entry) => entry.fiscalPeriodId === id),
      );
      expect(await books.adapter.db.fixedAssets.getAll(id)).toEqual(
        seed.fixedAssets.filter((asset) => asset.fiscalPeriodId === id),
      );
    }
  });
});

describe("openPeriodBooks writing a new book the browser refuses to store", () => {
  it.each([
    [
      "QuotaExceededError",
      "ブラウザの空き容量が足りないため、保存できませんでした",
    ],
    ["UnknownError", "ブラウザに保存できませんでした"],
  ])(
    "tells why a new period was not made when writing its book fails with %s, and leaves nothing behind",
    async (name, message) => {
      const inner = createMemoryBookStore(new Map());
      const store = {
        ...inner,
        async write(bookName: string, bytes: Uint8Array) {
          void bookName;
          void bytes;
          const error = new Error("the browser refused");
          error.name = name;
          throw error;
        },
      };
      const books = await openTestBooks(store);

      await expect(
        books.adapter.db.fiscalPeriods.create(USER, period2026),
      ).rejects.toMatchObject({
        messageForUser: expect.stringContaining(message),
      });
      expect(await books.adapter.db.fiscalPeriods.getAll(USER)).toEqual([]);
      expect(await inner.list()).toEqual([]);
    },
  );
});
