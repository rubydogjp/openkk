import { buildFiscalPeriodBookFilename } from "../../domain/index.js";
import type {
  OpenkkFiscalPeriodLabel,
  OpenkkInAppBookInFile,
  OpenkkInAppBooksPort,
  PlatformPort,
} from "../../ports/index.js";
import {
  OpenkkBookFileError,
  OpenkkBookImportStoppedError,
  type OpenkkBookFiles,
  type OpenkkBookFileState,
  type OpenkkBookImportItem,
  type OpenkkBookSaveTracking,
  type OpenkkLegacySetAsideFiscalPeriod,
  type OpenkkLegacyUnmovedFiscalPeriod,
  type OpenkkUnreadableBook,
  type OpenkkUnreadableBookKind,
  unreadableBookFileName,
  refuseBackupLargerThanABook,
} from "./book-files.js";

import {
  BLOCKED_IMPORT_PLAN_APPLIED,
  bookFileError,
  expectationOf,
  isBlockedImportItem,
} from "./book-import.js";
import { notifyListeners } from "../shared/observable-state.js";
import { bookImportCase } from "./import-case.js";
import {
  createLegacyBookTracking,
  type LegacyBookWatch,
  type LegacyDatabaseFileSplit,
} from "./legacy/legacy-book-tracking.js";
import {
  createLegacyBookMovedRecords,
  recordWhenLegacyPeriodsWereMoved,
} from "./legacy/legacy-moved-records.js";
import {
  BOOK_SAVE_REMINDER_INTERVAL_MS,
  createBookSaveRecords,
} from "./save-records.js";

function bookFileNameOf(fiscalPeriodName: string): string {
  return buildFiscalPeriodBookFilename({ name: fiscalPeriodName });
}

export type InAppBookFilesOptions = {
  books: OpenkkInAppBooksPort;
  platform: Pick<PlatformPort, "files" | "storage">;
  legacyUnmovedFiscalPeriods: readonly OpenkkLegacyUnmovedFiscalPeriod[];
  rememberLegacyUnmovedFiscalPeriods:
    ((periods: readonly OpenkkLegacyUnmovedFiscalPeriod[]) => void) | null;
  legacySetAsideFiscalPeriods: readonly OpenkkLegacySetAsideFiscalPeriod[];
  rememberLegacySetAsideFiscalPeriods:
    ((periods: readonly OpenkkLegacySetAsideFiscalPeriod[]) => void) | null;
  legacyMergedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[];
  rememberLegacyMergedFiscalPeriods:
    ((periods: readonly OpenkkFiscalPeriodLabel[]) => void) | null;
  splitLegacyDatabaseFile:
    ((bytes: Uint8Array) => Promise<LegacyDatabaseFileSplit | null>) | null;
  legacyMovedFiscalPeriodIds: readonly string[];
  saveLegacyDatabaseFile:
    ((onWaitingForAnotherTab: () => void) => Promise<boolean>) | null;
  legacyBookWatch: LegacyBookWatch | null;
  userId: string;
  now(): number;
};

export type InAppBookFiles = OpenkkBookFiles & {
  readonly saveTracking: OpenkkBookSaveTracking;
  forgetFiscalPeriod(fiscalPeriodId: string): void;
};

function sameState(left: OpenkkBookFileState, right: OpenkkBookFileState) {
  return (
    left.fileName === right.fileName &&
    left.hasUnsavedChanges === right.hasUnsavedChanges &&
    left.lastSavedAt === right.lastSavedAt &&
    left.lastSavedByDownload === right.lastSavedByDownload &&
    left.reminderDue === right.reminderDue
  );
}

const PURGED_ARCHIVE_STATUS = "purged";
const UNREADABLE_BOOK_FILE_NAME = "読めない帳簿";
function unreadableBookKind(book: {
  replaceable: boolean;
  olderCopyOf: string | null;
}): OpenkkUnreadableBookKind {
  if (!book.replaceable) return "incompatible";
  return book.olderCopyOf == null ? "broken" : "olderCopy";
}

