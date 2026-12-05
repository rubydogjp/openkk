import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BOOK_SAVE_REMINDER_INTERVAL_MS,
  createInAppBookFiles,
  MAX_BOOK_FILE_BYTES,
  type InAppBookFilesOptions,
  type OpenkkInAppBooksPort,
  bookFileProblemMessage,
  OpenkkBookFileError,
  OpenkkBookImportStoppedError,
  type LegacyBookChangedPeriod,
  type LegacyBookWatch,
  type OpenkkBookFileSaveResult,
  type OpenkkLegacySetAsideFiscalPeriod,
  type OpenkkLegacyUnmovedFiscalPeriod,
} from "@rubydogjp/openkk-driver";

import {
  openPeriodBooks,
  type PeriodBooks,
} from "@rubydogjp/openkk-db-shared/memory";
import {
  changedBookBytes,
  createMemoryBookStore,
  seededBookBytes,
} from "../packages/db-shared/test-support/books.js";

const openedBooks: PeriodBooks[] = [];
let nextBookNumber = 1;

afterEach(() => {
  for (const opened of openedBooks.splice(0)) opened.close();
  vi.restoreAllMocks();
});

const QUIET_PLATFORM: InAppBookFilesOptions["platform"] = {
  storage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
  files: { save: () => {}, saveBookFile: async () => "saved" },
};

function bookFilesOver(
  books: OpenkkInAppBooksPort,
  overrides: Partial<InAppBookFilesOptions>,
) {
  return createInAppBookFiles({
    books,
    platform: QUIET_PLATFORM,
    legacyUnmovedFiscalPeriods: [],
    rememberLegacyUnmovedFiscalPeriods: null,
    legacySetAsideFiscalPeriods: [],
    rememberLegacySetAsideFiscalPeriods: null,
    legacyMergedFiscalPeriods: [],
    rememberLegacyMergedFiscalPeriods: null,
    splitLegacyDatabaseFile: null,
    legacyMovedFiscalPeriodIds: [],
    saveLegacyDatabaseFile: null,
    legacyBookWatch: null,
    userId: USER,
    now: () => Date.now(),
    ...overrides,
  });
}

function emptyStore() {
  return createMemoryBookStore(new Map());
}

async function openTestBooks(store: ReturnType<typeof emptyStore>) {
  const periodBooks = await openPeriodBooks({
    store,
    newBookName: () => `book-${nextBookNumber++}.openkk`,
    onFiscalPeriodRemoved: () => {},
    onSaveError: () => {},
  });
  openedBooks.push(periodBooks);
  return { periodBooks };
}

const USER = "user-1";
const DAY = 24 * 60 * 60 * 1000;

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

const UNMOVED_FROM_PREVIOUS_VERSION = [
  {
    fiscalPeriodId: "fp-2024",
    name: "2024年分",
    startDate: "2024-01-01",
    endDate: "2024-12-31",
  },
];
const MERGED_FROM_PREVIOUS_VERSION = [
  { name: "2023年分", startDate: "2023-01-01", endDate: "2023-12-31" },
];

async function openApp() {
  return openAppWatching(null);
}

async function openAppWatching(
  legacyBookWatch: LegacyBookWatch | null,
  legacyUnmovedFiscalPeriods: readonly OpenkkLegacyUnmovedFiscalPeriod[] = UNMOVED_FROM_PREVIOUS_VERSION,
  rememberLegacyUnmovedFiscalPeriods:
    | ((periods: readonly OpenkkLegacyUnmovedFiscalPeriod[]) => void)
    | null = null,
) {
  const books = await openTestBooks(emptyStore());
  const values = new Map<string, string>();
  const delivered: Array<{ fileName: string; bytes: Uint8Array }> = [];
  const state = {
    now: Date.parse("2026-11-11T00:00:00.000Z"),
    deliveryResult: "saved" as OpenkkBookFileSaveResult,
    whileDelivering: null as (() => Promise<void>) | null,
  };
  const files = bookFilesOver(books.periodBooks, {
    platform: {
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
        removeItem: (key) => {
          values.delete(key);
        },
      },
      files: {
        save: () => {},
        saveBookFile: async (bytes, fileName) => {
          if (state.whileDelivering != null) await state.whileDelivering();
          if (state.deliveryResult === "saved")
            delivered.push({ fileName, bytes });
          return state.deliveryResult;
        },
      },
    },
    legacyUnmovedFiscalPeriods,
    rememberLegacyUnmovedFiscalPeriods,
    legacyMergedFiscalPeriods: MERGED_FROM_PREVIOUS_VERSION,
    legacyBookWatch,
    now: () => state.now,
  });
  return { books, files, values, delivered, state, db: books.periodBooks.db };
}

function cases(plan: { items: ReadonlyArray<{ case: string }> }): string[] {
  return plan.items.map((item) => item.case);
}

