import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openPeriodBooks,
  readStoredBookNamesForLegacyMove,
  type PeriodBooks,
} from "@rubydogjp/openkk-db-shared/memory";
import { createMemoryBookStore } from "../../../db-shared/test-support/books.js";

import {
  createLegacyBook,
  createLegacyBookWatchRecordStore,
  createLegacyMergedFiscalPeriodsRecord,
  createLegacySetAsideFiscalPeriodsRecord,
  createLegacyUnmovedFiscalPeriodsRecord,
  splitLegacyDatabaseIntoPeriods,
} from "../../app/legacy/legacy-book";
import { fingerprintLegacyBytes } from "../../app/legacy/legacy-fingerprint";

type StoredRecord = Record<string, unknown> & { id: string };

type ReleasePeriodRecords = {
  fiscalPeriod: StoredRecord & { archiveStatus: string };
  entries: Array<StoredRecord & { date: string; createdAt: string }>;
  fixedAssets: Array<StoredRecord & { createdAt: string }>;
  entryIdsInStoredOrder: string[];
  fixedAssetIdsInStoredOrder: string[];
};

const RELEASES = ["v26.2.11", "v26.3.1"] as const;

const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../test/legacy-fixtures",
);

type ReleaseFixture = {
  userId: string;
  database: ReleasePeriodRecords[];
};

const SAME_DATES_2023 = {
  name: "2023年分",
  startDate: "2023-01-01",
  endDate: "2023-12-31",
};

const openAdapters: PeriodBooks[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const USER = "openkk-original-user";

function memoryStorage() {
  const items = new Map<string, string>();
  const state = { works: true };
  return {
    state,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (state.works) items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

function readAsCurrentVersion(
  fiscalPeriod: ReleasePeriodRecords["fiscalPeriod"],
): StoredRecord {
  const withMasterSet = { ...fiscalPeriod, masterSetId: "jp-2026" };
  return withMasterSet.archiveStatus === "archived"
    ? { ...withMasterSet, archiveStatus: "active", archivedAt: null }
    : withMasterSet;
}

const TERMS_THE_RELEASES_LEFT_OUT: Record<
  string,
  Record<string, { depreciationRate: number; openingBookValue: number | null }>
> = {
  "2023年分": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: null },
    カメラ: { depreciationRate: 0.2, openingBookValue: null },
    デスク: { depreciationRate: 0.125, openingBookValue: null },
  },
  "2024年分": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: 185_000 },
  },
  "2025年分": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: 125_000 },
  },
};

function withTermsTheReleaseLeftOut(
  asset: StoredRecord,
  period: StoredRecord,
): StoredRecord {
  return {
    ...asset,
    ...TERMS_THE_RELEASES_LEFT_OUT[String(period.name)]![String(asset.name)]!,
  };
}

function byId(left: { id: string }, right: { id: string }): number {
  return left.id.localeCompare(right.id);
}

function inStoredOrder<Item extends { id: string }>(
  items: readonly Item[],
  storedOrder: readonly string[],
  keyOf: (item: Item) => string,
): string[] {
  return [...items]
    .sort(
      (left, right) =>
        keyOf(left).localeCompare(keyOf(right)) ||
        storedOrder.indexOf(left.id) - storedOrder.indexOf(right.id),
    )
    .map((item) => item.id);
}

const DAMAGED_PAGE_PREFIX_BYTES = 64;
const ENTRIES_TO_FILL_PAGES_OF_ONE_PERIOD = 300;
const ENTRIES_ADDED_AFTER_THE_INDEX_WAS_WRITTEN = 3;
const RELEASE_DATABASE_ENTRIES_INDEX = "idx_entries_fp_date_created_id";

const FIXED_ASSET_TERMS_QUERY =
  "SELECT COUNT(*) AS stored, COUNT(*) - COUNT(json_extract(data, '$.depreciationRate')) AS withoutStoredTerms FROM fixed_assets";

type FixedAssetTerms = { stored: number; withoutStoredTerms: number };

