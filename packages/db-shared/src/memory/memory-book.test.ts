import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { engineValidationError } from "@rubydogjp/openkk-engine";
import { SCHEMA_VERSION } from "../sql/schema.js";

import { BookFileFormatError } from "../sql/book-file-checks.js";
import { BookEnvironmentError, isBookContentError } from "./book-database.js";
import {
  openMemoryBook,
  MAX_BOOK_FILE_BYTES,
  readStoredFiscalPeriods,
  type MemoryBook,
} from "./index.js";
import {
  assertBookFileSize,
  readBookRecords,
  rebuildBookFileBytes,
} from "./memory-book.js";
import { openBookFile } from "../../../file-adapter/src/index.js";
import { bookBytesAsTheLastReleaseWroteThem } from "../../test-support/books.js";
import { runDbPortConformance } from "../../../engine/test-support/db-port-conformance.js";

const openAdapters: MemoryBook[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function open(bytes: Uint8Array | null): Promise<MemoryBook> {
  const adapter = await openMemoryBook(bytes);
  openAdapters.push(adapter);
  return adapter;
}

async function seededBytes(
  seed: Parameters<typeof openBookFile>[1],
): Promise<Uint8Array> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "seed.openkk");
  (await openBookFile(filePath, seed)).close();
  return new Uint8Array(fs.readFileSync(filePath));
}

runDbPortConformance("openMemoryBook", {
  makeAdapter: async () => (await open(null)).db,
  makeSeededAdapter: async (seed) => (await open(await seededBytes(seed))).db,
  checksItsOwnSeeds: false,
});

const period = {
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
};