describe("in-app book files: save", () => {
  it("passes on the periods that could not be moved from the previous version", async () => {
    const app = await openApp();

    expect(app.files.saveTracking.getLegacyUnmovedFiscalPeriods()).toEqual(
      UNMOVED_FROM_PREVIOUS_VERSION,
    );
  });

  it("passes on the periods that were merged into another of the same dates while moving from the previous version", async () => {
    const app = await openApp();

    expect(app.files.saveTracking.getLegacyMergedFiscalPeriods()).toEqual(
      MERGED_FROM_PREVIOUS_VERSION,
    );
  });

  it("saves the data of the previous version once at a time, and tells while it waits for another tab", async () => {
    const books = await openTestBooks(emptyStore());
    const pending: {
      tellWaiting: () => void;
      finish: (saved: boolean) => void;
      fail: (error: Error) => void;
    }[] = [];
    const files = bookFilesOver(books.periodBooks, {
      legacyUnmovedFiscalPeriods: UNMOVED_FROM_PREVIOUS_VERSION,
      saveLegacyDatabaseFile: (tellWaiting) =>
        new Promise<boolean>((finish, fail) => {
          pending.push({ tellWaiting, finish, fail });
        }),
      now: () => 0,
    });
    const save = files.saveTracking.legacyDatabaseSave!;
    const changed = vi.fn();
    files.saveTracking.subscribe(changed);

    const first = save.save();
    expect(await save.save()).toBe("already_saving");
    expect(save.isWaitingForAnotherTab()).toBe(false);
    pending[0]!.tellWaiting();
    expect(save.isWaitingForAnotherTab()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    pending[0]!.finish(true);
    expect(await first).toBe("saved");
    expect(save.isWaitingForAnotherTab()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);

    const second = save.save();
    pending[1]!.finish(false);
    expect(await second).toBe("nothing_to_save");

    const third = save.save();
    pending[2]!.tellWaiting();
    pending[2]!.fail(new Error("the file could not be read"));
    await expect(third).rejects.toThrow("the file could not be read");
    expect(save.isWaitingForAnotherTab()).toBe(false);
    expect(pending).toHaveLength(3);
  });

  it("offers no save of the previous version when there is nothing to save", async () => {
    const app = await openApp();

    expect(app.files.saveTracking.legacyDatabaseSave).toBeNull();
  });

  it("names the periods of the books it could not read", async () => {
    const readable = await openApp();
    const period = await readable.books.periodBooks.db.fiscalPeriods.create(
      USER,
      period2026,
    );
    const bookBytes = (await readable.books.periodBooks.exportBook(period.id))!
      .bytes;
    const books = await openTestBooks(
      createMemoryBookStore(
        new Map([
          ["a.openkk", bookBytes],
          ["b.openkk", bookBytes],
          ["c.openkk", new TextEncoder().encode("not a database at all")],
        ]),
      ),
    );

    const files = bookFilesOver(books.periodBooks, {
      now: () => 0,
    });

    expect(
      files.saveTracking
        .getUnreadableBooks()
        .map(({ fiscalPeriod }) => fiscalPeriod),
    ).toEqual([period2026, { name: null, startDate: null, endDate: null }]);
  });

  it("saves an older copy of a period under a name that says so, not as broken", async () => {
    const readable = await openApp();
    const period = await readable.books.periodBooks.db.fiscalPeriods.create(
      USER,
      period2026,
    );
    const bookBytes = (await readable.books.periodBooks.exportBook(period.id))!
      .bytes;
    const books = await openTestBooks(
      createMemoryBookStore(
        new Map([
          ["a.openkk", bookBytes],
          ["b.openkk", bookBytes],
        ]),
      ),
    );
    const delivered: string[] = [];
    const files = bookFilesOver(books.periodBooks, {
      platform: {
        storage: {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
        },
        files: {
          save: () => {},
          saveBookFile: async (_bytes, fileName) => {
            delivered.push(fileName);
            return "saved";
          },
        },
      },
      now: () => 0,
    });
    const [copy] = files.saveTracking.getUnreadableBooks();

    await files.saveTracking.saveUnreadableBookFile(copy!.key);

    expect(copy!.kind).toBe("olderCopy");
    expect(delivered).toEqual([`${period2026.name}-古いコピー.openkk`]);
  });

  it("saves an unreadable book as it is and removes it from the list and the store", async () => {
    const brokenBytes = new TextEncoder().encode("not a database at all");
    const store = createMemoryBookStore(
      new Map([["broken.openkk", brokenBytes]]),
    );
    const books = await openTestBooks(store);
    const delivered: { bytes: Uint8Array; fileName: string }[] = [];
    let changes = 0;
    const files = bookFilesOver(books.periodBooks, {
      platform: {
        storage: {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
        },
        files: {
          save: () => {},
          saveBookFile: async (bytes, fileName) => {
            delivered.push({ bytes, fileName });
            return "saved";
          },
        },
      },
      now: () => 0,
    });
    files.saveTracking.subscribe(() => {
      changes += 1;
    });
    const [broken] = files.saveTracking.getUnreadableBooks();

    expect(broken!.kind).toBe("broken");
    expect(await files.saveTracking.saveUnreadableBookFile(broken!.key)).toBe(
      "saved",
    );
    expect(delivered).toEqual([
      { bytes: brokenBytes, fileName: "読めない帳簿-破損.openkk" },
    ]);

    await files.saveTracking.removeUnreadableBook(broken!.key);

    expect(files.saveTracking.getUnreadableBooks()).toEqual([]);
    expect(await store.list()).toEqual([]);
    expect(changes).toBeGreaterThan(0);
    await expect(
      files.saveTracking.saveUnreadableBookFile(broken!.key),
    ).rejects.toThrow();
  });

  it("forgets a period that could not be moved from the previous version, by what the period holds, and remembers that", async () => {
    const remembered: (readonly unknown[])[] = [];
    const books = await openTestBooks(emptyStore());
    const files = bookFilesOver(books.periodBooks, {
      legacyUnmovedFiscalPeriods: UNMOVED_FROM_PREVIOUS_VERSION,
      rememberLegacyUnmovedFiscalPeriods: (periods) => {
        remembered.push(periods);
      },
      now: () => 0,
    });
    const [first, ...rest] = files.saveTracking.getLegacyUnmovedFiscalPeriods();

    files.saveTracking.forgetLegacyUnmovedFiscalPeriod({ ...first! });

    expect(files.saveTracking.getLegacyUnmovedFiscalPeriods()).toEqual(rest);
    expect(remembered).toEqual([rest]);
  });

  it("remembers a period the file brought in as backed up even when the import fails afterwards", async () => {
    const elsewhere = await openApp();
    const fromFile = await elsewhere.db.fiscalPeriods.create(USER, period2026);
    await elsewhere.files.save(fromFile.id);
    const app = await openApp();
    const periodBooks = app.books.periodBooks;
    const values = new Map<string, string>();
    const files = bookFilesOver(
      {
        ...periodBooks,
        importBookFile: async (bytes, userId, expectations) => {
          await periodBooks.importBookFile(bytes, userId, expectations);
          throw new Error("the next book could not be stored");
        },
      },
      {
        platform: {
          storage: {
            getItem: (key) => values.get(key) ?? null,
            setItem: (key, value) => {
              values.set(key, value);
            },
            removeItem: (key) => {
              values.delete(key);
            },
          },
          files: { save: () => {}, saveBookFile: async () => "saved" },
        },
        now: () => app.state.now,
      },
    );
    const plan = await files.inspect(elsewhere.delivered[0]!.bytes);

    await expect(plan.apply()).rejects.toThrow(
      "the next book could not be stored",
    );

    const imported = await app.db.fiscalPeriods.getById(fromFile.id);
    expect(imported).not.toBeNull();
    expect(files.saveTracking.getState(imported!)).toMatchObject({
      hasUnsavedChanges: false,
      reminderDue: false,
    });
  });

  it("tells how many periods of a file came in before the import stopped, as the other products do", async () => {
    const seedPeriod = (id: string, year: number) => ({
      id,
      userId: USER,
      name: `${year}年分`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      phase: "journalizing" as const,
      archiveStatus: "active" as const,
      archivedAt: null,
      openingBalancesCompleted: true,
      documentsReceivedCompleted: false,
      masterSetId: "jp-2026",
      opening: { balanceLines: [], journals: [] },
      createdAt: `${year}-01-01T00:00:00.000Z`,
      updatedAt: `${year}-01-01T00:00:00.000Z`,
    });
    const bothPeriods = await seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2026", 2026), seedPeriod("fp-2027", 2027)],
      entries: [],
      fixedAssets: [],
    });
    const store = emptyStore();
    let refuseNewBooksAfter: number | null = null;
    const storeRefusingTheSecondBook = {
      ...store,
      async write(name: string, bytes: Uint8Array) {
        if (refuseNewBooksAfter != null) {
          if (refuseNewBooksAfter === 0) {
            throw new Error("the second book could not be stored");
          }
          refuseNewBooksAfter -= 1;
        }
        await store.write(name, bytes);
      },
    };
    const { periodBooks } = await openTestBooks(storeRefusingTheSecondBook);
    const files = bookFilesOver(periodBooks, {});
    const plan = await files.inspect(bothPeriods);
    refuseNewBooksAfter = 1;

    const stopped = await plan.apply().catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(OpenkkBookImportStoppedError);
    expect(bookFileProblemMessage(stopped)).toBe(
      "2 件のうち 1 件を取り込みました。「2027年分」は取り込めませんでした (ブラウザに保存できませんでした。もう一度やり直してください)。",
    );
    expect(
      (await periodBooks.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual(["fp-2026"]);
  });

  it("tells that a period of the file came in before the import stopped, even when it kept the stamp of the book it replaced", async () => {
    const store = emptyStore();
    let refusingNewBooks = false;
    const storeRefusingNewBooks = {
      ...store,
      async write(name: string, bytes: Uint8Array) {
        if (refusingNewBooks && !(await store.list()).includes(name)) {
          throw new Error("a new book could not be stored");
        }
        await store.write(name, bytes);
      },
    };
    const { periodBooks } = await openTestBooks(storeRefusingNewBooks);
    const period = await periodBooks.db.fiscalPeriods.create(USER, {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    await periodBooks.flush();
    const exported = (await periodBooks.exportBook(period.id))!;
    const file = changedBookBytes(exported.bytes, [
      `UPDATE fiscal_periods SET data = json_set(data, '$.name', '2026年分 (別の写し)') WHERE id = '${period.id}'`,
      `INSERT INTO fiscal_periods SELECT 'zz-2030', user_id, json_set(data, '$.id', 'zz-2030', '$.name', '2030年分', '$.startDate', '2030-01-01', '$.endDate', '2030-12-31'), created_at, updated_at FROM fiscal_periods WHERE id = '${period.id}'`,
    ]);
    const files = bookFilesOver(periodBooks, {});
    const plan = await files.inspect(file);
    expect(plan.items.map((item) => item.case)).toEqual([
      "changed_both",
      "new",
    ]);
    refusingNewBooks = true;

    const stopped = await plan.apply().catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(OpenkkBookImportStoppedError);
    expect(bookFileProblemMessage(stopped)).toBe(
      "2 件のうち 1 件を取り込みました。「2030年分」は取り込めませんでした (ブラウザに保存できませんでした。もう一度やり直してください)。",
    );
    expect((await periodBooks.db.fiscalPeriods.getById(period.id))?.name).toBe(
      "2026年分 (別の写し)",
    );
  });

  it("counts an import as done but tells that not every book is stored when storing fails afterwards", async () => {
    const app = await openApp();
    const period = await app.books.periodBooks.db.fiscalPeriods.create(
      USER,
      period2026,
    );
    await app.files.save(period.id);
    await app.books.periodBooks.db.fiscalPeriods.patch(period.id, {
      name: "保存のあとに変えた",
    });
    const files = bookFilesOver(
      {
        ...app.books.periodBooks,
        flush: async () => {
          throw new Error("no space left");
        },
      },
      {
        now: () => app.state.now,
      },
    );

    const imported = await (
      await files.inspect(app.delivered[0]!.bytes)
    ).apply();

    expect(imported).toEqual({
      fiscalPeriodIds: [period.id],
      allBooksStored: false,
    });
    expect(
      (await app.books.periodBooks.db.fiscalPeriods.getById(period.id))?.name,
    ).toBe("2026年分");
  });

  it("shows a period that was never saved as having unsaved changes", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);

    expect(app.files.saveTracking.getState(period)).toEqual({
      fileName: "2026年分.openkk",
      hasUnsavedChanges: true,
      lastSavedAt: null,
      lastSavedByDownload: false,
      reminderDue: false,
    });
    expect(
      app.files.saveTracking.getState({
        id: "missing",
        name: "",
        createdAt: "",
        archiveStatus: "active",
      }),
    ).toBeNull();
  });

  it("has nothing to back up for a period whose data was deleted", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);

    expect(
      app.files.saveTracking.getState({ ...period, archiveStatus: "purged" }),
    ).toMatchObject({ hasUnsavedChanges: false, reminderDue: false });
  });

  it("saves the book under the period name and remembers the save", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    const notified: number[] = [];
    app.files.saveTracking.subscribe(() => notified.push(1));

    const result = await app.files.save(period.id);

    expect(result).toBe("saved");
    expect(app.delivered.map(({ fileName }) => fileName)).toEqual([
      "2026年分.openkk",
    ]);
    expect(app.files.saveTracking.getState(period)).toEqual({
      fileName: "2026年分.openkk",
      hasUnsavedChanges: false,
      lastSavedAt: app.state.now,
      lastSavedByDownload: false,
      reminderDue: false,
    });
    expect(notified.length).toBeGreaterThan(0);
  });

  it("remembers a backup only handed to a download as one, and tells that it was a download, whose file the app cannot check", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    app.state.deliveryResult = "downloaded";

    const result = await app.files.save(period.id);

    expect(result).toBe("downloaded");
    expect(app.files.saveTracking.getState(period)).toEqual({
      fileName: "2026年分.openkk",
      hasUnsavedChanges: false,
      lastSavedAt: app.state.now,
      lastSavedByDownload: true,
      reminderDue: false,
    });
    app.state.deliveryResult = "saved";
    await app.files.save(period.id);
    expect(app.files.saveTracking.getState(period)?.lastSavedByDownload).toBe(
      false,
    );
  });

  it("keeps a change made while the file was being saved as not backed up", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    let renamed = period;
    app.state.whileDelivering = async () => {
      renamed = await app.db.fiscalPeriods.patch(period.id, {
        name: "2026年",
      });
    };

    expect(await app.files.save(period.id)).toBe("saved");
    expect(app.files.saveTracking.getState(renamed)).toEqual({
      fileName: "2026年.openkk",
      hasUnsavedChanges: true,
      lastSavedAt: app.state.now,
      lastSavedByDownload: false,
      reminderDue: false,
    });
  });

  it("refuses to save a period whose book is larger than a book can be taken in, and keeps it unsaved", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    const exportBook = app.books.periodBooks.exportBook.bind(
      app.books.periodBooks,
    );
    vi.spyOn(app.books.periodBooks, "exportBook").mockImplementation(
      async (fiscalPeriodId) => {
        const exported = await exportBook(fiscalPeriodId);
        return exported == null
          ? null
          : { ...exported, bytes: new Uint8Array(MAX_BOOK_FILE_BYTES + 1) };
      },
    );

    await expect(app.files.save(period.id)).rejects.toMatchObject({
      problem: "too_large_to_back_up",
    });
    expect(app.delivered).toEqual([]);
    expect(app.files.saveTracking.getState(period)?.lastSavedAt).toBeNull();
  });

  it("keeps the state unsaved when the share sheet is cancelled", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    app.state.deliveryResult = "cancelled";

    expect(await app.files.save(period.id)).toBe("cancelled");
    expect(app.files.saveTracking.getState(period)?.hasUnsavedChanges).toBe(
      true,
    );
    expect(app.files.saveTracking.getState(period)?.lastSavedAt).toBeNull();
  });

  it("shows unsaved changes again after the book changes", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);
    const savedAt = app.state.now;

    const renamed = await app.db.fiscalPeriods.patch(period.id, {
      name: "2026年",
    });

    expect(app.files.saveTracking.getState(renamed)).toEqual({
      fileName: "2026年.openkk",
      hasUnsavedChanges: true,
      lastSavedAt: savedAt,
      lastSavedByDownload: false,
      reminderDue: false,
    });
  });

  it("returns the same state object until something changes", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);

    const first = app.files.saveTracking.getState(period);
    const second = app.files.saveTracking.getState(period);
    await app.files.save(period.id);

    expect(second).toBe(first);
    expect(app.files.saveTracking.getState(period)).not.toBe(first);
  });

  it("reminds after 30 days only while there are unsaved changes", async () => {
    const app = await openApp();
    const created = await app.db.fiscalPeriods.create(USER, period2026);
    const period = {
      ...created,
      createdAt: new Date(app.state.now).toISOString(),
    };

    app.state.now += BOOK_SAVE_REMINDER_INTERVAL_MS - 1;
    const beforeDue = app.files.saveTracking.getState(period)?.reminderDue;
    app.state.now += 1;
    const neverSavedDue = app.files.saveTracking.getState(period)?.reminderDue;
    await app.files.save(period.id);
    app.state.now += 40 * DAY;
    const savedAndUnchanged =
      app.files.saveTracking.getState(period)?.reminderDue;
    await app.db.fiscalPeriods.patch(period.id, { name: "2026年" });
    const changedLongAfterSave =
      app.files.saveTracking.getState(period)?.reminderDue;
    await app.files.save(period.id);
    await app.db.fiscalPeriods.patch(period.id, { name: "2026年分" });
    const changedRightAfterSave =
      app.files.saveTracking.getState(period)?.reminderDue;

    expect(beforeDue).toBe(false);
    expect(neverSavedDue).toBe(true);
    expect(savedAndUnchanged).toBe(false);
    expect(changedLongAfterSave).toBe(true);
    expect(changedRightAfterSave).toBe(false);
  });
});

