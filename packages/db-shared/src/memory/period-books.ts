import { isBookContentError } from "./book-database.js";
import { BookFileFormatError } from "../sql/book-file-checks.js";
import {
  openMemoryBook,
  readBookRecords,
  readStoredFiscalPeriods,
  type MemoryBook,
  type StoredFiscalPeriod,
  type StoredFiscalPeriodLabel,
} from "./memory-book.js";
import {
  createOperationQueue,
  runThroughQueue,
  assertFiscalPeriodCanCarryOver,
  AppError,
  assertNoOverlappingActiveFiscalPeriod,
  engineConflictError,
  engineNotFoundError,
  refusingNulCharacters,
  type EntryDbRecord,
  type FiscalPeriodArchiveDbImportInput,
  type FiscalPeriodDbRecord,
  type FixedAssetDbRecord,
  type OpenkkDbPort,
} from "@rubydogjp/openkk-engine";
import {
  assertDbCarryoverTargetAllowed,
  assertDbFiscalPeriodPatchAllowed,
} from "../sql/record-validation.js";

import {
  letTheBrowserBreathe,
  splitBookFile,
  type BookFilePeriod,
  type BookFilePeriodRecords,
} from "./book-file.js";
import {
  createBookSaver,
  type BookSaver,
  type BookSaveStatus,
} from "./book-saver.js";
import type { BookStore } from "./book-store.js";
import { waitingAfterChanges } from "./waiting-after-changes.js";

const UNKNOWN_FISCAL_PERIOD_LABEL: StoredFiscalPeriodLabel = {
  name: null,
  startDate: null,
  endDate: null,
};

const UNKNOWN_STORED_FISCAL_PERIOD: StoredFiscalPeriod = {
  id: null,
  label: UNKNOWN_FISCAL_PERIOD_LABEL,
};

export type UnreadableBook = {
  storedName: string;
  error: unknown;
  fiscalPeriodId: string | null;
  fiscalPeriod: StoredFiscalPeriodLabel;
  replaceable: boolean;
  olderCopyOf: string | null;
};

export type BookFileRelation =
  | { kind: "new" }
  | {
      kind: "same_period";
      existing: FiscalPeriodDbRecord;
      existingLastChangedAt: number;
    }
  | {
      kind: "same_dates";
      existing: FiscalPeriodDbRecord;
      existingLastChangedAt: number;
    }
  | { kind: "overlapping"; existing: FiscalPeriodDbRecord[] }
  | {
      kind: "unreadable_book";
      existing: StoredFiscalPeriodLabel;
      replaceable: boolean;
    }
  | { kind: "overlapping_unreadable_book"; existing: StoredFiscalPeriodLabel };

export type InspectedBookPeriod = {
  fiscalPeriod: FiscalPeriodDbRecord;
  lastChangedAt: number | null;
  relation: BookFileRelation;
  holdsTheSameRecordsAsTheApp: boolean;
};

export type BookImportExpectation = {
  fiscalPeriodId: string;
  relation: BookFileRelation["kind"];
  existingFiscalPeriodId: string | null;
  existingLastChangedAt: number | null;
};

export type BookFileImportProblem =
  "not_a_book" | "newer_version" | "another_user" | "books_changed";

function bookFileImportProblemOf(error: unknown): BookFileImportProblem | null {
  if (error instanceof BookImportStoppedPartwayError) {
    return bookFileImportProblemOf(error.failure);
  }
  if (error instanceof BookFileFormatError) {
    return error.problem === "newer_schema" ? "newer_version" : "not_a_book";
  }
  if (error instanceof BookImportChangedError) return "books_changed";
  if (error instanceof BookOfAnotherUserError) return "another_user";
  return null;
}

export class BookOfAnotherUserError extends Error {
  constructor() {
    super("the book file holds only fiscal periods of another user");
    this.name = "BookOfAnotherUserError";
  }
}

export class BookImportStoppedPartwayError extends Error {
  constructor(
    readonly fiscalPeriodIdsTakenIn: readonly string[],
    readonly failure: unknown,
  ) {
    super(
      `the import stopped after ${fiscalPeriodIdsTakenIn.length} fiscal periods were taken in: ${failure instanceof Error ? failure.message : String(failure)}`,
      { cause: failure },
    );
    this.name = "BookImportStoppedPartwayError";
  }
}

function stoppedImportOf(
  error: unknown,
): { fiscalPeriodIdsTakenIn: readonly string[]; failure: unknown } | null {
  return error instanceof BookImportStoppedPartwayError
    ? {
        fiscalPeriodIdsTakenIn: error.fiscalPeriodIdsTakenIn,
        failure: error.failure,
      }
    : null;
}

export class BookImportChangedError extends Error {
  constructor(readonly fiscalPeriodId: string) {
    super(`the books changed after the file was inspected: ${fiscalPeriodId}`);
    this.name = "BookImportChangedError";
  }
}