describe("openMemoryBook change stamp", () => {
  it("reads the stamp a book file carries and keeps it while the book is only read", async () => {
    const first = await open(null);
    const created = await first.db.fiscalPeriods.create("user-1", period);
    const stamp = first.lastChangedAt();

    const reopened = await open(first.exportBytes());
    await reopened.db.fiscalPeriods.getById(created.id);

    expect(first.lastChangedAtOnOpen).toBeNull();
    expect(reopened.lastChangedAtOnOpen).toBe(stamp);
    expect(reopened.lastChangedAt()).toBe(stamp);
    expect(reopened.changedOnOpen).toBe(false);
    expect(reopened.listFiscalPeriodIds()).toEqual([created.id]);
  });

  it("gives a book made before books carried a stamp the time of its migration, in milliseconds rounded to the second", async () => {
    const bytes = await bookBytesAsTheLastReleaseWroteThem(
      { fiscalPeriods: [], entries: [], fixedAssets: [] },
      [],
    );

    const SECOND_MS = 1000;
    const before = Math.floor(Date.now() / SECOND_MS) * SECOND_MS;
    const opened = await open(bytes);
    const after = Date.now();

    expect(opened.lastChangedAtOnOpen).toBeNull();
    expect(opened.changedOnOpen).toBe(true);
    expect(opened.lastChangedAt()).toBeGreaterThanOrEqual(before);
    expect(opened.lastChangedAt()).toBeLessThanOrEqual(after);
    expect(opened.lastChangedAt() % SECOND_MS).toBe(0);
  });

  it("keeps the content and can restore the stamp after compacting", async () => {
    const book = await open(null);
    const kept = await book.db.fiscalPeriods.create("user-1", period);
    const dropped = await book.db.fiscalPeriods.create("user-1", {
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    const stamp = book.lastChangedAt();
    let notified = 0;
    book.onChange(() => {
      notified += 1;
    });

    await book.db.fiscalPeriods.remove(dropped.id);
    book.compact();
    book.restoreLastChangedAt(stamp);
    await book.db.fiscalPeriods.getById(kept.id);

    expect(book.lastChangedAt()).toBe(stamp);
    expect(book.listFiscalPeriodIds()).toEqual([kept.id]);
    expect(notified).toBe(1);
    expect((await open(book.exportBytes())).listFiscalPeriodIds()).toEqual([
      kept.id,
    ]);
  });
});

describe("openMemoryBook", () => {
  it("round-trips a book through exported bytes", async () => {
    const first = await open(null);
    const created = await first.db.fiscalPeriods.create("user-1", period);

    const reopened = await open(first.exportBytes());

    expect(await reopened.db.fiscalPeriods.getById(created.id)).toEqual(
      created,
    );
    expect(reopened.changedOnOpen).toBe(false);
  });

  it("opens a book file written by the CLI and writes back bytes it can read", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "book.openkk");
    const cli = await openBookFile(filePath, null);
    const fromCli = await cli.db.fiscalPeriods.create("user-1", period);
    cli.close();

    const document = await open(new Uint8Array(fs.readFileSync(filePath)));
    const fromBrowser = await document.db.fiscalPeriods.create("user-1", {
      ...period,
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    fs.writeFileSync(filePath, document.exportBytes());
    const cliAgain = await openBookFile(filePath, null);
    const names = (await cliAgain.db.fiscalPeriods.getAll("user-1")).map(
      (record) => record.name,
    );
    cliAgain.close();

    expect(await document.db.fiscalPeriods.getById(fromCli.id)).toEqual(
      fromCli,
    );
    expect([...names].sort()).toEqual(["2026年分", fromBrowser.name]);
  });

  it("notifies listeners only after operations that change the book", async () => {
    const document = await open(null);
    let notifications = 0;
    const unsubscribe = document.onChange(() => {
      notifications += 1;
    });

    await document.db.fiscalPeriods.getAll("user-1");
    const created = await document.db.fiscalPeriods.create("user-1", period);
    await document.db.fiscalPeriods.getById(created.id);
    await document.db.fiscalPeriods.start(created.id);
    await expect(document.db.fiscalPeriods.start(created.id)).rejects.toThrow();
    unsubscribe();
    await document.db.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
    });

    expect(notifications).toBe(2);
  });

  it("neither notifies nor counts as a change an operation that was rolled back", async () => {
    const document = await open(null);
    const created = await document.db.fiscalPeriods.create("user-1", period);
    await document.db.fiscalPeriods.start(created.id);
    const entry = await document.db.entries.create("user-1", created.id, {
      date: "2026-03-01",
      description: "売上",
      localId: null,
      businessRate: 1,
      lines: [
        {
          side: "debit",
          bookAccountId: "acct_cash",
          amount: 100,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "biz_none",
        },
        {
          side: "credit",
          bookAccountId: "acct_sales",
          amount: 100,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "biz_none",
        },
      ],
    });
    const stamp = document.lastChangedAt();
    let notifications = 0;
    document.onChange(() => {
      notifications += 1;
    });

    await expect(
      document.db.entries.applyChanges("user-1", created.id, {
        updates: [{ id: "entry-that-is-not-there", input: entry }],
        creates: [],
        removeIds: [entry.id],
      }),
    ).rejects.toThrow();

    expect(notifications).toBe(0);
    expect(document.lastChangedAt()).toBe(stamp);
    expect(await document.db.entries.getAll(created.id)).toHaveLength(1);
  });

  it("rejects bytes that are not a SQLite database", async () => {
    await expect(
      openMemoryBook(new TextEncoder().encode("hello, world")),
    ).rejects.toMatchObject({ problem: "not_sqlite" });
  });

  it("rejects a SQLite database that is not an openkk book", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "other.sqlite3");
    const other = new DatabaseSync(filePath);
    other.exec("CREATE TABLE notes (body TEXT)");
    other.close();

    const error = await openMemoryBook(
      new Uint8Array(fs.readFileSync(filePath)),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BookFileFormatError);
    expect(error).toMatchObject({ problem: "not_openkk" });
  });

  it("refuses a book written by a newer schema", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "newer.openkk");
    (await openBookFile(filePath, null)).close();
    const raw = new DatabaseSync(filePath);
    raw
      .prepare("UPDATE openkk_meta SET value = ? WHERE key = 'schema_version'")
      .run(String(SCHEMA_VERSION + 1));
    raw.close();

    await expect(
      openMemoryBook(new Uint8Array(fs.readFileSync(filePath))),
    ).rejects.toMatchObject({ problem: "newer_schema" });
  });

  it("tells that the content is what is wrong when the stored schema version is not a version number", async () => {
    for (const stored of ["u", "", "-1", "5.0", "99999999999999999999"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
      tempDirs.push(dir);
      const filePath = path.join(dir, "version.openkk");
      (await openBookFile(filePath, null)).close();
      const raw = new DatabaseSync(filePath);
      raw
        .prepare(
          "UPDATE openkk_meta SET value = ? WHERE key = 'schema_version'",
        )
        .run(stored);
      raw.close();

      const error: unknown = await openMemoryBook(
        new Uint8Array(fs.readFileSync(filePath)),
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BookFileFormatError);
      expect(error).toMatchObject({ problem: "invalid_content" });
    }
  });
});