function fixedAssetTermsIn(bytes: Uint8Array): FixedAssetTerms {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-release-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "book.sqlite3");
  fs.writeFileSync(filePath, bytes);
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    return database.prepare(FIXED_ASSET_TERMS_QUERY).get() as FixedAssetTerms;
  } finally {
    database.close();
  }
}

function lastLeafPage(filePath: string, table: string): number {
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    const pages = database
      .prepare(
        "SELECT pageno FROM dbstat WHERE name = ? AND pagetype = 'leaf' ORDER BY pageno",
      )
      .all(table) as Array<{ pageno: number }>;
    return pages[pages.length - 1]!.pageno;
  } finally {
    database.close();
  }
}

function damagePage(filePath: string, pageNumber: number): Uint8Array {
  const database = new DatabaseSync(filePath, { readOnly: true });
  const { page_size: pageSize } = database
    .prepare("PRAGMA page_size")
    .get() as { page_size: number };
  database.close();
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const start = (pageNumber - 1) * pageSize;
  bytes.fill(0xff, start, start + DAMAGED_PAGE_PREFIX_BYTES);
  return bytes;
}

function fillPagesWithEntriesOf(filePath: string, fiscalPeriodId: string) {
  addEntriesTo(filePath, fiscalPeriodId, ENTRIES_TO_FILL_PAGES_OF_ONE_PERIOD);
}

function pagesOf(filePath: string, name: string): number[] {
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    return (
      database
        .prepare("SELECT pageno FROM dbstat WHERE name = ? ORDER BY pageno")
        .all(name) as Array<{ pageno: number }>
    ).map((page) => page.pageno);
  } finally {
    database.close();
  }
}

function withPagesOfIndexFrom(
  olderFilePath: string,
  filePath: string,
  indexName: string,
): Uint8Array {
  const pages = pagesOf(filePath, indexName);
  expect(pages).toEqual(pagesOf(olderFilePath, indexName));
  const database = new DatabaseSync(filePath, { readOnly: true });
  const { page_size: pageSize } = database
    .prepare("PRAGMA page_size")
    .get() as { page_size: number };
  database.close();
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const older = fs.readFileSync(olderFilePath);
  for (const page of pages) {
    const start = (page - 1) * pageSize;
    bytes.set(older.subarray(start, start + pageSize), start);
  }
  return bytes;
}

const SQLITE_HEADER_PAGE_SIZE_OFFSET = 16;
const SQLITE_HEADER_PAGE_COUNT_OFFSET = 28;

const UNUSED_PAGES_BEYOND_THE_DEFAULT_CHECK = 150;

function withUnusedPagesAtTheEnd(
  bytes: Uint8Array,
  pageCount: number,
): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pageSize = view.getUint16(SQLITE_HEADER_PAGE_SIZE_OFFSET);
  const grown = new Uint8Array(bytes.byteLength + pageSize * pageCount);
  grown.set(bytes);
  new DataView(grown.buffer).setUint32(
    SQLITE_HEADER_PAGE_COUNT_OFFSET,
    view.getUint32(SQLITE_HEADER_PAGE_COUNT_OFFSET) + pageCount,
  );
  return grown;
}

function addEntriesTo(
  filePath: string,
  fiscalPeriodId: string,
  count: number,
): string[] {
  const database = new DatabaseSync(filePath);
  const entryIds: string[] = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const entryId = `entry_filler_${index}`;
      entryIds.push(entryId);
      database
        .prepare(
          "INSERT INTO entries (id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) VALUES (?, ?, '2025-08-01', NULL, ?, 1, 0, 0)",
        )
        .run(
          entryId,
          fiscalPeriodId,
          `ページを埋める仕訳 ${index} ${"摘要".repeat(20)}`,
        );
      for (const [position, side, account] of [
        [0, "debit", "acct_cash"],
        [1, "credit", "acct_sales"],
      ] as const) {
        database
          .prepare(
            "INSERT INTO entry_lines (entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES (?, ?, ?, ?, 1000, '', 'tax_10', 'biz_5', ?)",
          )
          .run(entryId, `${entryId}_${side}`, side, account, position);
      }
    }
  } finally {
    database.close();
  }
  return entryIds;
}

