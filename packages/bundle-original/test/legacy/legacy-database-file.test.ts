import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
  openPeriodBooks,
  type PeriodBooks,
} from "@rubydogjp/openkk-db-shared/memory";
import {
  createInAppBookFiles,
  OpenkkBookFileError,
  type OpenkkFiscalPeriodLabel,
  type OpenkkLegacySetAsideFiscalPeriod,
  type OpenkkLegacyUnmovedFiscalPeriod,
} from "@rubydogjp/openkk-driver";
import { createMemoryBookStore } from "../../../db-shared/test-support/books.js";

import {
  splitLegacyDatabaseFile,
  splitLegacyDatabaseIntoPeriods,
} from "../../app/legacy/legacy-book";

const RELEASE_DATABASE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
);
const USER = "openkk-original-user";
const USER_OF_THE_FIRST_RELEASES = "openkk-prod-user";
const PERIOD_2021_PURGED = "fp_8cdc4652-f6d5-4f71-a7d3-fc5c6bef01f8";
const PERIOD_2024 = "fp_54d0dbdd-0de6-4ea3-9cfe-4cf4f7ea8a15";
const PERIOD_2023_ARCHIVED = "fp_a0d71d28-99f0-4d32-8f7c-a20e2bfcc09e";
const PERIOD_2023_IMPORTED_AGAIN = "fp_e1a94f38-d279-43b5-bea7-6e2d3405244d";
const PERIOD_2025 = "fp_2855df12-9b3e-4b6e-baaf-6733e24f1828";
const PERIOD_2027 = "fp_4a21b382-12e6-4628-a0ea-247888a8dcc5";
const LABEL_2023 = {
  name: "2023年分",
  startDate: "2023-01-01",
  endDate: "2023-12-31",
};
const NAMES_AFTER_THE_MOVE = [
  "2021年分",
  "2023年分",
  "2024年分",
  "2025年分",
  "2027年分",
];