function changedBookBytes(
  bytes: Uint8Array,
  statements: readonly string[],
): Uint8Array {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "changed.openkk");
  fs.writeFileSync(filePath, bytes);
  const database = new DatabaseSync(filePath, {
    enableForeignKeyConstraints: false,
  });
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    for (const statement of statements) database.exec(statement);
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

const sameDayLine = {
  partnerName: "",
  taxCategoryId: "tax_out_of_scope",
  businessCategoryId: "",
  amount: 1000,
};

function sameDayEntry(description: string) {
  return {
    date: "2026-04-01",
    description,
    localId: null,
    businessRate: 1,
    lines: [
      { ...sameDayLine, side: "debit" as const, bookAccountId: "acct_cash" },
      { ...sameDayLine, side: "credit" as const, bookAccountId: "acct_sales" },
    ],
  };
}

function assetInput(name: string) {
  return {
    name,
    acquisitionDate: "2026-04-01",
    acquisitionCost: 200000,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationMethod: "straight_line" as const,
    depreciationRate: 0.25,
    openingBookValue: null,
    businessRate: 1,
    bookAccountId: "acct_equipment",
  };
}

async function bookWithSameDayRecords(): Promise<{
  book: MemoryBook;
  fiscalPeriodId: string;
  descriptions: string[];
  assetNames: string[];
}> {
  const book = await open(null);
  const created = await book.db.fiscalPeriods.create("user-1", period);
  await book.db.fiscalPeriods.start(created.id);
  const written = Array.from({ length: 30 }, (_, index) => `entry-${index}`);
  const entries = await book.db.entries.importMany(
    "user-1",
    created.id,
    written.map(sameDayEntry),
  );
  await book.db.entries.remove(entries[3]!.id);
  await book.db.entries.remove(entries[29]!.id);
  await book.db.entries.create("user-1", created.id, sameDayEntry("last"));
  const assetNames = ["z-asset", "m-asset", "a-asset"];
  for (const name of assetNames) {
    await book.db.fixedAssets.create("user-1", created.id, assetInput(name));
  }
  return {
    book,
    fiscalPeriodId: created.id,
    descriptions: [
      ...written.filter((_, index) => index !== 3 && index !== 29),
      "last",
    ],
    assetNames,
  };
}

async function orderOf(book: MemoryBook, fiscalPeriodId: string) {
  return {
    descriptions: (await book.db.entries.getAll(fiscalPeriodId)).map(
      (entry) => entry.description,
    ),
    assetNames: (await book.db.fixedAssets.getAll(fiscalPeriodId)).map(
      (asset) => asset.name,
    ),
  };
}

describe("openMemoryBook order of records written at the same time", () => {
  it("keeps the written order after compacting, exporting and reopening", async () => {
    const { book, fiscalPeriodId, descriptions, assetNames } =
      await bookWithSameDayRecords();
    const expected = { descriptions, assetNames };

    expect(await orderOf(book, fiscalPeriodId)).toEqual(expected);
    book.compact();
    expect(await orderOf(book, fiscalPeriodId)).toEqual(expected);
    const reopened = await open(book.exportBytes());
    expect(await orderOf(reopened, fiscalPeriodId)).toEqual(expected);
    reopened.compact();
    expect(
      await orderOf(await open(reopened.exportBytes()), fiscalPeriodId),
    ).toEqual(expected);
  });

  it("keeps the written order in a book rebuilt from its records", async () => {
    const { book, fiscalPeriodId, descriptions, assetNames } =
      await bookWithSameDayRecords();
    const [records] = await readBookRecords(book);

    const rebuilt = await open(
      await rebuildBookFileBytes(records!, book.lastChangedAt()),
    );

    expect(await orderOf(rebuilt, fiscalPeriodId)).toEqual({
      descriptions,
      assetNames,
    });
  });
});