describe("in-app book files: reminder times", () => {
  it("takes a save time in the future as now, so the reminder is not put off", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);
    const savedAt = app.state.now;
    app.state.now -= 10 * DAY;
    await app.db.fiscalPeriods.patch(period.id, { name: "2026年" });

    expect(app.files.saveTracking.getState(period)?.lastSavedAt).toBe(
      app.state.now,
    );
    expect(app.state.now).toBeLessThan(savedAt);
    app.state.now += BOOK_SAVE_REMINDER_INTERVAL_MS;
    expect(app.files.saveTracking.getState(period)?.reminderDue).toBe(true);
  });

  it("tells that a period moved from the previous version is not backed up, and reminds 30 days after the move", async () => {
    const app = await openApp();
    const created = await app.db.fiscalPeriods.create(USER, period2026);
    const period = { ...created, createdAt: "2023-01-01T00:00:00.000Z" };
    const values = new Map<string, string>();
    const files = bookFilesOver(app.books.periodBooks, {
      platform: {
        storage: {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => {
            values.set(key, value);
          },
          removeItem: (key) => {
            values.delete(key);
          },
        },
        files: { save: () => {}, saveBookFile: async () => "saved" },
      },
      legacyMovedFiscalPeriodIds: [period.id],
      now: () => app.state.now,
    });

    const movedAt = app.state.now;

    expect(files.saveTracking.getState(period)).toMatchObject({
      hasUnsavedChanges: true,
      lastSavedAt: null,
      lastSavedByDownload: false,
      reminderDue: false,
    });
    app.state.now = movedAt + BOOK_SAVE_REMINDER_INTERVAL_MS - 1;
    expect(files.saveTracking.getState(period)?.reminderDue).toBe(false);
    app.state.now = movedAt + BOOK_SAVE_REMINDER_INTERVAL_MS;
    expect(files.saveTracking.getState(period)?.reminderDue).toBe(true);
    await files.save(period.id);
    expect(files.saveTracking.getState(period)).toMatchObject({
      hasUnsavedChanges: false,
      lastSavedAt: app.state.now,
      lastSavedByDownload: false,
      reminderDue: false,
    });
  });
});