export type ExportedBook = {
  fiscalPeriod: FiscalPeriodDbRecord;
  lastChangedAt: number;
  bytes: Uint8Array;
};

export type PeriodBooks = {
  db: OpenkkDbPort;
  unreadableBooks: readonly UnreadableBook[];
  storageStatus(): BookSaveStatus;
  fiscalPeriodIdsNotStored(): string[];
  subscribe(listener: () => void): () => void;
  flush(): Promise<void>;
  lastChangedAt(fiscalPeriodId: string): number | null;
  exportBook(fiscalPeriodId: string): Promise<ExportedBook | null>;
  readUnreadableBook(name: string): Promise<Uint8Array | null>;
  removeUnreadableBook(name: string): Promise<void>;
  inspectBookFile(
    bytes: Uint8Array,
    userId: string,
  ): Promise<InspectedBookPeriod[]>;
  importBookFile(
    bytes: Uint8Array,
    userId: string,
    expectations: readonly BookImportExpectation[],
  ): Promise<FiscalPeriodDbRecord[]>;
  problemOf(error: unknown): BookFileImportProblem | null;
  stoppedImportOf(
    error: unknown,
  ): { fiscalPeriodIdsTakenIn: readonly string[]; failure: unknown } | null;
  close(): void;
};

export type PeriodBooksOptions = {
  store: BookStore;
  newBookName(): string;
  onFiscalPeriodRemoved(fiscalPeriodId: string): void;
  onSaveError(error: unknown): void;
};

type Book = {
  name: string;
  database: MemoryBook;
  saver: BookSaver;
  fiscalPeriodIds: Set<string>;
  lastChangedAt: number;
  close(): void;
};

type DateRange = { startDate: string; endDate: string };

type OpenedBook = {
  name: string;
  bytes: Uint8Array;
  database: MemoryBook;
  lastChangedAt: number;
};

class FiscalPeriodStoredTwiceError extends Error {
  constructor(readonly fiscalPeriodId: string) {
    super(`fiscal period is stored twice: ${fiscalPeriodId}`);
    this.name = "FiscalPeriodStoredTwiceError";
  }
}

async function firstStoredFiscalPeriod(
  bytes: Uint8Array | null,
): Promise<StoredFiscalPeriod> {
  if (bytes == null) return UNKNOWN_STORED_FISCAL_PERIOD;
  const [stored] = await readStoredFiscalPeriods(bytes);
  return stored ?? UNKNOWN_STORED_FISCAL_PERIOD;
}

function isNewerSchemaError(error: unknown): boolean {
  return (
    error instanceof BookFileFormatError && error.problem === "newer_schema"
  );
}