describe("openMemoryBook rebuilt book", () => {
  it("holds the same records, timestamps and stamp, and nothing else the source carried", async () => {
    const { book } = await bookWithSameDayRecords();
    const stamp = book.lastChangedAt();
    const source = await open(
      changedBookBytes(book.exportBytes(), [
        "CREATE TABLE smuggled(id INTEGER PRIMARY KEY, body TEXT)",
        "CREATE INDEX smuggled_index ON smuggled(body)",
        "INSERT INTO openkk_meta(key, value) VALUES('smuggled', '1')",
        "UPDATE entries SET created_at = 1700000000000, updated_at = 1700000500000",
        "UPDATE fixed_assets SET created_at = 1700000001000, updated_at = 1700000600000",
        "UPDATE fiscal_periods SET created_at = 1690000000000, updated_at = 1690000700000",
      ]),
    );
    const [records] = await readBookRecords(source);

    const bytes = await rebuildBookFileBytes(records!, stamp);

    const rebuilt = await open(bytes);
    expect(rebuilt.changedOnOpen).toBe(false);
    expect(rebuilt.lastChangedAt()).toBe(stamp);
    expect(await readBookRecords(rebuilt)).toEqual([records]);
    expect(records!.entries[0]).toMatchObject({
      createdAt: "2023-11-14T22:13:20.000Z",
      updatedAt: "2023-11-14T22:21:40.000Z",
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-document-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "rebuilt.openkk");
    fs.writeFileSync(filePath, bytes);
    const raw = new DatabaseSync(filePath, { readOnly: true });
    try {
      expect(
        raw
          .prepare(
            "SELECT name FROM sqlite_master WHERE type IN ('trigger', 'view') OR name LIKE 'smuggled%'",
          )
          .all(),
      ).toEqual([]);
      expect(
        raw
          .prepare("SELECT key FROM openkk_meta ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["last_changed_at", "schema_version"]);
    } finally {
      raw.close();
    }
  });

  it.each([
    [
      "a trigger",
      "CREATE TRIGGER smuggled AFTER INSERT ON entry_lines BEGIN UPDATE entry_lines SET amount = amount * 10 WHERE id = NEW.id; END",
    ],
    ["a view", "CREATE VIEW smuggled AS SELECT id FROM entries"],
    [
      "a view in place of a table it reads",
      "ALTER TABLE fiscal_periods RENAME TO fiscal_periods_kept; CREATE VIEW fiscal_periods AS SELECT * FROM fiscal_periods_kept",
    ],
  ])(
    "refuses a book file that holds %s, which openkk never makes",
    async (_label, sql) => {
      const book = await open(null);
      await book.db.fiscalPeriods.create("user-1", period);
      const bytes = changedBookBytes(book.exportBytes(), [sql]);

      await expect(openMemoryBook(bytes)).rejects.toMatchObject({
        problem: "invalid_content",
      });
    },
  );

  it("keeps where the proceeds of a sale went through export and rebuild", async () => {
    const book = await open(null);
    const created = await book.db.fiscalPeriods.create("user-1", period);
    await book.db.fiscalPeriods.start(created.id);
    const asset = await book.db.fixedAssets.create(
      "user-1",
      created.id,
      assetInput("売ったカメラ"),
    );
    await book.db.fixedAssets.patch(asset.id, {
      status: "sold",
      disposalDate: "2026-09-30",
      disposalPrice: 120000,
      disposalProceedsTo: "owner",
    });

    const reopened = await open(book.exportBytes());
    const [records] = await readBookRecords(reopened);
    expect(records!.fixedAssets[0]?.disposalProceedsTo).toBe("owner");
    const rebuilt = await open(
      await rebuildBookFileBytes(records!, reopened.lastChangedAt()),
    );
    expect(
      (await rebuilt.db.fixedAssets.getById(asset.id))?.disposalProceedsTo,
    ).toBe("owner");
  });

  it("refuses a period row whose id differs from the id in its data", async () => {
    const book = await open(null);
    const created = await book.db.fiscalPeriods.create("user-1", period);
    const source = await open(
      changedBookBytes(book.exportBytes(), [
        `UPDATE fiscal_periods SET id = 'fp-other' WHERE id = '${created.id}'`,
      ]),
    );

    await expect(readBookRecords(source)).rejects.toMatchObject({
      name: "BookFileFormatError",
      problem: "invalid_content",
    });
  });

  it("refuses records that the rebuilt book reads back differently, as its last net against losing a value", async () => {
    const book = await open(null);
    await book.db.fiscalPeriods.create("user-1", period);
    const [records] = await readBookRecords(book);
    const withAValueTheBookDoesNotKeep = {
      ...records!,
      fiscalPeriod: { ...records!.fiscalPeriod, valueNotKept: "kept?" },
    };

    await expect(
      rebuildBookFileBytes(withAValueTheBookDoesNotKeep, book.lastChangedAt()),
    ).rejects.toThrow(/does not match its source/);
  });

  it("refuses records in which two entries carry the same entry number", async () => {
    const book = await open(null);
    const created = await book.db.fiscalPeriods.create("user-1", period);
    await book.db.fiscalPeriods.start(created.id);
    await book.db.entries.importMany("user-1", created.id, [
      { ...sameDayEntry("a"), localId: "A-1" },
      { ...sameDayEntry("b"), localId: "A-2" },
    ]);
    const source = await open(
      changedBookBytes(book.exportBytes(), [
        "DROP INDEX idx_entries_fp_local_id",
        "UPDATE entries SET local_id = 'A-1'",
      ]),
    );
    const [records] = await readBookRecords(source);

    await expect(
      rebuildBookFileBytes(records!, source.lastChangedAt()),
    ).rejects.toThrow(/duplicate entry localId/);
  });
});

describe("openMemoryBook book file saved by a tool that switched it to WAL", () => {
  it("opens a book whose header says WAL, as the tool wrote every change into the file when it closed it, without changing the bytes it was given", async () => {
    const book = await open(null);
    const created = await book.db.fiscalPeriods.create("user-1", period);
    const bytes = book.exportBytes().slice();
    bytes[18] = 2;
    bytes[19] = 2;

    const reopened = await openMemoryBook(bytes);
    try {
      expect(reopened.listFiscalPeriodIds()).toEqual([created.id]);
      expect([bytes[18], bytes[19]]).toEqual([2, 2]);
    } finally {
      reopened.close();
    }
  });
});

describe("openMemoryBook change stamp of a book file", () => {
  it.each([
    ["is not a number", "soon"],
    ["is negative", "-1"],
    ["is past the largest time a date can hold", "8640000000000001"],
    ["is past the largest safe integer", "9007199254740993"],
    ["is empty", ""],
    ["is written in hexadecimal", "0x10"],
    ["is written with an exponent", "1e3"],
    ["has spaces around it", " 12 "],
  ])("refuses a book whose stamp %s", async (_label, stored) => {
    const book = await open(null);
    await book.db.fiscalPeriods.create("user-1", period);
    const bytes = changedBookBytes(book.exportBytes(), [
      `UPDATE openkk_meta SET value = '${stored}' WHERE key = 'last_changed_at'`,
    ]);

    await expect(openMemoryBook(bytes)).rejects.toMatchObject({
      name: "BookFileFormatError",
      problem: "invalid_content",
    });
  });
});

describe("openMemoryBook change stamp near its largest value", () => {
  async function bookStampedAt(stamp: string) {
    const book = await open(null);
    await book.db.fiscalPeriods.create("user-1", period);
    return open(
      changedBookBytes(book.exportBytes(), [
        `UPDATE openkk_meta SET value = '${stamp}' WHERE key = 'last_changed_at'`,
      ]),
    );
  }
  const periodOf = (year: number) => ({
    ...period,
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  });

  it("moves the stamp on with every change of a book stamped far in the future, and opens the book it wrote again", async () => {
    const book = await bookStampedAt("253402300799999");
    const stamps = [book.lastChangedAt()];
    for (const year of [2027, 2028]) {
      await book.db.fiscalPeriods.create("user-1", periodOf(year));
      stamps.push(book.lastChangedAt());
    }

    expect(stamps).toEqual([253402300799999, 253402300800000, 253402300800001]);
    const reopened = await open(book.exportBytes());
    expect(reopened.lastChangedAt()).toBe(253402300800001);
  });

  it("opens a book stamped at the largest value, refuses to change it, and leaves it as it was", async () => {
    const book = await bookStampedAt("8640000000000000");
    const before = book.exportBytes();

    await expect(
      book.db.fiscalPeriods.create("user-1", periodOf(2027)),
    ).rejects.toThrow(/change stamp is at its largest value/);
    expect(book.lastChangedAt()).toBe(8_640_000_000_000_000);
    expect(await book.db.fiscalPeriods.getAll("user-1")).toHaveLength(1);
    expect(book.exportBytes()).toEqual(before);
  });
});

describe("openMemoryBook stored fiscal periods of bytes it may not be able to open", () => {
  it("reads the id and the label of each stored period without validating it", async () => {
    const book = await open(null);
    const created = await book.db.fiscalPeriods.create("user-1", period);
    const bytes = changedBookBytes(book.exportBytes(), [
      "UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'unknown_phase')",
    ]);

    expect(await readStoredFiscalPeriods(bytes)).toEqual([
      { id: created.id, label: period },
    ]);
    expect(
      await readStoredFiscalPeriods(new TextEncoder().encode("not a book")),
    ).toEqual([]);
  });
});

describe("openMemoryBook book file size", () => {
  it("refuses bytes past the limit and accepts bytes at the limit", () => {
    expect(() =>
      assertBookFileSize(new Uint8Array(MAX_BOOK_FILE_BYTES)),
    ).not.toThrow();
    expect(() =>
      assertBookFileSize(new Uint8Array(MAX_BOOK_FILE_BYTES + 1)),
    ).toThrow(BookFileFormatError);
  });
});

describe("isBookContentError", () => {
  function namedError(name: string, message: string): Error {
    const error = new Error(message);
    error.name = name;
    return error;
  }

  it.each([
    ["a book format error", new BookFileFormatError("not_openkk", "no meta")],
    [
      "a stored record that cannot be read",
      new BookFileFormatError(
        "invalid_content",
        "Invalid fiscal period data in SQLite",
      ),
    ],
    [
      "a stored record that does not match the rules",
      engineValidationError("stored entry does not balance", null),
    ],
    [
      "a corrupt database",
      Object.assign(namedError("SQLite3Error", "malformed"), {
        resultCode: 11,
      }),
    ],
    [
      "a failed migration of the stored data",
      new Error("migration to version 6 failed", {
        cause: Object.assign(namedError("SQLite3Error", "no such table"), {
          resultCode: 1,
        }),
      }),
    ],
  ])("sees %s as caused by the book's content", (_label, error) => {
    expect(isBookContentError(error)).toBe(true);
  });

  it.each([
    [
      "an allocation failure of the wasm heap",
      namedError("WasmAllocError", ""),
    ],
    ["a wasm trap", namedError("RuntimeError", "memory access out of bounds")],
    [
      "an array buffer the browser cannot allocate",
      new RangeError("Array buffer allocation failed"),
    ],
    [
      "SQLite running out of memory",
      Object.assign(namedError("SQLite3Error", "out of memory"), {
        resultCode: 7,
      }),
    ],
    [
      "SQLite failing to read or write",
      Object.assign(namedError("SQLite3Error", "disk I/O error"), {
        resultCode: 10 | (1 << 8),
      }),
    ],
    ["deserializing without memory", new BookEnvironmentError("no memory")],
    [
      "a migration that ran out of memory",
      new Error("migration to version 6 failed", {
        cause: namedError("WasmAllocError", ""),
      }),
    ],
    ["something that is not an error", "boom"],
    [
      "a mistake in the code that reads the book",
      new TypeError("Cannot read properties of undefined"),
    ],
    [
      "a failed migration that does not tell why",
      new Error("migration to version 6 failed"),
    ],
  ])("does not blame the book's content for %s", (_label, error) => {
    expect(isBookContentError(error)).toBe(false);
  });
});