function prepareMove(
  bytes: Uint8Array,
  mergedStorage: ReturnType<typeof memoryStorage>,
) {
  const store = createMemoryBookStore(new Map());
  let moved = false;
  let nextBook = 1;
  const legacyBook = createLegacyBook({
    marker: {
      isMoved: async () => moved,
      markMoved: async () => {
        moved = true;
      },
    },
    unmovedFiscalPeriodsRecord:
      createLegacyUnmovedFiscalPeriodsRecord(memoryStorage()),
    mergedFiscalPeriodsRecord:
      createLegacyMergedFiscalPeriodsRecord(mergedStorage),
    setAsideFiscalPeriodsRecord:
      createLegacySetAsideFiscalPeriodsRecord(memoryStorage()),
    watchRecord: createLegacyBookWatchRecordStore(memoryStorage()),
    fingerprintDatabase: fingerprintLegacyBytes,
    exportLegacyDatabase: async () => bytes,
    splitIntoPeriods: (bytes) => splitLegacyDatabaseIntoPeriods(bytes, USER),
    storedBookNames: readStoredBookNamesForLegacyMove,
    newBookName: () => `moved-${nextBook++}.openkk`,
    buildId: "build-1",
  });
  return { store, legacyBook, moved: () => moved };
}

async function moveReleaseDatabase(bytes: Uint8Array) {
  const move = prepareMove(bytes, memoryStorage());
  const result = await move.legacyBook.moveInto(move.store, () => {});
  return { ...move, result };
}

async function openMovedBooks(store: ReturnType<typeof createMemoryBookStore>) {
  const books = await openPeriodBooks({
    store,
    newBookName: () => "new.openkk",
    onFiscalPeriodRemoved: () => {},
    onSaveError: () => {},
  });
  openAdapters.push(books);
  return books;
}