export function createInAppBookFiles(
  options: InAppBookFilesOptions,
): InAppBookFiles {
  const { books } = options;
  const records = createBookSaveRecords(options.platform.storage);
  const legacyMovedRecords = createLegacyBookMovedRecords(
    options.platform.storage,
  );
  const listeners = new Set<() => void>();
  const states = new Map<string, OpenkkBookFileState>();

  const notify = () => notifyListeners(listeners);

  books.subscribe(notify);
  const rememberWhenLegacyPeriodsWereMoved = (
    fiscalPeriodIds: readonly string[],
  ) =>
    recordWhenLegacyPeriodsWereMoved({
      movedRecords: legacyMovedRecords,
      fiscalPeriodIds,
      lastChangedAt: (fiscalPeriodId) => books.lastChangedAt(fiscalPeriodId),
      hasSaveRecord: (fiscalPeriodId) => records.read(fiscalPeriodId) != null,
      now: options.now(),
    });
  rememberWhenLegacyPeriodsWereMoved(options.legacyMovedFiscalPeriodIds);
  const { planLegacyDatabaseFileImport, ...legacy } = createLegacyBookTracking({
    books,
    userId: options.userId,
    unmovedFiscalPeriods: options.legacyUnmovedFiscalPeriods,
    rememberUnmovedFiscalPeriods: options.rememberLegacyUnmovedFiscalPeriods,
    setAsideFiscalPeriods: options.legacySetAsideFiscalPeriods,
    rememberSetAsideFiscalPeriods: options.rememberLegacySetAsideFiscalPeriods,
    mergedFiscalPeriods: options.legacyMergedFiscalPeriods,
    rememberMergedFiscalPeriods: options.rememberLegacyMergedFiscalPeriods,
    saveDatabaseFile: options.saveLegacyDatabaseFile,
    watch: options.legacyBookWatch,
    notify,
  });

  function itemOf(period: OpenkkInAppBookInFile): OpenkkBookImportItem {
    const { relation } = period;
    if (
      relation.kind === "unreadable_book" ||
      relation.kind === "overlapping_unreadable_book"
    ) {
      return {
        fiscalPeriodId: period.fiscalPeriod.id,
        fiscalPeriodName: period.fiscalPeriod.name,
        case: bookImportCase(period, null),
        existingFiscalPeriodId: null,
        existingFiscalPeriodName: relation.existing.name,
      };
    }
    const existing =
      relation.kind === "same_period" || relation.kind === "same_dates"
        ? relation.existing
        : relation.kind === "overlapping"
          ? (relation.existing[0] ?? null)
          : null;
    return {
      fiscalPeriodId: period.fiscalPeriod.id,
      fiscalPeriodName: period.fiscalPeriod.name,
      case: bookImportCase(
        period,
        relation.kind === "same_period"
          ? (records.read(relation.existing.id)?.lastChangedAt ?? null)
          : null,
      ),
      existingFiscalPeriodId: existing?.id ?? null,
      existingFiscalPeriodName: existing?.name ?? null,
    };
  }

  const saveTracking: OpenkkBookSaveTracking = {
    getUnreadableBooks: () =>
      books.unreadableBooks.map((book): OpenkkUnreadableBook => ({
        key: book.storedName,
        fiscalPeriod: book.fiscalPeriod,
        kind: unreadableBookKind(book),
      })),
    async saveUnreadableBookFile(key) {
      const book = books.unreadableBooks.find(
        (candidate) => candidate.storedName === key,
      );
      const bytes = await books.readUnreadableBook(key);
      if (book == null || bytes == null) {
        throw new OpenkkBookFileError("books_changed");
      }
      const name = book.fiscalPeriod.name ?? UNREADABLE_BOOK_FILE_NAME;
      return options.platform.files.saveBookFile(
        bytes,
        bookFileNameOf(unreadableBookFileName(name, unreadableBookKind(book))),
      );
    },
    async removeUnreadableBook(key) {
      await books.removeUnreadableBook(key);
      notify();
    },
    ...legacy,
    getStorageStatus: () => books.storageStatus(),
    getFiscalPeriodIdsNotStored: () => books.fiscalPeriodIdsNotStored(),
    getState(fiscalPeriod) {
      const fiscalPeriodId = fiscalPeriod.id;
      const lastChangedAt = books.lastChangedAt(fiscalPeriodId);
      if (lastChangedAt == null) return null;
      const now = options.now();
      const stored = records.read(fiscalPeriodId);
      const record =
        stored != null && stored.savedAt > now
          ? { ...stored, savedAt: now }
          : stored;
      if (record !== stored && record != null) {
        records.write(fiscalPeriodId, record);
      }
      const hasUnsavedChanges =
        fiscalPeriod.archiveStatus !== PURGED_ARCHIVE_STATUS &&
        (record == null || record.lastChangedAt !== lastChangedAt);
      const next: OpenkkBookFileState = {
        fileName: bookFileNameOf(fiscalPeriod.name),
        hasUnsavedChanges,
        lastSavedAt: record?.savedAt ?? null,
        lastSavedByDownload: record?.byDownload ?? false,
        reminderDue:
          hasUnsavedChanges &&
          now -
            (record?.savedAt ??
              legacyMovedRecords.read(fiscalPeriodId) ??
              Date.parse(fiscalPeriod.createdAt)) >=
            BOOK_SAVE_REMINDER_INTERVAL_MS,
      };
      const previous = states.get(fiscalPeriodId);
      if (previous != null && sameState(previous, next)) return previous;
      states.set(fiscalPeriodId, next);
      return next;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async retryStorage() {
      await books.flush();
    },
  };

  return {
    saveTracking,
    reloadsAppAfterImport: true,
    fileNameOf: bookFileNameOf,
    async save(fiscalPeriodId) {
      const exported = await books.exportBook(fiscalPeriodId);
      if (exported == null) {
        throw new Error(`fiscal period has no book: ${fiscalPeriodId}`);
      }
      refuseBackupLargerThanABook(exported.bytes);
      const result = await options.platform.files.saveBookFile(
        exported.bytes,
        bookFileNameOf(exported.fiscalPeriod.name),
      );
      if (result === "cancelled") return "cancelled";
      records.write(fiscalPeriodId, {
        savedAt: options.now(),
        lastChangedAt: exported.lastChangedAt,
        byDownload: result === "downloaded",
      });
      notify();
      return result;
    },
    async inspect(bytes) {
      let legacySplit: LegacyDatabaseFileSplit | null;
      try {
        legacySplit = (await options.splitLegacyDatabaseFile?.(bytes)) ?? null;
      } catch (error) {
        throw bookFileError(books, error);
      }
      if (legacySplit != null) {
        return planLegacyDatabaseFileImport({
          split: legacySplit,
          itemOf,
          rememberWhenMoved: rememberWhenLegacyPeriodsWereMoved,
        });
      }
      let inspected: OpenkkInAppBookInFile[];
      try {
        inspected = await books.inspectBookFile(bytes, options.userId);
      } catch (error) {
        throw bookFileError(books, error);
      }
      if (inspected.length === 0) {
        throw new OpenkkBookFileError("no_fiscal_period");
      }
      const items = inspected.map(itemOf);
      return {
        items,
        async apply() {
          if (items.some(isBlockedImportItem)) {
            throw new Error(BLOCKED_IMPORT_PLAN_APPLIED);
          }
          const incoming = inspected.filter(
            (_, index) => items[index]!.case !== "same",
          );
          if (incoming.length === 0) {
            return { fiscalPeriodIds: [], allBooksStored: true };
          }
          const lastChangedBefore = new Map(
            incoming.map(({ fiscalPeriod }) => [
              fiscalPeriod.id,
              books.lastChangedAt(fiscalPeriod.id),
            ]),
          );
          const rememberWhatTheFileHolds = () => {
            const savedAt = options.now();
            for (const [fiscalPeriodId, before] of lastChangedBefore) {
              const lastChangedAt = books.lastChangedAt(fiscalPeriodId);
              if (lastChangedAt == null || lastChangedAt === before) continue;
              records.write(fiscalPeriodId, {
                savedAt,
                lastChangedAt,
                byDownload: false,
              });
            }
          };
          let imported;
          try {
            imported = await books.importBookFile(
              bytes,
              options.userId,
              incoming.map(expectationOf),
            );
          } catch (error) {
            rememberWhatTheFileHolds();
            notify();
            const stopped = books.stoppedImportOf(error);
            if (stopped == null) throw bookFileError(books, error);
            const stoppedAt = incoming.find(
              ({ fiscalPeriod }) =>
                !stopped.fiscalPeriodIdsTakenIn.includes(fiscalPeriod.id),
            );
            if (stoppedAt == null) {
              throw bookFileError(books, stopped.failure);
            }
            throw new OpenkkBookImportStoppedError(
              stopped.fiscalPeriodIdsTakenIn.length,
              incoming.length,
              stoppedAt.fiscalPeriod.name,
              bookFileError(books, stopped.failure),
            );
          }
          rememberWhatTheFileHolds();
          const allBooksStored = await books.flush().then(
            () => true,
            () => false,
          );
          notify();
          return {
            fiscalPeriodIds: imported.map((fiscalPeriod) => fiscalPeriod.id),
            allBooksStored,
          };
        },
      };
    },
    forgetFiscalPeriod(fiscalPeriodId) {
      saveTracking.forgetLegacySetAsideFiscalPeriod(fiscalPeriodId);
      records.forget(fiscalPeriodId);
      legacyMovedRecords.forget(fiscalPeriodId);
      states.delete(fiscalPeriodId);
    },
  };
}