describe("in-app book files: import", () => {
  it("does nothing for the file that was just saved", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);

    const plan = await app.files.inspect(app.delivered[0]!.bytes);

    expect(cases(plan)).toEqual(["same"]);
    expect(await plan.apply()).toEqual({
      fiscalPeriodIds: [],
      allBooksStored: true,
    });
  });

  it("tells that app changes will be lost and restores the saved file", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);
    await app.db.fiscalPeriods.patch(period.id, { name: "あとで変えた" });

    const plan = await app.files.inspect(app.delivered[0]!.bytes);
    const imported = await plan.apply();
    const restored = await app.db.fiscalPeriods.getById(period.id);

    expect(cases(plan)).toEqual(["replaces_app_changes"]);
    expect(plan.items[0]).toMatchObject({
      fiscalPeriodName: "2026年分",
      existingFiscalPeriodId: period.id,
      existingFiscalPeriodName: "あとで変えた",
    });
    expect(imported).toEqual({
      fiscalPeriodIds: [period.id],
      allBooksStored: true,
    });
    expect(restored?.name).toBe("2026年分");
    expect(app.files.saveTracking.getState(restored!)?.hasUnsavedChanges).toBe(
      false,
    );
    expect(cases(await app.files.inspect(app.delivered[0]!.bytes))).toEqual([
      "same",
    ]);
  });

  it("tells apart a file changed outside from changes on both sides", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);
    const outside = await openTestBooks(emptyStore());
    const outsideFiles = bookFilesOver(outside.periodBooks, {
      now: () => app.state.now,
    });
    await (await outsideFiles.inspect(app.delivered[0]!.bytes)).apply();
    await outside.periodBooks.db.fiscalPeriods.patch(period.id, {
      name: "外で変えた",
    });
    const changedOutside = (await outside.periodBooks.exportBook(period.id))!
      .bytes;

    const onlyOutside = await app.files.inspect(changedOutside);
    await app.db.fiscalPeriods.patch(period.id, { name: "中で変えた" });
    const both = await app.files.inspect(changedOutside);
    await both.apply();

    expect(cases(onlyOutside)).toEqual(["changed_outside"]);
    expect(cases(both)).toEqual(["changed_both"]);
    expect((await app.db.fiscalPeriods.getById(period.id))?.name).toBe(
      "外で変えた",
    );
  });

  it("adds a new period without touching the others", async () => {
    const elsewhere = await openApp();
    const other = await elsewhere.db.fiscalPeriods.create(USER, period2027);
    await elsewhere.files.save(other.id);
    const app = await openApp();
    const mine = await app.db.fiscalPeriods.create(USER, period2026);

    const plan = await app.files.inspect(elsewhere.delivered[0]!.bytes);
    const imported = await plan.apply();

    expect(cases(plan)).toEqual(["new"]);
    expect(plan.items[0]?.existingFiscalPeriodId).toBeNull();
    expect(imported).toEqual({
      fiscalPeriodIds: [other.id],
      allBooksStored: true,
    });
    expect(
      (await app.db.fiscalPeriods.getAll(USER)).map(({ id }) => id).sort(),
    ).toEqual([mine.id, other.id].sort());
    expect(app.files.saveTracking.getState(other)?.hasUnsavedChanges).toBe(
      false,
    );
  });

  it("replaces a separately made book of the same dates and forgets nothing it should keep", async () => {
    const elsewhere = await openApp();
    const other = await elsewhere.db.fiscalPeriods.create(USER, period2026);
    await elsewhere.files.save(other.id);
    const app = await openApp();
    const mine = await app.db.fiscalPeriods.create(USER, period2026);

    const plan = await app.files.inspect(elsewhere.delivered[0]!.bytes);
    await plan.apply();

    expect(cases(plan)).toEqual(["same_dates"]);
    expect(plan.items[0]).toMatchObject({
      existingFiscalPeriodId: mine.id,
      existingFiscalPeriodName: "2026年分",
    });
    expect(
      (await app.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([other.id]);
    expect(app.files.saveTracking.getState(other)).toMatchObject({
      hasUnsavedChanges: false,
      lastSavedAt: app.state.now,
      lastSavedByDownload: false,
    });
  });

  it("refuses a book that overlaps a period without matching its dates", async () => {
    const elsewhere = await openApp();
    const other = await elsewhere.db.fiscalPeriods.create(USER, {
      name: "2026年度",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
    });
    await elsewhere.files.save(other.id);
    const app = await openApp();
    await app.db.fiscalPeriods.create(USER, period2026);

    const plan = await app.files.inspect(elsewhere.delivered[0]!.bytes);

    expect(cases(plan)).toEqual(["overlapping"]);
    expect(plan.items[0]?.existingFiscalPeriodName).toBe("2026年分");
    await expect(plan.apply()).rejects.toThrow(
      "apply() was called on an import plan that reviewBookImport blocks",
    );
    expect(await app.db.fiscalPeriods.getAll(USER)).toHaveLength(1);
  });

  it("asks to start over when the app changed after the file was inspected", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);
    await app.db.fiscalPeriods.patch(period.id, { name: "一度目" });
    const plan = await app.files.inspect(app.delivered[0]!.bytes);

    await app.db.fiscalPeriods.patch(period.id, { name: "二度目" });

    await expect(plan.apply()).rejects.toMatchObject({
      problem: "books_changed",
    });
    expect((await app.db.fiscalPeriods.getById(period.id))?.name).toBe(
      "二度目",
    );
  });

  it("explains files that are not books", async () => {
    const app = await openApp();

    await expect(
      app.files.inspect(new TextEncoder().encode("hello, not a database")),
    ).rejects.toMatchObject({ problem: "not_a_book" });
    await expect(
      app.files.inspect(new TextEncoder().encode("hello, not a database")),
    ).rejects.toBeInstanceOf(OpenkkBookFileError);
  });

  it("explains a book that holds only periods of another user", async () => {
    const elsewhere = await openTestBooks(emptyStore());
    const foreign = await elsewhere.periodBooks.db.fiscalPeriods.create(
      "someone-else",
      period2026,
    );
    const bytes = (await elsewhere.periodBooks.exportBook(foreign.id))!.bytes;
    const app = await openApp();

    await expect(app.files.inspect(bytes)).rejects.toMatchObject({
      problem: "another_user",
    });
  });

  it("forgets the save of a removed period", async () => {
    const app = await openApp();
    const period = await app.db.fiscalPeriods.create(USER, period2026);
    await app.files.save(period.id);

    app.files.forgetFiscalPeriod(period.id);

    expect([...app.values.keys()]).toEqual([]);
  });
});