describe.each(RELEASES)("a database written by %s", (release) => {
  const FIXTURE_DIR = path.join(FIXTURES_DIR, release);
  const fixture = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "expected.json"), "utf8"),
  ) as ReleaseFixture;
  const legacyBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURE_DIR, "openkk.sqlite3")),
  );

  const importedCopy = fixture.database.find(
    (period) =>
      period.fiscalPeriod.startDate === "2023-01-01" &&
      period.fiscalPeriod.archiveStatus === "active",
  )!;
  const archivedOriginal = fixture.database.find(
    (period) => period.fiscalPeriod.archiveStatus === "archived",
  )!;

  function withDifferentCopy(): Uint8Array {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `openkk-${release}-`));
    tempDirs.push(dir);
    const filePath = path.join(dir, "openkk.sqlite3");
    fs.writeFileSync(filePath, legacyBytes);
    const database = new DatabaseSync(filePath);
    try {
      database
        .prepare(
          "UPDATE entry_lines SET amount = amount + 1 WHERE entry_id IN (SELECT id FROM entries WHERE fiscal_period_id = ? AND description = ?)",
        )
        .run(importedCopy.fiscalPeriod.id, "制作の売上 (3 月分)");
    } finally {
      database.close();
    }
    return new Uint8Array(fs.readFileSync(filePath));
  }

  function copyOfReleaseDatabase(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `openkk-${release}-`));
    tempDirs.push(dir);
    const filePath = path.join(dir, "openkk.sqlite3");
    fs.writeFileSync(filePath, legacyBytes);
    return filePath;
  }

  function periodOfName(name: string): ReleasePeriodRecords {
    return fixture.database.find(
      (period) => period.fiscalPeriod.name === name,
    )!;
  }

  it("moves every fiscal period into a book of its own and reads back each record as the release stored it, as the first version of accounts and categories", async () => {
    const { result, store, moved } = await moveReleaseDatabase(legacyBytes);
    const books = await openMovedBooks(store);
    const movedPeriods = fixture.database.filter(
      (period) => period !== importedCopy,
    );

    expect(result.unmovedFiscalPeriods).toEqual([]);
    expect(result.mergedFiscalPeriods).toEqual([SAME_DATES_2023]);
    expect(moved()).toBe(true);
    expect(books.unreadableBooks).toEqual([]);
    expect(await store.list()).toHaveLength(movedPeriods.length);
    expect([...result.movedFiscalPeriodIds].sort()).toEqual(
      movedPeriods.map((period) => period.fiscalPeriod.id).sort(),
    );

    const current = await books.db.fiscalPeriods.getAll(fixture.userId);
    expect([...current].sort(byId)).toEqual(
      movedPeriods
        .map((period) => readAsCurrentVersion(period.fiscalPeriod))
        .sort(byId),
    );

    for (const period of movedPeriods) {
      if (period.fiscalPeriod.archiveStatus === "purged") continue;
      const entries = await books.db.entries.getAll(period.fiscalPeriod.id);
      const fixedAssets = await books.db.fixedAssets.getAll(
        period.fiscalPeriod.id,
      );
      expect([...entries].sort(byId)).toEqual([...period.entries].sort(byId));
      expect([...fixedAssets].sort(byId)).toEqual(
        period.fixedAssets
          .map((asset) =>
            withTermsTheReleaseLeftOut(
              {
                ...asset,
                acquisitionPaidFrom: null,
                disposalProceedsTo: null,
              },
              period.fiscalPeriod,
            ),
          )
          .sort(byId),
      );
      expect(entries.map(({ id }) => id)).toEqual(
        inStoredOrder(
          period.entries,
          period.entryIdsInStoredOrder,
          (entry) => `${entry.date} ${entry.createdAt}`,
        ),
      );
      expect(fixedAssets.map(({ id }) => id)).toEqual(
        inStoredOrder(
          period.fixedAssets,
          period.fixedAssetIdsInStoredOrder,
          (asset) => asset.createdAt,
        ),
      );
    }
  });

  it("writes the rate and the opening book value of the release's fixed assets into the moved books once, so a later version does not compute them again", async () => {
    const fixedAssetsOfMovedPeriods = fixture.database
      .filter((period) => period !== importedCopy)
      .reduce((count, period) => count + period.fixedAssets.length, 0);
    expect(fixedAssetTermsIn(legacyBytes).withoutStoredTerms).toBeGreaterThan(
      0,
    );

    const { store } = await moveReleaseDatabase(legacyBytes);
    const moved: FixedAssetTerms[] = [];
    for (const name of await store.list()) {
      moved.push(fixedAssetTermsIn((await store.read(name))!));
    }

    expect(moved.reduce((count, book) => count + book.stored, 0)).toBe(
      fixedAssetsOfMovedPeriods,
    );
    expect(
      moved.reduce((count, book) => count + book.withoutStoredTerms, 0),
    ).toBe(0);
  });

  it("moves a period with software the release had depreciated to one yen long ago, opening it at zero yen as the law leaves nothing of it", async () => {
    const period = periodOfName("2025年分");
    const [laptop] = period.fixedAssets;
    const filePath = copyOfReleaseDatabase();
    const database = new DatabaseSync(filePath);
    try {
      const { data } = database
        .prepare("SELECT data FROM fixed_assets WHERE id = ?")
        .get(laptop!.id) as { data: string };
      database.prepare("UPDATE fixed_assets SET data = ? WHERE id = ?").run(
        JSON.stringify({
          ...JSON.parse(data),
          name: "古い会計ソフト",
          acquisitionDate: "2020-01-10",
          usefulLife: 5,
          status: "retired",
          bookAccountId: "acct_asset_ソフトウエア",
        }),
        laptop!.id,
      );
    } finally {
      database.close();
    }

    const { result, store } = await moveReleaseDatabase(
      new Uint8Array(fs.readFileSync(filePath)),
    );
    const books = await openMovedBooks(store);

    expect(result.unmovedFiscalPeriods).toEqual([]);
    expect(
      (await books.db.fixedAssets.getAll(period.fiscalPeriod.id)).map(
        (asset) => [
          asset.name,
          asset.status,
          asset.depreciationRate,
          asset.openingBookValue,
        ],
      ),
    ).toEqual([["古い会計ソフト", "retired", 0.2, 0]]);
  });

  it("keeps the archived original of the period whose archive was imported back, and merges the copy", async () => {
    const { result, store } = await moveReleaseDatabase(legacyBytes);
    const books = await openMovedBooks(store);

    const sameDates = (await books.db.fiscalPeriods.getAll(fixture.userId))
      .filter((period) => period.startDate === "2023-01-01")
      .map(({ id, archiveStatus }) => ({ id, archiveStatus }));

    expect(sameDates).toEqual([
      { id: archivedOriginal.fiscalPeriod.id, archiveStatus: "active" },
    ]);
    expect(result.movedFiscalPeriodIds).not.toContain(
      importedCopy.fiscalPeriod.id,
    );
  });

  it("moves both periods of the same dates when their contents differ", async () => {
    const { result, store } = await moveReleaseDatabase(withDifferentCopy());
    const books = await openMovedBooks(store);

    expect(result.mergedFiscalPeriods).toEqual([]);
    expect(
      (await books.db.fiscalPeriods.getAll(fixture.userId))
        .filter((period) => period.startDate === "2023-01-01")
        .map(({ id }) => id)
        .sort(),
    ).toEqual(
      [archivedOriginal.fiscalPeriod.id, importedCopy.fiscalPeriod.id].sort(),
    );
    expect(await store.list()).toHaveLength(fixture.database.length);
  });

  it("finishes the move and starts even when the merged periods cannot be remembered, and stores no period twice next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mergedStorage = memoryStorage();
    mergedStorage.state.works = false;
    const { legacyBook, store, moved } = prepareMove(
      legacyBytes,
      mergedStorage,
    );

    const first = await legacyBook.moveInto(store, () => {});
    const again = await legacyBook.moveInto(store, () => {});

    expect(first.movedFiscalPeriodIds).toHaveLength(
      fixture.database.length - 1,
    );
    expect(first.mergedFiscalPeriods).toEqual([SAME_DATES_2023]);
    expect(moved()).toBe(true);
    expect(again.movedFiscalPeriodIds).toEqual([]);
    expect(await store.list()).toHaveLength(fixture.database.length - 1);
  });

  it("moves every period it can still read when one page of the database is damaged, and lists only the damaged period", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const damagedPeriod = periodOfName("2025年分");
    const filePath = copyOfReleaseDatabase();
    fillPagesWithEntriesOf(filePath, damagedPeriod.fiscalPeriod.id);
    const bytes = damagePage(filePath, lastLeafPage(filePath, "entry_lines"));

    const { result, store, moved } = await moveReleaseDatabase(bytes);
    const books = await openMovedBooks(store);
    const readablePeriods = fixture.database.filter(
      (period) => period !== importedCopy && period !== damagedPeriod,
    );

    expect(moved()).toBe(true);
    expect(result.unmovedFiscalPeriods).toEqual([
      {
        fiscalPeriodId: damagedPeriod.fiscalPeriod.id,
        name: "2025年分",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      },
    ]);
    expect([...result.movedFiscalPeriodIds].sort()).toEqual(
      readablePeriods.map((period) => period.fiscalPeriod.id).sort(),
    );
    for (const period of readablePeriods) {
      expect(
        (await books.db.entries.getAll(period.fiscalPeriod.id))
          .map((entry) => entry.id)
          .sort(),
      ).toEqual(period.entries.map((entry) => entry.id).sort());
    }
    const fingerprintOfNoRows = await fingerprintLegacyBytes(new Uint8Array());
    expect(
      (await splitLegacyDatabaseIntoPeriods(bytes, USER)).periods
        .filter((period) => period.fingerprint === fingerprintOfNoRows)
        .map((period) => period.label.name),
    ).toEqual([]);
  });

  it.each([
    ["the pages of an index are older than its table", 0],
    [
      "the pages of an index are older than its table and an unused page is left at the end",
      1,
    ],
    [
      "the pages of an index are older than its table and more unused pages are left at the end than the check reports by default",
      UNUSED_PAGES_BEYOND_THE_DEFAULT_CHECK,
    ],
  ])("moves every entry when %s", async (_label, unusedPages) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const period = periodOfName("2025年分");
    const olderFilePath = copyOfReleaseDatabase();
    const filePath = copyOfReleaseDatabase();
    const addedEntryIds = addEntriesTo(
      filePath,
      period.fiscalPeriod.id,
      ENTRIES_ADDED_AFTER_THE_INDEX_WAS_WRITTEN,
    );
    const staleIndex = withPagesOfIndexFrom(
      olderFilePath,
      filePath,
      RELEASE_DATABASE_ENTRIES_INDEX,
    );
    const bytes =
      unusedPages > 0
        ? withUnusedPagesAtTheEnd(staleIndex, unusedPages)
        : staleIndex;

    const { result, store } = await moveReleaseDatabase(bytes);
    const books = await openMovedBooks(store);

    expect(result.unmovedFiscalPeriods).toEqual([]);
    expect(
      (await books.db.entries.getAll(period.fiscalPeriod.id))
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(
      [...period.entries.map((entry) => entry.id), ...addedEntryIds].sort(),
    );
  });

  it("takes in every entry of a file whose index pages are older than the table it indexes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const period = periodOfName("2025年分");
    const userId = String(period.fiscalPeriod.userId);
    const olderFilePath = copyOfReleaseDatabase();
    const filePath = copyOfReleaseDatabase();
    const addedEntryIds = addEntriesTo(
      filePath,
      period.fiscalPeriod.id,
      ENTRIES_ADDED_AFTER_THE_INDEX_WAS_WRITTEN,
    );
    const bytes = withPagesOfIndexFrom(
      olderFilePath,
      filePath,
      RELEASE_DATABASE_ENTRIES_INDEX,
    );
    let bookCount = 0;
    const books = await openPeriodBooks({
      store: createMemoryBookStore(new Map()),
      newBookName: () => `imported-${(bookCount += 1)}.openkk`,
      onFiscalPeriodRemoved: () => {},
      onSaveError: () => {},
    });
    openAdapters.push(books);

    const inspected = await books.inspectBookFile(bytes, userId);
    await books.importBookFile(
      bytes,
      userId,
      inspected.map((incoming) => ({
        fiscalPeriodId: incoming.fiscalPeriod.id,
        relation: incoming.relation.kind,
        existingFiscalPeriodId: null,
        existingLastChangedAt: null,
      })),
    );

    expect(
      (await books.db.entries.getAll(period.fiscalPeriod.id))
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(
      [...period.entries.map((entry) => entry.id), ...addedEntryIds].sort(),
    );
  });

  it("starts without moving anything when the schema of the database is damaged, and lists the database as a period it could not move", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const filePath = copyOfReleaseDatabase();
    const bytes = damagePage(filePath, lastLeafPage(filePath, "sqlite_schema"));

    const { result, store, moved } = await moveReleaseDatabase(bytes);

    expect(moved()).toBe(true);
    expect(result.movedFiscalPeriodIds).toEqual([]);
    expect(result.unmovedFiscalPeriods).toEqual([
      { fiscalPeriodId: null, name: null, startDate: null, endDate: null },
    ]);
    expect(await store.list()).toEqual([]);
  });
});