const openAdapters: PeriodBooks[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function releaseDatabaseAfter(statements: readonly string[]): Uint8Array {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-legacy-file-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "openkk.sqlite3");
  fs.copyFileSync(RELEASE_DATABASE, filePath);
  const legacy = new DatabaseSync(filePath);
  try {
    for (const statement of statements) legacy.exec(statement);
  } finally {
    legacy.close();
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

async function openApp() {
  const books = await openPeriodBooks({
    store: createMemoryBookStore(new Map()),
    newBookName: () => `book-${crypto.randomUUID()}.openkk`,
    onFiscalPeriodRemoved: () => {},
    onSaveError: () => {},
  });
  openAdapters.push(books);
  const remembered = {
    setAside: [] as readonly OpenkkLegacySetAsideFiscalPeriod[],
    unmoved: [] as readonly OpenkkLegacyUnmovedFiscalPeriod[],
    merged: [] as readonly OpenkkFiscalPeriodLabel[],
  };
  const files = createInAppBookFiles({
    books,
    platform: {
      storage: memoryStorage(),
      files: { save: () => {}, saveBookFile: async () => "saved" },
    },
    legacyUnmovedFiscalPeriods: [],
    rememberLegacyUnmovedFiscalPeriods: (periods) => {
      remembered.unmoved = periods;
    },
    legacySetAsideFiscalPeriods: [],
    rememberLegacySetAsideFiscalPeriods: (periods) => {
      remembered.setAside = periods;
    },
    legacyMergedFiscalPeriods: [],
    rememberLegacyMergedFiscalPeriods: (periods) => {
      remembered.merged = periods;
    },
    splitLegacyDatabaseFile: (bytes) => splitLegacyDatabaseFile(bytes, USER),
    saveLegacyDatabaseFile: null,
    legacyMovedFiscalPeriodIds: [],
    legacyBookWatch: null,
    userId: USER,
    now: () => Date.now(),
  });
  const namesInApp = async () =>
    (await books.db.fiscalPeriods.getAll(USER))
      .map((period) => period.name)
      .sort();
  return { books, files, remembered, namesInApp };
}

describe("the database of the previous version opened as a file", () => {
  it("takes in the periods the move takes, merging the two of the same dates and content into one", async () => {
    const bytes = releaseDatabaseAfter([]);
    const app = await openApp();

    const plan = await app.files.inspect(bytes);

    expect(plan.items.map((item) => item.case)).toEqual([
      "new",
      "new",
      "new",
      "new",
      "new",
    ]);
    const imported = await plan.apply();
    expect([...imported.fiscalPeriodIds].sort()).toEqual(
      (await splitLegacyDatabaseIntoPeriods(bytes, USER)).periods
        .map((period) => period.fiscalPeriodId)
        .sort(),
    );
    expect(await app.namesInApp()).toEqual(NAMES_AFTER_THE_MOVE);
    expect(app.remembered.merged).toEqual([LABEL_2023]);
    expect(app.remembered.setAside).toEqual([]);
    expect(app.remembered.unmoved).toEqual([]);
    expect(app.files.saveTracking.getLegacyMergedFiscalPeriods()).toEqual([
      LABEL_2023,
    ]);
    const [period2025] = (await app.books.db.fiscalPeriods.getAll(USER)).filter(
      (period) => period.id === PERIOD_2025,
    );
    expect(
      app.files.saveTracking.getState(period2025!)?.hasUnsavedChanges,
    ).toBe(true);
  });

  it("sets aside an entry dated outside its period, as the move does, and takes in the rest", async () => {
    const bytes = releaseDatabaseAfter([
      `UPDATE entries SET date = '2024-12-31' WHERE id = (SELECT id FROM entries WHERE fiscal_period_id = '${PERIOD_2025}' ORDER BY id LIMIT 1)`,
    ]);
    const app = await openApp();

    await (await app.files.inspect(bytes)).apply();

    expect(await app.namesInApp()).toEqual(NAMES_AFTER_THE_MOVE);
    expect(app.remembered.setAside).toEqual([
      expect.objectContaining({
        fiscalPeriodId: PERIOD_2025,
        name: "2025年分",
        fixedAssetCount: 0,
        noticeClosed: false,
      }),
    ]);
    expect(
      app.remembered.setAside[0]!.entries.map((entry) => entry.date),
    ).toEqual(["2024-12-31"]);
    expect(await app.books.db.entries.getAll(PERIOD_2025)).toHaveLength(1);
    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual(
      app.remembered.setAside,
    );
  });

  it("takes in a period of the user id 26.1.0 to 26.1.5 used as a period of the owner", async () => {
    const bytes = releaseDatabaseAfter([
      `UPDATE fiscal_periods SET user_id = '${USER_OF_THE_FIRST_RELEASES}' WHERE id = '${PERIOD_2027}'`,
    ]);
    const app = await openApp();

    const imported = await (await app.files.inspect(bytes)).apply();

    expect(imported.fiscalPeriodIds).toContain(PERIOD_2027);
    expect(await app.namesInApp()).toEqual(NAMES_AFTER_THE_MOVE);
    expect(
      (await app.books.db.fiscalPeriods.getById(PERIOD_2027))?.userId,
    ).toBe(USER);
  });

  it("leaves out the later of two periods of the same dates that differ, lists it as not moved, and does not list it twice", async () => {
    const bytes = releaseDatabaseAfter([
      `UPDATE entries SET description = description || ' (直した)' WHERE fiscal_period_id = '${PERIOD_2023_IMPORTED_AGAIN}'`,
    ]);
    const leftOut = {
      fiscalPeriodId: PERIOD_2023_IMPORTED_AGAIN,
      ...LABEL_2023,
    };
    const app = await openApp();

    const plan = await app.files.inspect(bytes);
    const imported = await plan.apply();

    expect(plan.items).toHaveLength(5);
    expect(imported.fiscalPeriodIds).toContain(PERIOD_2023_ARCHIVED);
    expect(imported.fiscalPeriodIds).not.toContain(PERIOD_2023_IMPORTED_AGAIN);
    expect(await app.namesInApp()).toEqual(NAMES_AFTER_THE_MOVE);
    expect(app.remembered.unmoved).toEqual([leftOut]);
    expect(app.remembered.merged).toEqual([]);

    await app.books.db.fiscalPeriods.remove(PERIOD_2027);
    const again = await app.files.inspect(bytes);
    expect(again.items.map((item) => item.case).sort()).toEqual([
      "new",
      "same",
      "same",
      "same",
      "same",
    ]);
    await again.apply();
    expect(app.remembered.unmoved).toEqual([leftOut]);
  });

  it.each([
    ["before", []],
    [
      "after",
      [
        `UPDATE fiscal_periods SET created_at = (SELECT max(created_at) + 1 FROM fiscal_periods) WHERE id = '${PERIOD_2021_PURGED}'`,
      ],
    ],
  ])(
    "takes in a period whose data was deleted in the previous version, made %s a period of the same dates, beside that period",
    async (_order, statements) => {
      const bytes = releaseDatabaseAfter([
        `UPDATE fiscal_periods SET data = json_set(data, '$.startDate', '2024-01-01', '$.endDate', '2024-12-31') WHERE id = '${PERIOD_2021_PURGED}'`,
        ...statements,
      ]);
      const app = await openApp();

      const imported = await (await app.files.inspect(bytes)).apply();

      expect(imported.fiscalPeriodIds).toContain(PERIOD_2021_PURGED);
      expect(imported.fiscalPeriodIds).toContain(PERIOD_2024);
      expect(await app.namesInApp()).toEqual(NAMES_AFTER_THE_MOVE);
      expect(app.remembered.unmoved).toEqual([]);
    },
  );

  it("lists the period only the file holds as not moved even when every period it moves is already the same in the app", async () => {
    const app = await openApp();
    await (await app.files.inspect(releaseDatabaseAfter([]))).apply();
    const bytes = releaseDatabaseAfter([
      `UPDATE entries SET description = description || ' (直した)' WHERE fiscal_period_id = '${PERIOD_2023_IMPORTED_AGAIN}'`,
    ]);

    const plan = await app.files.inspect(bytes);
    const imported = await plan.apply();

    expect(plan.items.every((item) => item.case === "same")).toBe(true);
    expect(imported.fiscalPeriodIds).toEqual([]);
    expect(app.remembered.unmoved).toEqual([
      { fiscalPeriodId: PERIOD_2023_IMPORTED_AGAIN, ...LABEL_2023 },
    ]);
  });

  it("does not count again the periods it merged when the same file is opened again", async () => {
    const bytes = releaseDatabaseAfter([]);
    const app = await openApp();
    await (await app.files.inspect(bytes)).apply();
    await app.books.db.fiscalPeriods.remove(PERIOD_2027);

    const imported = await (await app.files.inspect(bytes)).apply();

    expect(imported.fiscalPeriodIds).toEqual([PERIOD_2027]);
    expect(app.remembered.merged).toEqual([LABEL_2023]);
  });

  it("tells that the file is not a book when it can read no period of the database", async () => {
    const bytes = releaseDatabaseAfter([
      "PRAGMA ignore_check_constraints = ON",
      "UPDATE fiscal_periods SET data = 'not a record'",
    ]);
    const app = await openApp();

    const error = await app.files.inspect(bytes).catch((caught) => caught);

    expect(error).toBeInstanceOf(OpenkkBookFileError);
    expect(error).toMatchObject({ problem: "not_a_book" });
    expect(app.remembered.unmoved).toEqual([]);
  });

  it("reads a book of this version as before", async () => {
    const source = await openApp();
    await (await source.files.inspect(releaseDatabaseAfter([]))).apply();
    const exported = await source.books.exportBook(PERIOD_2025);

    expect(await splitLegacyDatabaseFile(exported!.bytes, USER)).toBeNull();
    const app = await openApp();
    const imported = await (await app.files.inspect(exported!.bytes)).apply();
    expect(imported.fiscalPeriodIds).toEqual([PERIOD_2025]);
    expect(
      app.files.saveTracking.getState(
        (await app.books.db.fiscalPeriods.getById(PERIOD_2025))!,
      )?.hasUnsavedChanges,
    ).toBe(false);
  });
});