function byNewestChange(left: OpenedBook, right: OpenedBook): number {
  if (left.lastChangedAt !== right.lastChangedAt) {
    return right.lastChangedAt - left.lastChangedAt;
  }
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

async function openStoredBook(
  name: string,
  bytes: Uint8Array,
): Promise<OpenedBook> {
  const database = await openMemoryBook(bytes);
  try {
    const records = await readBookRecords(database);
    for (const userId of new Set(
      records.map(({ fiscalPeriod }) => fiscalPeriod.userId),
    )) {
      await database.db.fiscalPeriods.getAll(userId);
    }
    return { name, bytes, database, lastChangedAt: database.lastChangedAt() };
  } catch (error) {
    database.close();
    throw error;
  }
}

function archiveOf(
  source: FiscalPeriodDbRecord,
  entries: readonly EntryDbRecord[],
  fixedAssets: readonly FixedAssetDbRecord[],
): FiscalPeriodArchiveDbImportInput {
  return {
    fiscalPeriod: {
      name: source.name,
      startDate: source.startDate,
      endDate: source.endDate,
      phase: source.phase,
      openingBalancesCompleted: source.openingBalancesCompleted,
      documentsReceivedCompleted: source.documentsReceivedCompleted,
      masterSetId: source.masterSetId,
      opening: source.opening,
    },
    entries: entries.map((entry) => ({
      date: entry.date,
      description: entry.description,
      localId: entry.localId,
      businessRate: entry.businessRate,
      lines: entry.lines.map((line) => ({
        side: line.side,
        bookAccountId: line.bookAccountId,
        amount: line.amount,
        partnerName: line.partnerName,
        taxCategoryId: line.taxCategoryId,
        businessCategoryId: line.businessCategoryId,
      })),
    })),
    fixedAssets: fixedAssets.map((asset) => ({
      name: asset.name,
      acquisitionDate: asset.acquisitionDate,
      acquisitionCost: asset.acquisitionCost,
      acquisitionPaidFrom: asset.acquisitionPaidFrom,
      usefulLife: asset.usefulLife,
      depreciationMethod: asset.depreciationMethod,
      depreciationRate: asset.depreciationRate,
      openingBookValue: asset.openingBookValue,
      businessRate: asset.businessRate,
      status: asset.status,
      disposalDate: asset.disposalDate,
      disposalPrice: asset.disposalPrice,
      disposalProceedsTo: asset.disposalProceedsTo,
      bookAccountId: asset.bookAccountId,
    })),
  };
}

function rangesOverlap(left: DateRange, right: DateRange): boolean {
  return left.startDate <= right.endDate && right.startDate <= left.endDate;
}

function byCreation(left: FiscalPeriodDbRecord, right: FiscalPeriodDbRecord) {
  if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export async function openPeriodBooks(
  options: PeriodBooksOptions,
): Promise<PeriodBooks> {
  const { store } = options;
  const books: Book[] = [];
  const unreadableBooks: UnreadableBook[] = [];
  const listeners = new Set<() => void>();
  const queue = createOperationQueue();
  const blank = await openMemoryBook(null);

  const notify = () => {
    for (const listener of listeners) listener();
  };

  let changeCount = 0;
  const lastChangeOfBook = new WeakMap<Book, number>();

  async function waitUntilWritten(changedSince: number): Promise<void> {
    for (const book of [...books]) {
      if ((lastChangeOfBook.get(book) ?? 0) <= changedSince) continue;
      await book.saver.flush().catch(() => {});
    }
  }

  const afterChangesAreWritten = <Namespace extends object>(
    namespace: Namespace,
  ): Namespace =>
    waitingAfterChanges(namespace, () => changeCount, waitUntilWritten);

  function register(name: string, database: MemoryBook): Book {
    let open = true;
    const book: Book = {
      name,
      database,
      fiscalPeriodIds: new Set(database.listFiscalPeriodIds()),
      lastChangedAt: database.lastChangedAt(),
      close: () => {},
      saver: createBookSaver({
        exportBytes: () =>
          queue.run(() => (open ? database.exportBytes() : null)),
        write: (bytes) => store.write(name, bytes),
        onStatusChange: notify,
        onError: options.onSaveError,
      }),
    };
    database.onChange(() => {
      changeCount += 1;
      lastChangeOfBook.set(book, changeCount);
      book.fiscalPeriodIds = new Set(database.listFiscalPeriodIds());
      book.lastChangedAt = database.lastChangedAt();
      book.saver.markChanged();
      notify();
    });
    book.close = () => {
      open = false;
      database.close();
    };
    books.push(book);
    return book;
  }

  async function unregister(book: Book): Promise<void> {
    const index = books.indexOf(book);
    if (index >= 0) books.splice(index, 1);
    await book.saver.stop();
    book.close();
  }

  function bookOfPeriod(fiscalPeriodId: string): Book | null {
    return (
      books.find((book) => book.fiscalPeriodIds.has(fiscalPeriodId)) ?? null
    );
  }

  function dbOfPeriod(fiscalPeriodId: string): OpenkkDbPort {
    return (bookOfPeriod(fiscalPeriodId)?.database ?? blank).db;
  }

  async function dbHolding(
    holds: (db: OpenkkDbPort) => Promise<unknown>,
  ): Promise<OpenkkDbPort> {
    for (const book of books) {
      try {
        if ((await holds(book.database.db)) != null) return book.database.db;
      } catch (error) {
        if (!isBookContentError(error)) throw error;
        console.error(
          `[openkk] book ${book.name} could not be searched:`,
          error,
        );
      }
    }
    return blank.db;
  }

  async function periodsOfUser(
    userId: string,
    exceptBook: Book | null,
  ): Promise<FiscalPeriodDbRecord[]> {
    const periods: FiscalPeriodDbRecord[] = [];
    for (const book of books) {
      if (book === exceptBook) continue;
      periods.push(...(await book.database.db.fiscalPeriods.getAll(userId)));
    }
    return periods.sort(byCreation);
  }

  function periodsOfUnreadableBooks(): Array<{
    id: string;
    archiveStatus: "active";
    startDate: string;
    endDate: string;
  }> {
    return unreadableBooks.flatMap(
      ({ fiscalPeriodId, fiscalPeriod, olderCopyOf }) =>
        fiscalPeriodId == null ||
        olderCopyOf != null ||
        fiscalPeriod.startDate == null ||
        fiscalPeriod.endDate == null
          ? []
          : [
              {
                id: fiscalPeriodId,
                archiveStatus: "active" as const,
                startDate: fiscalPeriod.startDate,
                endDate: fiscalPeriod.endDate,
              },
            ],
    );
  }

  async function assertNoOverlapInOtherBooksOrUnreadableOnes(
    userId: string,
    range: DateRange,
    exceptBook: Book | null,
  ): Promise<void> {
    assertNoOverlappingActiveFiscalPeriod(range, [
      ...(await periodsOfUser(userId, exceptBook)),
      ...periodsOfUnreadableBooks(),
    ]);
  }

  async function createBook<Result>(
    build: (db: OpenkkDbPort) => Promise<Result>,
  ): Promise<Result> {
    const database = await openMemoryBook(null);
    try {
      const result = await build(database.db);
      const name = options.newBookName();
      await writeNewBook(name, database.exportBytes());
      register(name, database);
      notify();
      return result;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async function readCarryoverSource(
    userId: string,
    sourceFiscalPeriodId: string,
    nextStartDate: string,
    reversalEntryIds: readonly string[],
    carryFixedAssets: boolean,
  ): Promise<{
    archive: FiscalPeriodArchiveDbImportInput;
    reversalEntryIndexes: number[];
  }> {
    const sourceDb = dbOfPeriod(sourceFiscalPeriodId);
    const source = await sourceDb.fiscalPeriods.getById(sourceFiscalPeriodId);
    if (source == null || source.userId !== userId) {
      throw engineNotFoundError(
        `fiscal period not found: ${sourceFiscalPeriodId}`,
      );
    }
    assertFiscalPeriodCanCarryOver(source, nextStartDate);
    const entries = await sourceDb.entries.getAll(source.id);
    const reversalEntryIndexes = reversalEntryIds.map((id) => {
      const index = entries.findIndex((entry) => entry.id === id);
      if (index < 0) {
        throw engineNotFoundError(
          `Reversal entry ${id} not found in fiscal period ${source.id}`,
        );
      }
      return index;
    });
    const fixedAssets = carryFixedAssets
      ? await sourceDb.fixedAssets.getAll(source.id)
      : [];
    return {
      archive: archiveOf(source, entries, fixedAssets),
      reversalEntryIndexes,
    };
  }

  async function removeBook(book: Book): Promise<void> {
    await book.saver.stop();
    try {
      await store.remove(book.name);
    } catch (error) {
      book.saver.resume();
      throw error;
    }
    await unregister(book);
  }

  async function removeOlderCopiesOf(fiscalPeriodId: string): Promise<void> {
    const olderCopies = unreadableBooks.filter(
      (book) => book.olderCopyOf === fiscalPeriodId,
    );
    try {
      for (const copy of olderCopies) {
        await store.remove(copy.storedName);
        unreadableBooks.splice(unreadableBooks.indexOf(copy), 1);
      }
    } finally {
      if (olderCopies.length > 0) notify();
    }
  }

  function unreadableBookOverlapping(
    period: FiscalPeriodDbRecord,
    alreadyOverlapping: DateRange | null,
  ): UnreadableBook | null {
    if (period.archiveStatus !== "active") return null;
    const overlapping = periodsOfUnreadableBooks().find(
      (other) =>
        other.id !== period.id &&
        rangesOverlap(other, period) &&
        (alreadyOverlapping == null ||
          !rangesOverlap(other, alreadyOverlapping)),
    );
    return overlapping == null ? null : unreadableBookOfPeriod(overlapping.id);
  }

  function unreadableBookOfPeriod(
    fiscalPeriodId: string,
  ): UnreadableBook | null {
    return (
      unreadableBooks.find((book) => book.fiscalPeriodId === fiscalPeriodId) ??
      null
    );
  }

  async function relationOf(
    userId: string,
    period: FiscalPeriodDbRecord,
  ): Promise<BookFileRelation> {
    const sameBook = bookOfPeriod(period.id);
    const samePeriod =
      sameBook == null
        ? null
        : await sameBook.database.db.fiscalPeriods.getById(period.id);
    const others = (await periodsOfUser(userId, null)).filter(
      (other) =>
        other.id !== period.id &&
        other.archiveStatus === "active" &&
        period.archiveStatus === "active" &&
        rangesOverlap(other, period),
    );
    if (sameBook != null && samePeriod != null) {
      if (samePeriod.userId !== userId) {
        return { kind: "overlapping", existing: [samePeriod] };
      }
      const newlyOverlapping = others.filter(
        (other) =>
          samePeriod.archiveStatus !== "active" ||
          !rangesOverlap(other, samePeriod),
      );
      if (newlyOverlapping.length > 0) {
        return { kind: "overlapping", existing: newlyOverlapping };
      }
      const newlyOverlappingUnreadable = unreadableBookOverlapping(
        period,
        samePeriod.archiveStatus === "active" ? samePeriod : null,
      );
      return newlyOverlappingUnreadable != null
        ? {
            kind: "overlapping_unreadable_book",
            existing: newlyOverlappingUnreadable.fiscalPeriod,
          }
        : {
            kind: "same_period",
            existing: samePeriod,
            existingLastChangedAt: sameBook.lastChangedAt,
          };
    }
    const unreadable =
      sameBook == null ? unreadableBookOfPeriod(period.id) : null;
    if (others.length === 0) {
      if (unreadable != null) {
        return {
          kind: "unreadable_book",
          existing: unreadable.fiscalPeriod,
          replaceable: unreadable.replaceable,
        };
      }
      const overlappingUnreadable = unreadableBookOverlapping(period, null);
      return overlappingUnreadable == null
        ? { kind: "new" }
        : {
            kind: "overlapping_unreadable_book",
            existing: overlappingUnreadable.fiscalPeriod,
          };
    }
    const sameDates = others[0]!;
    const sameDatesBook = bookOfPeriod(sameDates.id);
    return others.length === 1 &&
      sameDatesBook != null &&
      sameDates.startDate === period.startDate &&
      sameDates.endDate === period.endDate
      ? {
          kind: "same_dates",
          existing: sameDates,
          existingLastChangedAt: sameDatesBook.lastChangedAt,
        }
      : { kind: "overlapping", existing: others };
  }

  async function appHoldsTheSameRecords(
    incoming: BookFilePeriodRecords,
  ): Promise<boolean> {
    const book = bookOfPeriod(incoming.fiscalPeriod.id);
    if (book == null) return false;
    const held = (await readBookRecords(book.database)).find(
      (records) => records.fiscalPeriod.id === incoming.fiscalPeriod.id,
    );
    if (held == null) return false;
    return (
      JSON.stringify([held.fiscalPeriod, held.entries, held.fixedAssets]) ===
      JSON.stringify([
        incoming.fiscalPeriod,
        incoming.entries,
        incoming.fixedAssets,
      ])
    );
  }

  function expectationMatches(
    expectation: BookImportExpectation,
    relation: BookFileRelation,
  ): boolean {
    if (expectation.relation !== relation.kind) return false;
    if (relation.kind === "same_period" || relation.kind === "same_dates") {
      return (
        expectation.existingFiscalPeriodId === relation.existing.id &&
        expectation.existingLastChangedAt === relation.existingLastChangedAt
      );
    }
    if (relation.kind === "unreadable_book") return relation.replaceable;
    return relation.kind === "new";
  }

  async function replaceBook(
    book: Book,
    replacedFiscalPeriodId: string,
    incoming: BookFilePeriod,
  ): Promise<void> {
    if (book.fiscalPeriodIds.size !== 1) {
      throw new Error(`the book holds more than one period: ${book.name}`);
    }
    await removeOlderCopiesOf(incoming.fiscalPeriod.id);
    if (replacedFiscalPeriodId !== incoming.fiscalPeriod.id) {
      await removeOlderCopiesOf(replacedFiscalPeriodId);
    }
    const database = await openMemoryBook(incoming.bytes);
    const name = book.name;
    try {
      await book.saver.stop();
      await store.write(name, database.exportBytes());
    } catch (error) {
      database.close();
      book.saver.resume();
      throw error;
    }
    await unregister(book);
    register(name, database);
    if (replacedFiscalPeriodId !== incoming.fiscalPeriod.id) {
      options.onFiscalPeriodRemoved(replacedFiscalPeriodId);
    }
  }

  async function writeNewBook(name: string, bytes: Uint8Array): Promise<void> {
    try {
      await store.write(name, bytes);
    } catch (error) {
      try {
        await store.remove(name);
      } catch (removeError) {
        console.error(
          `[openkk] the unfinished new book ${name} could not be removed:`,
          removeError,
        );
      }
      throw newBookNotStoredError(name, error);
    }
  }

  async function addNewBook(incoming: BookFilePeriod): Promise<void> {
    const database = await openMemoryBook(incoming.bytes);
    try {
      const name = options.newBookName();
      await writeNewBook(name, database.exportBytes());
      register(name, database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async function addBookInPlaceOf(
    incoming: BookFilePeriod,
    name: string,
  ): Promise<void> {
    const database = await openMemoryBook(incoming.bytes);
    try {
      await store.write(name, database.exportBytes());
      register(name, database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async function replaceUnreadableBook(
    incoming: BookFilePeriod,
  ): Promise<void> {
    const unreadable = unreadableBookOfPeriod(incoming.fiscalPeriod.id);
    if (unreadable == null || !unreadable.replaceable) {
      throw new BookImportChangedError(incoming.fiscalPeriod.id);
    }
    await addBookInPlaceOf(incoming, unreadable.storedName);
    unreadableBooks.splice(unreadableBooks.indexOf(unreadable), 1);
  }

  async function setAsideUnreadableBook(
    name: string,
    bytes: Uint8Array | null,
    error: unknown,
  ): Promise<void> {
    console.error(`[openkk] book ${name} cannot be read:`, error);
    const stored = await firstStoredFiscalPeriod(bytes);
    unreadableBooks.push({
      storedName: name,
      error,
      fiscalPeriodId: stored.id,
      fiscalPeriod: stored.label,
      replaceable: !isNewerSchemaError(error),
      olderCopyOf:
        error instanceof FiscalPeriodStoredTwiceError
          ? error.fiscalPeriodId
          : null,
    });
  }

  const opened: OpenedBook[] = [];
  try {
    for (const name of (await store.list()).sort()) {
      await letTheBrowserBreathe();
      const bytes = await store.read(name);
      if (bytes == null) continue;
      try {
        opened.push(await openStoredBook(name, bytes));
      } catch (error) {
        if (!isBookContentError(error)) throw error;
        await setAsideUnreadableBook(name, bytes, error);
      }
    }
  } catch (error) {
    console.error("[openkk] the books could not be opened:", error);
    for (const book of opened) book.database.close();
    blank.close();
    throw error;
  }
  const keptPeriodIds = new Set<string>();
  const kept = new Set<OpenedBook>();
  for (const book of [...opened].sort(byNewestChange)) {
    const ids = book.database.listFiscalPeriodIds();
    const duplicated = ids.find((id) => keptPeriodIds.has(id)) ?? null;
    if (duplicated != null) {
      book.database.close();
      await setAsideUnreadableBook(
        book.name,
        book.bytes,
        new FiscalPeriodStoredTwiceError(duplicated),
      );
      continue;
    }
    for (const id of ids) keptPeriodIds.add(id);
    kept.add(book);
  }
  for (const book of opened) {
    if (!kept.has(book)) continue;
    const registered = register(book.name, book.database);
    if (book.database.changedOnOpen) registered.saver.markChanged();
  }
  unreadableBooks.sort((left, right) =>
    left.storedName < right.storedName
      ? -1
      : left.storedName > right.storedName
        ? 1
        : 0,
  );

  const db: OpenkkDbPort = {
    fiscalPeriods: afterChangesAreWritten(
      runThroughQueue(
        queue,
        refusingNulCharacters("fiscalPeriods", {
          getAll: (userId) => periodsOfUser(userId, null),
          getById: (id) => dbOfPeriod(id).fiscalPeriods.getById(id),
          async create(userId, input) {
            await assertNoOverlapInOtherBooksOrUnreadableOnes(
              userId,
              input,
              null,
            );
            return createBook((bookDb) =>
              bookDb.fiscalPeriods.create(userId, input),
            );
          },
          async createNext(userId, input) {
            const carried = await readCarryoverSource(
              userId,
              input.sourceFiscalPeriodId,
              input.startDate,
              input.reversalEntryIds,
              input.carryFixedAssets,
            );
            await assertNoOverlapInOtherBooksOrUnreadableOnes(
              userId,
              input,
              null,
            );
            return createBook(async (bookDb) => {
              const created = await bookDb.fiscalPeriods.create(userId, {
                name: input.name,
                startDate: input.startDate,
                endDate: input.endDate,
              });
              return bookDb.fiscalPeriods.applyCarryoverFromArchive(
                created.id,
                {
                  archive: carried.archive,
                  carryBalances: input.carryBalances,
                  reversalEntryIndexes: carried.reversalEntryIndexes,
                  carryFixedAssets: input.carryFixedAssets,
                },
              );
            });
          },
          async applyCarryover(id, input) {
            const targetBook = bookOfPeriod(id);
            const targetDb = (targetBook?.database ?? blank).db;
            const current = await targetDb.fiscalPeriods.getById(id);
            if (
              current == null ||
              targetBook === bookOfPeriod(input.sourceFiscalPeriodId)
            ) {
              return targetDb.fiscalPeriods.applyCarryover(id, input);
            }
            assertDbCarryoverTargetAllowed(current);
            const carried = await readCarryoverSource(
              current.userId,
              input.sourceFiscalPeriodId,
              current.startDate,
              input.reversalEntryIds ?? [],
              input.carryFixedAssets,
            );
            return targetDb.fiscalPeriods.applyCarryoverFromArchive(id, {
              archive: carried.archive,
              carryBalances: input.carryBalances,
              reversalEntryIndexes:
                input.reversalEntryIds == null
                  ? null
                  : carried.reversalEntryIndexes,
              carryFixedAssets: input.carryFixedAssets,
            });
          },
          applyCarryoverFromArchive: (id, input) =>
            dbOfPeriod(id).fiscalPeriods.applyCarryoverFromArchive(id, input),
          async importArchived(userId, input) {
            await assertNoOverlapInOtherBooksOrUnreadableOnes(
              userId,
              input.fiscalPeriod,
              null,
            );
            return createBook((bookDb) =>
              bookDb.fiscalPeriods.importArchived(userId, input),
            );
          },
          async patch(id, patch) {
            const book = bookOfPeriod(id);
            const current =
              book == null
                ? null
                : await book.database.db.fiscalPeriods.getById(id);
            if (current != null) {
              assertDbFiscalPeriodPatchAllowed(current, patch);
            }
            if (
              current != null &&
              (patch.startDate != null || patch.endDate != null)
            ) {
              await assertNoOverlapInOtherBooksOrUnreadableOnes(
                current.userId,
                {
                  startDate: patch.startDate ?? current.startDate,
                  endDate: patch.endDate ?? current.endDate,
                },
                book,
              );
            }
            return dbOfPeriod(id).fiscalPeriods.patch(id, patch);
          },
          start: (id) => dbOfPeriod(id).fiscalPeriods.start(id),
          async remove(id) {
            const book = bookOfPeriod(id);
            if (book == null) return;
            await removeOlderCopiesOf(id);
            if (book.fiscalPeriodIds.size === 1) {
              await removeBook(book);
            } else {
              await book.database.db.fiscalPeriods.remove(id);
            }
            notify();
            options.onFiscalPeriodRemoved(id);
          },
        }),
      ),
    ),
    entries: afterChangesAreWritten(
      runThroughQueue(
        queue,
        refusingNulCharacters("entries", {
          getAll: (fiscalPeriodId) =>
            dbOfPeriod(fiscalPeriodId).entries.getAll(fiscalPeriodId),
          getById: async (id) =>
            (
              await dbHolding((bookDb) => bookDb.entries.getById(id))
            ).entries.getById(id),
          create: (userId, fiscalPeriodId, input) =>
            dbOfPeriod(fiscalPeriodId).entries.create(
              userId,
              fiscalPeriodId,
              input,
            ),
          update: async (id, input) =>
            (
              await dbHolding((bookDb) => bookDb.entries.getById(id))
            ).entries.update(id, input),
          remove: async (id) =>
            (
              await dbHolding((bookDb) => bookDb.entries.getById(id))
            ).entries.remove(id),
          importMany: (userId, fiscalPeriodId, entries) =>
            dbOfPeriod(fiscalPeriodId).entries.importMany(
              userId,
              fiscalPeriodId,
              entries,
            ),
          applyChanges: (userId, fiscalPeriodId, changes) =>
            dbOfPeriod(fiscalPeriodId).entries.applyChanges(
              userId,
              fiscalPeriodId,
              changes,
            ),
        }),
      ),
    ),
    fixedAssets: afterChangesAreWritten(
      runThroughQueue(
        queue,
        refusingNulCharacters("fixedAssets", {
          getAll: (fiscalPeriodId) =>
            dbOfPeriod(fiscalPeriodId).fixedAssets.getAll(fiscalPeriodId),
          getById: async (id) =>
            (
              await dbHolding((bookDb) => bookDb.fixedAssets.getById(id))
            ).fixedAssets.getById(id),
          create: (userId, fiscalPeriodId, input) =>
            dbOfPeriod(fiscalPeriodId).fixedAssets.create(
              userId,
              fiscalPeriodId,
              input,
            ),
          patch: async (id, patch) =>
            (
              await dbHolding((bookDb) => bookDb.fixedAssets.getById(id))
            ).fixedAssets.patch(id, patch),
          remove: async (id) =>
            (
              await dbHolding((bookDb) => bookDb.fixedAssets.getById(id))
            ).fixedAssets.remove(id),
        }),
      ),
    ),
    preClosings: afterChangesAreWritten(
      runThroughQueue(
        queue,
        refusingNulCharacters("preClosings", {
          run: (fiscalPeriodId) =>
            dbOfPeriod(fiscalPeriodId).preClosings.run(fiscalPeriodId),
          cancel: (fiscalPeriodId) =>
            dbOfPeriod(fiscalPeriodId).preClosings.cancel(fiscalPeriodId),
        }),
      ),
    ),
    closings: afterChangesAreWritten(
      runThroughQueue(
        queue,
        refusingNulCharacters("closings", {
          run: (fiscalPeriodId, entries) =>
            dbOfPeriod(fiscalPeriodId).closings.run(fiscalPeriodId, entries),
        }),
      ),
    ),
  };

  const bookOperations = runThroughQueue(queue, {
    async inspect(
      bytes: Uint8Array,
      userId: string,
    ): Promise<InspectedBookPeriod[]> {
      const inspected: InspectedBookPeriod[] = [];
      const { periods, holdsPeriodsOfAnotherUser } = await splitBookFile(
        bytes,
        userId,
      );
      for (const period of periods) {
        const relation = await relationOf(userId, period.fiscalPeriod);
        inspected.push({
          fiscalPeriod: period.fiscalPeriod,
          lastChangedAt: period.lastChangedAt,
          relation,
          holdsTheSameRecordsAsTheApp:
            relation.kind === "same_period" &&
            (await appHoldsTheSameRecords(period)),
        });
      }
      if (inspected.length === 0 && holdsPeriodsOfAnotherUser) {
        throw new BookOfAnotherUserError();
      }
      return inspected;
    },
    async import(
      bytes: Uint8Array,
      userId: string,
      expectations: readonly BookImportExpectation[],
    ): Promise<FiscalPeriodDbRecord[]> {
      const { periods: incoming } = await splitBookFile(bytes, userId);
      const planned: Array<{
        period: BookFilePeriod;
        relation: BookFileRelation;
      }> = [];
      for (const expectation of expectations) {
        const period = incoming.find(
          (candidate) =>
            candidate.fiscalPeriod.id === expectation.fiscalPeriodId,
        );
        if (period == null) {
          throw new BookImportChangedError(expectation.fiscalPeriodId);
        }
        const relation = await relationOf(userId, period.fiscalPeriod);
        if (!expectationMatches(expectation, relation)) {
          throw new BookImportChangedError(expectation.fiscalPeriodId);
        }
        planned.push({ period, relation });
      }
      const imported: FiscalPeriodDbRecord[] = [];
      try {
        for (const { period, relation } of planned) {
          if (relation.kind === "new") {
            await addNewBook(period);
          } else if (relation.kind === "unreadable_book") {
            await replaceUnreadableBook(period);
          } else if (
            relation.kind === "same_period" ||
            relation.kind === "same_dates"
          ) {
            const book = bookOfPeriod(relation.existing.id);
            if (book == null) {
              throw new BookImportChangedError(period.fiscalPeriod.id);
            }
            await replaceBook(book, relation.existing.id, period);
          }
          imported.push(period.fiscalPeriod);
        }
      } catch (error) {
        if (imported.length === 0) throw error;
        throw new BookImportStoppedPartwayError(
          imported.map(({ id }) => id),
          error,
        );
      } finally {
        notify();
      }
      return imported;
    },
    async readUnreadable(name: string): Promise<Uint8Array | null> {
      if (!unreadableBooks.some((book) => book.storedName === name))
        return null;
      return store.read(name);
    },
    async removeUnreadable(name: string): Promise<void> {
      const unreadable = unreadableBooks.find(
        (book) => book.storedName === name,
      );
      if (unreadable == null) return;
      await store.remove(name);
      unreadableBooks.splice(unreadableBooks.indexOf(unreadable), 1);
      notify();
    },
    async export(fiscalPeriodId: string): Promise<ExportedBook | null> {
      const book = bookOfPeriod(fiscalPeriodId);
      if (book == null) return null;
      const fiscalPeriod =
        await book.database.db.fiscalPeriods.getById(fiscalPeriodId);
      if (fiscalPeriod == null) return null;
      book.database.compact();
      return {
        fiscalPeriod,
        lastChangedAt: book.lastChangedAt,
        bytes: book.database.exportBytes(),
      };
    },
  });

  return {
    db,
    unreadableBooks,
    storageStatus() {
      const statuses = books.map((book) => book.saver.status());
      if (statuses.includes("failed")) return "failed";
      return statuses.includes("saving") ? "saving" : "saved";
    },
    fiscalPeriodIdsNotStored() {
      return books
        .filter((book) => book.saver.status() === "failed")
        .flatMap((book) => [...book.fiscalPeriodIds]);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async flush() {
      const failures: unknown[] = [];
      for (const book of [...books]) {
        try {
          await book.saver.flush();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) throw failures[0];
    },
    lastChangedAt(fiscalPeriodId) {
      return bookOfPeriod(fiscalPeriodId)?.lastChangedAt ?? null;
    },
    exportBook: (fiscalPeriodId) => bookOperations.export(fiscalPeriodId),
    readUnreadableBook: (name) => bookOperations.readUnreadable(name),
    removeUnreadableBook: (name) => bookOperations.removeUnreadable(name),
    inspectBookFile: (bytes, userId) => bookOperations.inspect(bytes, userId),
    importBookFile: (bytes, userId, expectations) =>
      bookOperations.import(bytes, userId, expectations),
    problemOf: bookFileImportProblemOf,
    stoppedImportOf,
    close() {
      for (const book of books.splice(0)) book.close();
      blank.close();
    },
  };
}

const STORAGE_QUOTA_ERROR_NAME = "QuotaExceededError";

function newBookNotStoredError(name: string, cause: unknown): unknown {
  if (cause instanceof AppError) return cause;
  const quotaExceeded =
    cause instanceof Error && cause.name === STORAGE_QUOTA_ERROR_NAME;
  console.error(`[openkk] the new book ${name} could not be stored:`, cause);
  return engineConflictError(
    `the new book ${name} could not be stored: ${cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause)}`,
    quotaExceeded
      ? "ブラウザの空き容量が足りないため、保存できませんでした。空きを作ってから、もう一度やり直してください。"
      : "ブラウザに保存できませんでした。もう一度やり直してください。",
  );
}