function watchReturning(changed: LegacyBookChangedPeriod[]) {
  const accepted: Array<ReadonlyMap<string, number>> = [];
  let resolveChanges: (changes: LegacyBookChangedPeriod[]) => void = () => {};
  const changes = new Promise<LegacyBookChangedPeriod[]>((resolve) => {
    resolveChanges = resolve;
  });
  const watch: LegacyBookWatch = {
    detectChanges: async () => ({
      changed: await changes,
      removed: [
        { name: "2022年分", startDate: "2022-01-01", endDate: "2022-12-31" },
      ],
      unmovedFiscalPeriods: null,
      accept: (movedLastChangedAt) => {
        accepted.push(movedLastChangedAt);
      },
    }),
  };
  return { watch, accepted, release: () => resolveChanges(changed) };
}

async function previousVersionBytes(
  app: Awaited<ReturnType<typeof openApp>>,
  fiscalPeriodId: string,
  name: string,
): Promise<Uint8Array> {
  const previous = await openApp();
  await (
    await previous.files.inspect(
      (await app.books.periodBooks.exportBook(fiscalPeriodId))!.bytes,
    )
  ).apply();
  await previous.db.fiscalPeriods.patch(fiscalPeriodId, { name });
  return (await previous.books.periodBooks.exportBook(fiscalPeriodId))!.bytes;
}