type FirstReleasePeriodRecords = {
  fiscalPeriod: StoredRecord & { name: string; archiveStatus: string };
  entries: StoredRecord[];
};

describe("a database written by v26.1.12, whose carryovers left the capital out of the opening or wrote the wrong one", () => {
  const FIXTURE_DIR = path.join(FIXTURES_DIR, "v26.1.12");
  const fixture = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "expected.json"), "utf8"),
  ) as { userId: string; database: FirstReleasePeriodRecords[] };
  const legacyBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURE_DIR, "openkk.sqlite3")),
  );
  const restoredCopy = fixture.database.find(
    (period) =>
      period.fiscalPeriod.name === "2025年分" &&
      period.fiscalPeriod.archiveStatus === "active",
  )!;
  const movedPeriods = fixture.database.filter(
    (period) => period !== restoredCopy,
  );

  async function moveIntoBooks() {
    const { result, store } = await moveReleaseDatabase(legacyBytes);
    return { result, books: await openMovedBooks(store) };
  }

  async function movedPeriodNamed(
    books: PeriodBooks,
    name: string,
  ): Promise<{ id: string; opening: Record<string, unknown> }> {
    return (await books.db.fiscalPeriods.getAll(fixture.userId)).find(
      (period) => period.name === name,
    )!;
  }

  it("moves every period, merges the archive of 2025 imported back into its original, and reads back each entry as the release stored it", async () => {
    const { result, books } = await moveIntoBooks();

    expect(result.unmovedFiscalPeriods).toEqual([]);
    expect(result.mergedFiscalPeriods).toEqual([
      { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    ]);
    expect([...result.movedFiscalPeriodIds].sort()).toEqual(
      movedPeriods.map((period) => period.fiscalPeriod.id).sort(),
    );
    expect(
      (await books.db.fiscalPeriods.getAll(fixture.userId))
        .map(({ name, phase, archiveStatus }) => [name, phase, archiveStatus])
        .sort(),
    ).toEqual([
      ["2025年分", "post_closing", "active"],
      ["2026年分", "post_closing", "active"],
      ["2027年分", "journalizing", "active"],
      ["2028年分", "pre_opening", "active"],
    ]);
    for (const period of movedPeriods) {
      expect(
        [...(await books.db.entries.getAll(period.fiscalPeriod.id))].sort(byId),
      ).toEqual([...period.entries].sort(byId));
    }
  });

  it("sets the capital of each carried opening to assets minus liabilities, and reads the category names of the carried reversals as ids", async () => {
    const { books } = await moveIntoBooks();
    const openingOf = async (name: string) => {
      const { opening } = (await movedPeriodNamed(books, name)) as unknown as {
        opening: {
          balanceLines: Array<{ accountId: string; amount: number }>;
          journals: Array<{
            description: string;
            lines: Array<{ taxCategoryId: string; businessCategoryId: string }>;
          }>;
        };
      };
      return {
        balances: opening.balanceLines.map((line) => [
          line.accountId,
          line.amount,
        ]),
        reversals: opening.journals.map((journal) => [
          journal.description,
          journal.lines.map((line) => [
            line.taxCategoryId,
            line.businessCategoryId,
          ]),
        ]),
      };
    };
    const carriedCategories = [
      ["tax_10", "biz_none"],
      ["tax_10", "biz_none"],
    ];

    expect({
      2026: await openingOf("2026年分"),
      2027: await openingOf("2027年分"),
    }).toEqual({
      2026: {
        balances: [
          ["a:その他の預金", 426_000],
          ["l:未払金", 70_000],
          ["l:元入金", 356_000],
        ],
        reversals: [
          ["再振替: 年末の外注費 (未払)", carriedCategories],
          [
            "前払いの家賃の再振替",
            [
              ["", ""],
              ["", ""],
            ],
          ],
        ],
      },
      2027: {
        balances: [
          ["a:その他の預金", 356_000],
          ["a:売掛金", 140_000],
          ["l:元入金", 496_000],
        ],
        reversals: [["再振替: 再振替: 年末の外注費 (未払)", carriedCategories]],
      },
    });
  });

  it("fills in the rate and the opening book value of each fixed asset by the legal straight-line method, and empties the disposal fields an asset does not use", async () => {
    const { books } = await moveIntoBooks();
    const assetsOf = async (name: string) =>
      (
        await books.db.fixedAssets.getAll(
          (await movedPeriodNamed(books, name)).id,
        )
      )
        .map((asset) => [
          asset.name,
          asset.status,
          asset.depreciationRate,
          asset.openingBookValue,
          asset.disposalDate,
          asset.disposalPrice,
        ])
        .sort();

    expect({
      2025: await assetsOf("2025年分"),
      2026: await assetsOf("2026年分"),
      2027: await assetsOf("2027年分"),
    }).toEqual({
      2025: [
        ["カメラ", "sold", 0.2, null, "2025-11-30", 200_000],
        ["デスク", "disposed", 0.125, null, "2025-10-31", null],
        ["ノートパソコン", "active", 0.25, null, null, null],
      ],
      2026: [["ノートパソコン", "active", 0.25, 185_000, null, null]],
      2027: [["ノートパソコン", "active", 0.25, 125_000, null, null]],
    });
  });
});