describe("in-app book files: changes made in the previous version", () => {
  it("passes on nothing until the previous version has been checked", async () => {
    const pending = watchReturning([]);
    const app = await openAppWatching(pending.watch);

    expect(app.files.saveTracking.getLegacyBookChanges()).toBeNull();
    pending.release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).toEqual({
        changedFiscalPeriods: [],
        removedFiscalPeriods: [
          { name: "2022年分", startDate: "2022-01-01", endDate: "2022-12-31" },
        ],
      }),
    );
  });

  it("moves a period changed only in the previous version, remembers the book it made, and keeps telling of the periods removed there", async () => {
    const seed = await openApp();
    const period = await seed.db.fiscalPeriods.create(USER, period2026);
    const movedBytes = (await seed.books.periodBooks.exportBook(period.id))!
      .bytes;
    const changedBytes = await previousVersionBytes(
      seed,
      period.id,
      "前の版で変えた",
    );
    const movedLastChangedAt = seed.books.periodBooks.lastChangedAt(period.id);
    const label = { ...period2026, name: "前の版で変えた" };
    const { watch, accepted, release } = watchReturning([
      {
        fiscalPeriodId: period.id,
        label,
        bytes: changedBytes,
        movedLastChangedAt,
        setAside: null,
      },
    ]);
    const watched = await openAppWatching(watch);
    await (await watched.files.inspect(movedBytes)).apply();
    const stampInApp = watched.books.periodBooks.lastChangedAt(period.id);
    release();
    await vi.waitFor(() =>
      expect(
        watched.files.saveTracking.getLegacyBookChanges()?.changedFiscalPeriods,
      ).toEqual([label]),
    );

    expect(stampInApp).toBe(movedLastChangedAt);
    expect(watched.files.saveTracking.legacyChangesOverwritingApp()).toEqual(
      [],
    );
    const moved = await watched.files.saveTracking.moveLegacyBookChanges();

    expect(moved).toEqual({
      fiscalPeriodIds: [period.id],
      allBooksStored: true,
    });
    expect((await watched.db.fiscalPeriods.getById(period.id))?.name).toBe(
      "前の版で変えた",
    );
    expect(accepted).toEqual([
      new Map([
        [period.id, watched.books.periodBooks.lastChangedAt(period.id)],
      ]),
    ]);
    expect(watched.files.saveTracking.getLegacyBookChanges()).toEqual({
      changedFiscalPeriods: [],
      removedFiscalPeriods: [
        { name: "2022年分", startDate: "2022-01-01", endDate: "2022-12-31" },
      ],
    });
  });

  it("moves a period that could not be moved before and reads now, and takes only that period off the list of periods not moved", async () => {
    const seed = await openApp();
    const period = await seed.db.fiscalPeriods.create(USER, period2026);
    const bytes = (await seed.books.periodBooks.exportBook(period.id))!.bytes;
    const unreadableBook = {
      fiscalPeriodId: null,
      name: null,
      startDate: null,
      endDate: null,
    };
    const remembered: Array<readonly OpenkkLegacyUnmovedFiscalPeriod[]> = [];
    const { watch, release } = watchReturning([
      {
        fiscalPeriodId: period.id,
        label: period2026,
        bytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await openAppWatching(
      watch,
      [{ fiscalPeriodId: period.id, ...period2026 }, unreadableBook],
      (periods) => remembered.push(periods),
    );
    release();
    await vi.waitFor(() =>
      expect(
        app.files.saveTracking.getLegacyBookChanges()?.changedFiscalPeriods,
      ).toEqual([period2026]),
    );

    expect(app.files.saveTracking.legacyChangesOverwritingApp()).toEqual([]);
    await app.files.saveTracking.moveLegacyBookChanges();

    expect((await app.db.fiscalPeriods.getById(period.id))?.name).toBe(
      period2026.name,
    );
    expect(app.files.saveTracking.getLegacyUnmovedFiscalPeriods()).toEqual([
      unreadableBook,
    ]);
    expect(remembered).toEqual([[unreadableBook]]);
  });

  it("names the periods whose changes in the app the move would overwrite", async () => {
    const seed = await openApp();
    const period = await seed.db.fiscalPeriods.create(USER, period2026);
    const movedBytes = (await seed.books.periodBooks.exportBook(period.id))!
      .bytes;
    const changedBytes = await previousVersionBytes(
      seed,
      period.id,
      "前の版で変えた",
    );
    const label = { ...period2026, name: "前の版で変えた" };
    const { watch, release } = watchReturning([
      {
        fiscalPeriodId: period.id,
        label,
        bytes: changedBytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await openAppWatching(watch);
    await (await app.files.inspect(movedBytes)).apply();
    release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    expect(app.files.saveTracking.legacyChangesOverwritingApp()).toEqual([
      label,
    ]);
    await app.files.saveTracking.moveLegacyBookChanges();
    expect((await app.db.fiscalPeriods.getById(period.id))?.name).toBe(
      "前の版で変えた",
    );
  });

  it("adds a period that only the previous version has", async () => {
    const elsewhere = await openApp();
    const other = await elsewhere.db.fiscalPeriods.create(USER, period2027);
    const bytes = (await elsewhere.books.periodBooks.exportBook(other.id))!
      .bytes;
    const { watch, accepted, release } = watchReturning([
      {
        fiscalPeriodId: other.id,
        label: period2027,
        bytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await openAppWatching(watch);
    release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    expect(app.files.saveTracking.legacyChangesOverwritingApp()).toEqual([]);
    await app.files.saveTracking.moveLegacyBookChanges();

    expect(
      (await app.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([other.id]);
    expect(app.files.saveTracking.getState(other)?.hasUnsavedChanges).toBe(
      true,
    );
    expect(accepted).toHaveLength(1);
  });

  it("keeps the changes and remembers nothing when a period cannot be moved", async () => {
    const elsewhere = await openApp();
    const other = await elsewhere.db.fiscalPeriods.create(USER, period2026);
    const bytes = (await elsewhere.books.periodBooks.exportBook(other.id))!
      .bytes;
    const { watch, accepted, release } = watchReturning([
      {
        fiscalPeriodId: other.id,
        label: period2026,
        bytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await openAppWatching(watch);
    const mine = await app.db.fiscalPeriods.create(USER, period2026);
    release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    await expect(
      app.files.saveTracking.moveLegacyBookChanges(),
    ).rejects.toMatchObject({
      messageForUser:
        "アプリの中に日付の重なる会計期間があるので、前の版の「2026年分」は移せませんでした",
    });
    expect(accepted).toEqual([]);
    expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull();
    expect(
      (await app.db.fiscalPeriods.getAll(USER)).map(({ id }) => id),
    ).toEqual([mine.id]);
  });

  it("moves the periods it can, remembers only those, and keeps telling about the one in the way", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const elsewhere = await openApp();
    const inTheWay = await elsewhere.db.fiscalPeriods.create(USER, period2026);
    const movable = await elsewhere.db.fiscalPeriods.create(USER, period2027);
    const inTheWayBytes = (await elsewhere.books.periodBooks.exportBook(
      inTheWay.id,
    ))!.bytes;
    const movableBytes = (await elsewhere.books.periodBooks.exportBook(
      movable.id,
    ))!.bytes;
    const { watch, accepted, release } = watchReturning([
      {
        fiscalPeriodId: inTheWay.id,
        label: period2026,
        bytes: inTheWayBytes,
        movedLastChangedAt: null,
        setAside: null,
      },
      {
        fiscalPeriodId: movable.id,
        label: period2027,
        bytes: movableBytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await openAppWatching(watch);
    await app.db.fiscalPeriods.create(USER, period2026);
    release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    await expect(
      app.files.saveTracking.moveLegacyBookChanges(),
    ).rejects.toMatchObject({
      messageForUser:
        "アプリの中に日付の重なる会計期間があるので、前の版の「2026年分」は移せませんでした",
    });
    expect(accepted).toEqual([
      new Map([[movable.id, app.books.periodBooks.lastChangedAt(movable.id)]]),
    ]);
    expect(
      app.files.saveTracking.getLegacyBookChanges()?.changedFiscalPeriods,
    ).toEqual([period2026]);
    expect(app.files.saveTracking.legacyChangesOverwritingApp()).toEqual([]);
    expect((await app.db.fiscalPeriods.getById(movable.id))?.id).toBe(
      movable.id,
    );
  });

  it("tells nothing when the previous version cannot be checked", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = await openAppWatching({
      detectChanges: async () => {
        throw new Error("the previous version could not be read");
      },
    });
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());

    expect(app.files.saveTracking.getLegacyBookChanges()).toBeNull();
    logged.mockRestore();
  });
});

describe("entries set aside when a period of the previous version moved", () => {
  const setAsideOf = (
    fiscalPeriodId: string,
    description: string,
  ): OpenkkLegacySetAsideFiscalPeriod => ({
    fiscalPeriodId,
    name: period2026.name,
    fixedAssetCount: 0,
    noticeClosed: false,
    entries: [
      {
        date: "2026-04-01",
        description,
        localId: null,
        businessRate: 1,
        lines: [],
      },
    ],
  });

  async function appRemembering(
    setAside: readonly OpenkkLegacySetAsideFiscalPeriod[],
    legacyBookWatch: LegacyBookWatch | null,
  ) {
    const books = await openTestBooks(emptyStore());
    openedBooks.push(books.periodBooks);
    const remembered: Array<readonly OpenkkLegacySetAsideFiscalPeriod[]> = [];
    const files = bookFilesOver(books.periodBooks, {
      legacySetAsideFiscalPeriods: setAside,
      rememberLegacySetAsideFiscalPeriods: (periods) =>
        remembered.push(periods),
      legacyBookWatch,
    });
    return { books, files, remembered, db: books.periodBooks.db };
  }

  it("keeps them when their notice is closed, and forgets them with their period", async () => {
    const first = setAsideOf("fp-a", "空だった摘要");
    const second = setAsideOf("fp-b", "期間の外だった仕訳");
    const firstClosed = { ...first, noticeClosed: true };
    const app = await appRemembering([first, second], null);
    let notified = 0;
    app.files.saveTracking.subscribe(() => {
      notified += 1;
    });

    app.files.saveTracking.closeLegacySetAsideNotice("fp-a");
    app.files.saveTracking.closeLegacySetAsideNotice("fp-a");
    app.files.saveTracking.closeLegacySetAsideNotice("fp-unknown");

    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([
      firstClosed,
      second,
    ]);
    expect(app.remembered).toEqual([[firstClosed, second]]);
    expect(notified).toBe(1);

    app.files.forgetFiscalPeriod("fp-a");
    app.files.forgetFiscalPeriod("fp-b");

    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([]);
    expect(app.remembered).toEqual([[firstClosed, second], [second], []]);
  });

  it("does not move a period again when the entries it sets aside cannot be remembered, and keeps what was remembered", async () => {
    const seed = await openApp();
    const period = await seed.db.fiscalPeriods.create(USER, period2026);
    const movedBytes = (await seed.books.periodBooks.exportBook(period.id))!
      .bytes;
    const changedBytes = await previousVersionBytes(
      seed,
      period.id,
      "前の版で変えた",
    );
    const { watch, release } = watchReturning([
      {
        fiscalPeriodId: period.id,
        label: { ...period2026, name: "前の版で変えた" },
        bytes: changedBytes,
        movedLastChangedAt: null,
        setAside: setAsideOf(period.id, "移し直しで外した仕訳"),
      },
    ]);
    const books = await openTestBooks(emptyStore());
    openedBooks.push(books.periodBooks);
    const remembered = setAsideOf(period.id, "最初の移しで外した仕訳");
    const files = bookFilesOver(books.periodBooks, {
      legacySetAsideFiscalPeriods: [remembered],
      rememberLegacySetAsideFiscalPeriods: () => {
        throw new Error("storage is full");
      },
      legacyBookWatch: watch,
    });
    await (await files.inspect(movedBytes)).apply();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    release();
    await vi.waitFor(() =>
      expect(files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    await expect(files.saveTracking.moveLegacyBookChanges()).rejects.toThrow();

    expect(
      (await books.periodBooks.db.fiscalPeriods.getById(period.id))?.name,
    ).toBe(period2026.name);
    expect(files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([
      remembered,
    ]);
    logged.mockRestore();
  });

  it("replaces those of a period moved again with the ones of the new move, and drops them when the new move sets nothing aside", async () => {
    const seed = await openApp();
    const kept = await seed.db.fiscalPeriods.create(USER, period2026);
    const dropped = await seed.db.fiscalPeriods.create(USER, period2027);
    const keptBytes = (await seed.books.periodBooks.exportBook(kept.id))!.bytes;
    const droppedBytes = (await seed.books.periodBooks.exportBook(dropped.id))!
      .bytes;
    const movedAgain = setAsideOf(kept.id, "前の版でまた変えた仕訳");
    const { watch, release } = watchReturning([
      {
        fiscalPeriodId: kept.id,
        label: period2026,
        bytes: keptBytes,
        movedLastChangedAt: null,
        setAside: movedAgain,
      },
      {
        fiscalPeriodId: dropped.id,
        label: period2027,
        bytes: droppedBytes,
        movedLastChangedAt: null,
        setAside: null,
      },
    ]);
    const app = await appRemembering(
      [
        setAsideOf(kept.id, "最初の移しで外した仕訳"),
        setAsideOf(dropped.id, "直った仕訳"),
      ],
      watch,
    );
    release();
    await vi.waitFor(() =>
      expect(app.files.saveTracking.getLegacyBookChanges()).not.toBeNull(),
    );

    await app.files.saveTracking.moveLegacyBookChanges();

    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([
      movedAgain,
    ]);
    expect(app.remembered.at(-1)).toEqual([movedAgain]);
  });
});

describe("a database of the previous version opened as a file", () => {
  const FILE = new Uint8Array([1, 2, 3]);
  const seedPeriod = (id: string, year: number) => ({
    id,
    userId: USER,
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    phase: "journalizing" as const,
    archiveStatus: "active" as const,
    archivedAt: null,
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    opening: { balanceLines: [], journals: [] },
    createdAt: `${year}-01-01T00:00:00.000Z`,
    updatedAt: `${year}-01-01T00:00:00.000Z`,
  });
  const labelOf = (year: number) => ({
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  });
  const setAsideOf = (
    fiscalPeriodId: string,
    year: number,
  ): OpenkkLegacySetAsideFiscalPeriod => ({
    fiscalPeriodId,
    name: `${year}年分`,
    fixedAssetCount: 1,
    noticeClosed: false,
    entries: [],
  });
  async function filePeriod(
    id: string,
    year: number,
    setAside: OpenkkLegacySetAsideFiscalPeriod | null,
  ) {
    return {
      fiscalPeriodId: id,
      label: labelOf(year),
      bytes: await seededBookBytes({
        fiscalPeriods: [seedPeriod(id, year)],
        entries: [],
        fixedAssets: [],
      }),
      setAside,
    };
  }

  async function appOpening(
    split: Awaited<
      ReturnType<NonNullable<InAppBookFilesOptions["splitLegacyDatabaseFile"]>>
    >,
    overrides: Partial<InAppBookFilesOptions>,
    booksOver: (books: PeriodBooks) => OpenkkInAppBooksPort = (books) => books,
  ) {
    const { periodBooks } = await openTestBooks(emptyStore());
    const remembered = {
      setAside: [] as Array<readonly OpenkkLegacySetAsideFiscalPeriod[]>,
      unmoved: [] as Array<readonly OpenkkLegacyUnmovedFiscalPeriod[]>,
    };
    const state = { now: Date.parse("2026-11-11T00:00:00.000Z") };
    const values = new Map<string, string>();
    const files = bookFilesOver(booksOver(periodBooks), {
      platform: {
        ...QUIET_PLATFORM,
        storage: {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => {
            values.set(key, value);
          },
          removeItem: (key) => {
            values.delete(key);
          },
        },
      },
      splitLegacyDatabaseFile: async (bytes) => (bytes === FILE ? split : null),
      rememberLegacySetAsideFiscalPeriods: (periods) =>
        remembered.setAside.push(periods),
      rememberLegacyUnmovedFiscalPeriods: (periods) =>
        remembered.unmoved.push(periods),
      now: () => state.now,
      ...overrides,
    });
    const idsInApp = async () =>
      (await periodBooks.db.fiscalPeriods.getAll(USER)).map(({ id }) => id);
    return { periodBooks, files, remembered, state, idsInApp };
  }

  it("takes nothing in from a period whose entries set aside cannot be remembered", async () => {
    const app = await appOpening(
      {
        periods: [
          await filePeriod("fp-2026", 2026, setAsideOf("fp-2026", 2026)),
        ],
        unmovedFiscalPeriods: [],
        mergedFiscalPeriods: [],
      },
      {
        rememberLegacySetAsideFiscalPeriods: () => {
          throw new Error("the storage is full");
        },
      },
    );
    const plan = await app.files.inspect(FILE);

    await expect(plan.apply()).rejects.toThrow("the storage is full");

    expect(await app.idsInApp()).toEqual([]);
    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([]);
  });

  it("tells how many periods came in before it stopped, and keeps what was set aside only for those", async () => {
    let imports = 0;
    const app = await appOpening(
      {
        periods: [
          await filePeriod("fp-2026", 2026, setAsideOf("fp-2026", 2026)),
          await filePeriod("fp-2027", 2027, setAsideOf("fp-2027", 2027)),
        ],
        unmovedFiscalPeriods: [],
        mergedFiscalPeriods: [],
      },
      {},
      (books) => ({
        ...books,
        importBookFile: async (bytes, userId, expectations) => {
          imports += 1;
          if (imports > 1)
            throw new Error("the second book could not be stored");
          return books.importBookFile(bytes, userId, expectations);
        },
      }),
    );
    const plan = await app.files.inspect(FILE);

    const stopped = await plan.apply().catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(OpenkkBookImportStoppedError);
    expect(bookFileProblemMessage(stopped)).toBe(
      "2 件のうち 1 件を取り込みました。「2027年分」は取り込めませんでした。",
    );
    expect(await app.idsInApp()).toEqual(["fp-2026"]);
    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([
      setAsideOf("fp-2026", 2026),
    ]);
    expect(app.remembered.setAside.at(-1)).toEqual([
      setAsideOf("fp-2026", 2026),
    ]);
  });

  it("lists as not moved what the file could not give unless the app holds it, and takes off the list a period that came in", async () => {
    const held = await filePeriod("fp-2025", 2025, null);
    const app = await appOpening(
      {
        periods: [await filePeriod("fp-2026", 2026, null)],
        unmovedFiscalPeriods: [
          { fiscalPeriodId: "fp-2024", ...labelOf(2024) },
          { fiscalPeriodId: "fp-2025", ...labelOf(2025) },
        ],
        mergedFiscalPeriods: [],
      },
      {
        legacyUnmovedFiscalPeriods: [
          { fiscalPeriodId: "fp-2026", ...labelOf(2026) },
          { fiscalPeriodId: null, ...labelOf(2020) },
        ],
      },
    );
    await (await app.files.inspect(held.bytes)).apply();

    await (await app.files.inspect(FILE)).apply();

    expect(app.files.saveTracking.getLegacyUnmovedFiscalPeriods()).toEqual([
      { fiscalPeriodId: null, ...labelOf(2020) },
      { fiscalPeriodId: "fp-2024", ...labelOf(2024) },
    ]);
    expect(app.remembered.unmoved.at(-1)).toEqual(
      app.files.saveTracking.getLegacyUnmovedFiscalPeriods(),
    );
  });

  it("forgets what was set aside before for a period that comes in with nothing set aside", async () => {
    const app = await appOpening(
      {
        periods: [await filePeriod("fp-2026", 2026, null)],
        unmovedFiscalPeriods: [],
        mergedFiscalPeriods: [],
      },
      {
        legacySetAsideFiscalPeriods: [
          setAsideOf("fp-2026", 2026),
          setAsideOf("fp-2027", 2027),
        ],
      },
    );

    await (await app.files.inspect(FILE)).apply();

    expect(app.files.saveTracking.getLegacySetAsideFiscalPeriods()).toEqual([
      setAsideOf("fp-2027", 2027),
    ]);
  });

  it("counts a period it took in as not backed up, and reminds 30 days after it came in", async () => {
    const app = await appOpening(
      {
        periods: [await filePeriod("fp-2026", 2026, null)],
        unmovedFiscalPeriods: [],
        mergedFiscalPeriods: [],
      },
      {},
    );
    await (await app.files.inspect(FILE)).apply();
    const period = (await app.periodBooks.db.fiscalPeriods.getById("fp-2026"))!;

    expect(app.files.saveTracking.getState(period)).toMatchObject({
      hasUnsavedChanges: true,
      lastSavedAt: null,
      lastSavedByDownload: false,
      reminderDue: false,
    });
    app.state.now += BOOK_SAVE_REMINDER_INTERVAL_MS;
    expect(app.files.saveTracking.getState(period)?.reminderDue).toBe(true);
  });
});
