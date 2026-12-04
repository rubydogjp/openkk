import { readLegacyPeriodRows } from "@rubydogjp/openkk-db-shared/memory";
import {
  readStoredBookNamesForLegacyMove,
  splitLegacyBookFilePeriods,
  splitLegacyDatabaseFilePeriods,
  type BookStore,
  type LegacyBookFileSplit,
  type LegacySplitBookFilePeriod,
} from "@rubydogjp/openkk-db-shared/memory";
import { browserPlatformAdapter } from "@rubydogjp/openkk-browser-adapter";
import {
  exportLegacyDatabase,
  legacyBookMovedMarker,
  newInAppBookName,
  type LegacyBookMovedMarker,
} from "@rubydogjp/openkk-browser-adapter/books";
import type {
  LegacyBookChangeSet,
  LegacyBookWatch,
  OpenkkFiscalPeriodLabel,
  OpenkkLegacySetAsideEntry,
  OpenkkLegacySetAsideEntryLine,
  OpenkkLegacySetAsideFiscalPeriod,
  OpenkkLegacyUnmovedFiscalPeriod,
  PlatformKeyValueStorage,
} from "@rubydogjp/openkk-driver";

import { mergeLegacyDuplicatePeriods } from "./legacy-duplicate-periods";
import { fingerprintLegacyBytes } from "./legacy-fingerprint";
import { openkkConfig } from "../openkk-config";

const UNMOVED_FISCAL_PERIODS_KEY = "openkk.legacy-book.unmoved-fiscal-periods";
const MERGED_FISCAL_PERIODS_KEY = "openkk.legacy-book.merged-fiscal-periods";
const SET_ASIDE_FISCAL_PERIODS_KEY =
  "openkk.legacy-book.set-aside-fiscal-periods";
const WATCH_RECORD_KEY = "openkk.legacy-book.watch";

export type LegacyFiscalPeriodsRecord<Item> = {
  read(): Item[];
  write(periods: readonly Item[]): void;
};

export type LegacyBookPeriod = {
  fiscalPeriodId: string;
  label: OpenkkFiscalPeriodLabel;
  fingerprint: string;
  bookLastChangedAt: number;
  bytes: Uint8Array;
  setAside: OpenkkLegacySetAsideFiscalPeriod | null;
};

export type LegacyBookWatchedPeriod = {
  fiscalPeriodId: string;
  label: OpenkkFiscalPeriodLabel;
  fingerprint: string;
  movedLastChangedAt: number | null;
};

export const LEGACY_FINGERPRINT_FORMAT = 1;
const ROWS_THAT_COULD_NOT_BE_READ = "";

export type LegacyBookWatchRecord = {
  fingerprintFormat: number;
  databaseFingerprint: string;
  splitByBuildId: string;
  periods: LegacyBookWatchedPeriod[];
  removed: LegacyBookWatchedPeriod[];
};

export type LegacyBookWatchRecordStore = {
  read(): LegacyBookWatchRecord | null;
  write(record: LegacyBookWatchRecord): void;
};

export type LegacyBookSplit = {
  periods: LegacyBookPeriod[];
  unmovedFiscalPeriods: OpenkkLegacyUnmovedFiscalPeriod[];
  mergedFiscalPeriods: OpenkkFiscalPeriodLabel[];
  fiscalPeriodIdsInLegacyDatabase: string[] | null;
};

export type LegacyBookSplitWithoutFingerprints = Omit<
  LegacyBookSplit,
  "periods"
> & { periods: Array<Omit<LegacyBookPeriod, "fingerprint">> };

export type LegacyBookMove = {
  movedFiscalPeriodIds: string[];
  unmovedFiscalPeriods: OpenkkLegacyUnmovedFiscalPeriod[];
  setAsideFiscalPeriods: OpenkkLegacySetAsideFiscalPeriod[];
  mergedFiscalPeriods: OpenkkFiscalPeriodLabel[];
};

export type LegacyBookDependencies = {
  marker: LegacyBookMovedMarker;
  unmovedFiscalPeriodsRecord: LegacyFiscalPeriodsRecord<OpenkkLegacyUnmovedFiscalPeriod>;
  mergedFiscalPeriodsRecord: LegacyFiscalPeriodsRecord<OpenkkFiscalPeriodLabel>;
  setAsideFiscalPeriodsRecord: LegacyFiscalPeriodsRecord<OpenkkLegacySetAsideFiscalPeriod>;
  watchRecord: LegacyBookWatchRecordStore;
  fingerprintDatabase(bytes: Uint8Array): Promise<string>;
  exportLegacyDatabase(
    onWaitingForAnotherTab: () => void,
  ): Promise<Uint8Array | null>;
  splitIntoPeriods(bytes: Uint8Array): Promise<LegacyBookSplit>;
  storedBookNames(store: BookStore): Promise<Map<string, string>>;
  newBookName(): string;
  buildId: string;
};

export type LegacyBook = LegacyBookWatch & {
  moveInto(
    store: BookStore,
    onWaitingForAnotherTab: () => void,
  ): Promise<LegacyBookMove>;
  mayHoldDataNotMoved(): Promise<boolean>;
  rememberUnmovedFiscalPeriods(
    periods: readonly OpenkkLegacyUnmovedFiscalPeriod[],
  ): void;
  rememberSetAsideFiscalPeriods(
    periods: readonly OpenkkLegacySetAsideFiscalPeriod[],
  ): void;
  rememberMergedFiscalPeriods(
    periods: readonly OpenkkFiscalPeriodLabel[],
  ): void;
};

function watchedPeriods(
  periods: readonly LegacyBookPeriod[],
  movedLastChangedAt: (period: LegacyBookPeriod) => number | null,
): LegacyBookWatchedPeriod[] {
  return periods.map((period) => ({
    fiscalPeriodId: period.fiscalPeriodId,
    label: period.label,
    fingerprint: period.fingerprint,
    movedLastChangedAt: movedLastChangedAt(period),
  }));
}

function writeWatchRecordQuietly(
  store: LegacyBookWatchRecordStore,
  record: LegacyBookWatchRecord,
): void {
  try {
    store.write(record);
  } catch (error) {
    console.error(
      "[openkk] the previous version's data could not be remembered:",
      error,
    );
  }
}

function everyBookWasStoredBeforeTheMarker(
  watchRecord: LegacyBookWatchRecordStore,
): boolean {
  return watchRecord.read() != null;
}

const NOTHING_TO_SPLIT: LegacyBookSplit = {
  periods: [],
  unmovedFiscalPeriods: [],
  mergedFiscalPeriods: [],
  fiscalPeriodIdsInLegacyDatabase: null,
};

function writeFiscalPeriodsRecordQuietly<Item>(
  record: LegacyFiscalPeriodsRecord<Item>,
  fiscalPeriods: Item[],
): void {
  try {
    record.write(fiscalPeriods);
  } catch (error) {
    console.error(
      "[openkk] what happened to the previous version's fiscal periods could not be remembered:",
      error,
    );
  }
}

function rememberSetAsideBeforeMoving(
  record: LegacyFiscalPeriodsRecord<OpenkkLegacySetAsideFiscalPeriod>,
  periods: readonly LegacyBookPeriod[],
): {
  movable: LegacyBookPeriod[];
  setAsideFiscalPeriods: OpenkkLegacySetAsideFiscalPeriod[];
  notRemembered: OpenkkLegacyUnmovedFiscalPeriod[];
} {
  const setAsideFiscalPeriods = periods.flatMap((period) =>
    period.setAside == null ? [] : [period.setAside],
  );
  try {
    record.write(setAsideFiscalPeriods);
    return { movable: [...periods], setAsideFiscalPeriods, notRemembered: [] };
  } catch (error) {
    console.error(
      "[openkk] the entries set aside from the previous version could not be remembered, so their periods are not moved:",
      error,
    );
    return {
      movable: periods.filter((period) => period.setAside == null),
      setAsideFiscalPeriods: [],
      notRemembered: periods
        .filter((period) => period.setAside != null)
        .map((period) => ({
          fiscalPeriodId: period.fiscalPeriodId,
          ...period.label,
        })),
    };
  }
}

export function createLegacyBook(
  dependencies: LegacyBookDependencies,
): LegacyBook {
  return {
    async moveInto(store, onWaitingForAnotherTab) {
      const alreadyMoved = {
        movedFiscalPeriodIds: [],
        unmovedFiscalPeriods: dependencies.unmovedFiscalPeriodsRecord.read(),
        setAsideFiscalPeriods: dependencies.setAsideFiscalPeriodsRecord.read(),
        mergedFiscalPeriods: dependencies.mergedFiscalPeriodsRecord.read(),
      };
      if (await dependencies.marker.isMoved()) return alreadyMoved;
      if (everyBookWasStoredBeforeTheMarker(dependencies.watchRecord)) {
        await dependencies.marker.markMoved();
        return alreadyMoved;
      }
      const bytes = await dependencies.exportLegacyDatabase(
        onWaitingForAnotherTab,
      );
      const {
        periods,
        unmovedFiscalPeriods,
        mergedFiscalPeriods,
        fiscalPeriodIdsInLegacyDatabase,
      } =
        bytes == null
          ? NOTHING_TO_SPLIT
          : await dependencies.splitIntoPeriods(bytes);
      const { movable, setAsideFiscalPeriods, notRemembered } =
        rememberSetAsideBeforeMoving(
          dependencies.setAsideFiscalPeriodsRecord,
          periods,
        );
      const unmovedOrNotRemembered = [
        ...unmovedFiscalPeriods,
        ...notRemembered,
      ];
      const writtenBeforeStop =
        periods.length === 0 && fiscalPeriodIdsInLegacyDatabase == null
          ? new Map<string, string>()
          : await dependencies.storedBookNames(store);
      if (fiscalPeriodIdsInLegacyDatabase != null) {
        for (const [fiscalPeriodId, bookName] of writtenBeforeStop) {
          if (!fiscalPeriodIdsInLegacyDatabase.includes(fiscalPeriodId)) {
            await store.remove(bookName);
          }
        }
      }
      const movedFiscalPeriodIds: string[] = [];
      for (const period of movable) {
        await store.write(
          writtenBeforeStop.get(period.fiscalPeriodId) ??
            dependencies.newBookName(),
          period.bytes,
        );
        movedFiscalPeriodIds.push(period.fiscalPeriodId);
      }
      writeFiscalPeriodsRecordQuietly(
        dependencies.unmovedFiscalPeriodsRecord,
        unmovedOrNotRemembered,
      );
      writeFiscalPeriodsRecordQuietly(
        dependencies.mergedFiscalPeriodsRecord,
        mergedFiscalPeriods,
      );

      if (bytes != null) {
        const moved = new Set(movedFiscalPeriodIds);
        writeWatchRecordQuietly(dependencies.watchRecord, {
          fingerprintFormat: LEGACY_FINGERPRINT_FORMAT,
          removed: [],
          databaseFingerprint: await dependencies.fingerprintDatabase(bytes),
          splitByBuildId: dependencies.buildId,
          periods: watchedPeriods(periods, (period) =>
            moved.has(period.fiscalPeriodId) ? period.bookLastChangedAt : null,
          ),
        });
      }
      await dependencies.marker.markMoved();
      return {
        movedFiscalPeriodIds,
        unmovedFiscalPeriods: unmovedOrNotRemembered,
        setAsideFiscalPeriods,
        mergedFiscalPeriods,
      };
    },
    rememberSetAsideFiscalPeriods(periods) {
      dependencies.setAsideFiscalPeriodsRecord.write([...periods]);
    },
    rememberUnmovedFiscalPeriods(periods) {
      writeFiscalPeriodsRecordQuietly(dependencies.unmovedFiscalPeriodsRecord, [
        ...periods,
      ]);
    },
    rememberMergedFiscalPeriods(periods) {
      writeFiscalPeriodsRecordQuietly(dependencies.mergedFiscalPeriodsRecord, [
        ...periods,
      ]);
    },
    async mayHoldDataNotMoved() {
      if (!(await dependencies.marker.isMoved())) return true;
      return (
        dependencies.unmovedFiscalPeriodsRecord.read().length > 0 ||
        dependencies.setAsideFiscalPeriodsRecord.read().length > 0
      );
    },
    async detectChanges(): Promise<LegacyBookChangeSet | null> {
      if (!(await dependencies.marker.isMoved())) return null;
      const bytes = await dependencies.exportLegacyDatabase(() => {});
      if (bytes == null) return null;
      const databaseFingerprint = await dependencies.fingerprintDatabase(bytes);
      const record = dependencies.watchRecord.read();
      const removedBefore = record?.removed ?? [];
      const sameDatabase = record?.databaseFingerprint === databaseFingerprint;
      const movedOnce = new Set(
        (record?.periods ?? [])
          .filter((period) => period.movedLastChangedAt != null)
          .map((period) => period.fiscalPeriodId),
      );
      const unmovedRecord = dependencies.unmovedFiscalPeriodsRecord.read();
      const wholeDatabaseUnmoved = unmovedRecord.some(
        (period) => period.fiscalPeriodId == null,
      );
      const unmovedIds = new Set(
        unmovedRecord.flatMap((period) =>
          period.fiscalPeriodId == null || movedOnce.has(period.fiscalPeriodId)
            ? []
            : [period.fiscalPeriodId],
        ),
      );
      const readableWhenSplit = new Set(
        (record?.periods ?? []).map((period) => period.fiscalPeriodId),
      );
      const unmovedStayUnreadable =
        record?.splitByBuildId === dependencies.buildId &&
        [...unmovedIds].every((id) => !readableWhenSplit.has(id));
      if (
        sameDatabase &&
        record?.fingerprintFormat === LEGACY_FINGERPRINT_FORMAT &&
        ((unmovedIds.size === 0 && !wholeDatabaseUnmoved) ||
          unmovedStayUnreadable)
      ) {
        return toldOfRemovalsOnly(removedBefore);
      }
      const { periods, fiscalPeriodIdsInLegacyDatabase, unmovedFiscalPeriods } =
        await dependencies.splitIntoPeriods(bytes);
      let unmovedRewritten: OpenkkLegacyUnmovedFiscalPeriod[] | null = null;
      if (wholeDatabaseUnmoved && fiscalPeriodIdsInLegacyDatabase != null) {
        const listedNow = [
          ...periods.map((period) => ({
            fiscalPeriodId: period.fiscalPeriodId,
            ...period.label,
          })),
          ...unmovedFiscalPeriods,
        ];
        unmovedRewritten = [
          ...unmovedRecord.filter((period) => period.fiscalPeriodId != null),
          ...listedNow,
        ];
        writeFiscalPeriodsRecordQuietly(
          dependencies.unmovedFiscalPeriodsRecord,
          unmovedRewritten,
        );
        for (const period of listedNow) {
          if (period.fiscalPeriodId != null)
            unmovedIds.add(period.fiscalPeriodId);
        }
      }
      const readable = new Set(periods.map((period) => period.fiscalPeriodId));
      const isGoneFromLegacyDatabase = (fiscalPeriodId: string) =>
        fiscalPeriodIdsInLegacyDatabase != null &&
        !fiscalPeriodIdsInLegacyDatabase.includes(fiscalPeriodId);
      const stillRemoved = removedBefore.filter(
        (period) => !readable.has(period.fiscalPeriodId),
      );
      const known = new Map(
        (record?.periods ?? []).map((period) => [
          period.fiscalPeriodId,
          period,
        ]),
      );
      const recordWith = (
        movedLastChangedAt: ReadonlyMap<string, number>,
        removed: LegacyBookWatchedPeriod[],
      ): LegacyBookWatchRecord => ({
        fingerprintFormat: LEGACY_FINGERPRINT_FORMAT,
        databaseFingerprint,
        splitByBuildId: dependencies.buildId,
        periods: watchedPeriods(
          periods,
          (period) =>
            movedLastChangedAt.get(period.fiscalPeriodId) ??
            known.get(period.fiscalPeriodId)?.movedLastChangedAt ??
            null,
        ),
        removed,
      });
      const readableAgain = periods.filter((period) =>
        unmovedIds.has(period.fiscalPeriodId),
      );
      if ((record == null || sameDatabase) && readableAgain.length === 0) {
        writeWatchRecordQuietly(
          dependencies.watchRecord,
          recordWith(new Map(), stillRemoved),
        );
        return toldOfRemovalsOnly(stillRemoved);
      }
      const changed =
        record == null || sameDatabase
          ? readableAgain
          : periods.filter(
              (period) =>
                unmovedIds.has(period.fiscalPeriodId) ||
                known.get(period.fiscalPeriodId)?.fingerprint !==
                  period.fingerprint,
            );
      const removed = [
        ...stillRemoved,
        ...(record?.periods ?? []).filter(
          (period) =>
            isGoneFromLegacyDatabase(period.fiscalPeriodId) &&
            !unmovedIds.has(period.fiscalPeriodId) &&
            !stillRemoved.some(
              (told) => told.fiscalPeriodId === period.fiscalPeriodId,
            ),
        ),
      ];
      if (changed.length === 0) {
        writeWatchRecordQuietly(
          dependencies.watchRecord,
          recordWith(new Map(), removed),
        );
        return toldOfRemovalsOnly(removed);
      }
      return {
        unmovedFiscalPeriods: unmovedRewritten,
        changed: changed.map((period) => ({
          fiscalPeriodId: period.fiscalPeriodId,
          label: period.label,
          bytes: period.bytes,
          movedLastChangedAt:
            known.get(period.fiscalPeriodId)?.movedLastChangedAt ?? null,
          setAside: period.setAside,
        })),
        removed: removed.map((period) => period.label),
        accept(movedLastChangedAt) {
          const notMoved = changed.filter(
            (period) => !movedLastChangedAt.has(period.fiscalPeriodId),
          );
          if (notMoved.length === 0) {
            dependencies.watchRecord.write(
              recordWith(movedLastChangedAt, removed),
            );
            return;
          }
          const stillChanged = new Set(
            notMoved.map((period) => period.fiscalPeriodId),
          );
          const accepted = recordWith(
            movedLastChangedAt,
            removed,
          ).periods.filter(
            (period) => !stillChanged.has(period.fiscalPeriodId),
          );
          dependencies.watchRecord.write({
            fingerprintFormat: LEGACY_FINGERPRINT_FORMAT,
            databaseFingerprint:
              record?.databaseFingerprint ?? databaseFingerprint,
            splitByBuildId: dependencies.buildId,
            periods: [
              ...accepted,
              ...notMoved.flatMap((period) => {
                const previous = known.get(period.fiscalPeriodId);
                if (previous != null) return [previous];
                return unmovedIds.has(period.fiscalPeriodId)
                  ? watchedPeriods([period], () => null)
                  : [];
              }),
            ],
            removed,
          });
        },
      };
    },
  };
}

function toldOfRemovalsOnly(
  removed: readonly LegacyBookWatchedPeriod[],
): LegacyBookChangeSet | null {
  if (removed.length === 0) return null;
  return {
    changed: [],
    removed: removed.map((period) => period.label),
    unmovedFiscalPeriods: null,
    accept() {},
  };
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function parseStoredList<Item>(
  stored: string | null,
  itemOf: (item: Record<string, unknown>) => Item | null,
): Item[] {
  if (stored == null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null,
    )
    .map(itemOf)
    .filter((item) => item != null);
}

function storedLabelOf(item: Record<string, unknown>): OpenkkFiscalPeriodLabel {
  return {
    name: textOrNull(item.name),
    startDate: textOrNull(item.startDate),
    endDate: textOrNull(item.endDate),
  };
}

function storedUnmovedPeriodOf(
  item: Record<string, unknown>,
): OpenkkLegacyUnmovedFiscalPeriod {
  return {
    fiscalPeriodId: textOrNull(item.fiscalPeriodId),
    ...storedLabelOf(item),
  };
}

function createLegacyFiscalPeriodsRecord<Item>(
  storage: PlatformKeyValueStorage,
  key: string,
  listName: string,
  itemOf: (item: Record<string, unknown>) => Item | null,
): LegacyFiscalPeriodsRecord<Item> {
  return {
    read: () => parseStoredList(storage.getItem(key), itemOf),
    write(periods) {
      const stored = periods.length === 0 ? null : JSON.stringify(periods);
      if (stored == null) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, stored);
      }
      if (storage.getItem(key) !== stored) {
        throw new Error(`the list of ${listName} was not stored`);
      }
    },
  };
}

function parseWatchedPeriod(value: unknown): LegacyBookWatchedPeriod | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  const label =
    typeof item.label === "object" && item.label !== null
      ? (item.label as Record<string, unknown>)
      : null;
  const movedLastChangedAt = item.movedLastChangedAt;
  if (
    typeof item.fiscalPeriodId !== "string" ||
    typeof item.fingerprint !== "string" ||
    label == null ||
    (movedLastChangedAt !== null &&
      !(
        typeof movedLastChangedAt === "number" &&
        Number.isSafeInteger(movedLastChangedAt)
      ))
  ) {
    return null;
  }
  return {
    fiscalPeriodId: item.fiscalPeriodId,
    fingerprint: item.fingerprint,
    label: {
      name: textOrNull(label.name),
      startDate: textOrNull(label.startDate),
      endDate: textOrNull(label.endDate),
    },
    movedLastChangedAt,
  };
}

function parseWatchRecord(stored: string | null): LegacyBookWatchRecord | null {
  if (stored == null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const {
    fingerprintFormat,
    databaseFingerprint,
    splitByBuildId,
    periods,
    removed,
  } = parsed as Record<string, unknown>;
  if (
    typeof fingerprintFormat !== "number" ||
    typeof databaseFingerprint !== "string" ||
    typeof splitByBuildId !== "string" ||
    !Array.isArray(periods) ||
    !Array.isArray(removed)
  ) {
    return null;
  }
  const watched = periods.map(parseWatchedPeriod);
  const watchedRemoved = removed.map(parseWatchedPeriod);
  if ([...watched, ...watchedRemoved].some((period) => period == null)) {
    return null;
  }
  return {
    fingerprintFormat,
    databaseFingerprint,
    splitByBuildId,
    periods: watched.filter((period) => period != null),
    removed: watchedRemoved.filter((period) => period != null),
  };
}

export function createLegacyBookWatchRecordStore(
  storage: PlatformKeyValueStorage,
): LegacyBookWatchRecordStore {
  return {
    read: () => parseWatchRecord(storage.getItem(WATCH_RECORD_KEY)),
    write(record) {
      const stored = JSON.stringify(record);
      storage.setItem(WATCH_RECORD_KEY, stored);
      if (storage.getItem(WATCH_RECORD_KEY) !== stored) {
        throw new Error("the previous version's data was not remembered");
      }
    },
  };
}

export function createLegacyUnmovedFiscalPeriodsRecord(
  storage: PlatformKeyValueStorage,
): LegacyFiscalPeriodsRecord<OpenkkLegacyUnmovedFiscalPeriod> {
  return createLegacyFiscalPeriodsRecord(
    storage,
    UNMOVED_FISCAL_PERIODS_KEY,
    "fiscal periods that could not be moved",
    storedUnmovedPeriodOf,
  );
}

function storedSetAsideLineOf(
  value: unknown,
): OpenkkLegacySetAsideEntryLine | null {
  if (typeof value !== "object" || value === null) return null;
  const line = value as Record<string, unknown>;
  if (
    (line.side !== "debit" && line.side !== "credit") ||
    typeof line.bookAccountId !== "string" ||
    typeof line.amount !== "number" ||
    typeof line.partnerName !== "string" ||
    typeof line.taxCategoryId !== "string" ||
    typeof line.businessCategoryId !== "string"
  ) {
    return null;
  }
  return {
    side: line.side,
    bookAccountId: line.bookAccountId,
    amount: line.amount,
    partnerName: line.partnerName,
    taxCategoryId: line.taxCategoryId,
    businessCategoryId: line.businessCategoryId,
  };
}

function storedSetAsideEntryOf(
  value: unknown,
): OpenkkLegacySetAsideEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.date !== "string" ||
    typeof entry.description !== "string" ||
    typeof entry.businessRate !== "number" ||
    !Array.isArray(entry.lines)
  ) {
    return null;
  }
  const lines = entry.lines.map(storedSetAsideLineOf);
  if (lines.some((line) => line == null)) return null;
  return {
    date: entry.date,
    description: entry.description,
    localId: textOrNull(entry.localId),
    businessRate: entry.businessRate,
    lines: lines.filter((line) => line != null),
  };
}

function storedSetAsidePeriodOf(
  item: Record<string, unknown>,
): OpenkkLegacySetAsideFiscalPeriod | null {
  const fiscalPeriodId = textOrNull(item.fiscalPeriodId);
  const name = textOrNull(item.name);
  if (
    fiscalPeriodId == null ||
    name == null ||
    !Array.isArray(item.entries) ||
    typeof item.fixedAssetCount !== "number"
  ) {
    return null;
  }
  const entries = item.entries.map(storedSetAsideEntryOf);
  if (entries.some((entry) => entry == null)) return null;
  return {
    fiscalPeriodId,
    name,
    entries: entries.filter((entry) => entry != null),
    fixedAssetCount: item.fixedAssetCount,
    noticeClosed: item.noticeClosed === true,
  };
}

function setAsideEntryOf(entry: {
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: ReadonlyArray<OpenkkLegacySetAsideEntryLine>;
}): OpenkkLegacySetAsideEntry {
  return {
    date: entry.date,
    description: entry.description,
    localId: textOrNull(entry.localId),
    businessRate: entry.businessRate,
    lines: entry.lines.map((line) => ({
      side: line.side,
      bookAccountId: line.bookAccountId,
      amount: line.amount,
      partnerName: line.partnerName,
      taxCategoryId: line.taxCategoryId,
      businessCategoryId: line.businessCategoryId,
    })),
  };
}

export function createLegacySetAsideFiscalPeriodsRecord(
  storage: PlatformKeyValueStorage,
): LegacyFiscalPeriodsRecord<OpenkkLegacySetAsideFiscalPeriod> {
  return createLegacyFiscalPeriodsRecord(
    storage,
    SET_ASIDE_FISCAL_PERIODS_KEY,
    "entries set aside from fiscal periods of the previous version",
    storedSetAsidePeriodOf,
  );
}

export function createLegacyMergedFiscalPeriodsRecord(
  storage: PlatformKeyValueStorage,
): LegacyFiscalPeriodsRecord<OpenkkFiscalPeriodLabel> {
  return createLegacyFiscalPeriodsRecord(
    storage,
    MERGED_FISCAL_PERIODS_KEY,
    "fiscal periods merged into another of the same dates",
    storedLabelOf,
  );
}

function fiscalPeriodLabel(period: {
  name: string | null;
  startDate: string | null;
  endDate: string | null;
}): OpenkkFiscalPeriodLabel {
  return {
    name: period.name,
    startDate: period.startDate,
    endDate: period.endDate,
  };
}

function overlaps(
  left: { startDate: string; endDate: string },
  right: { startDate: string; endDate: string },
): boolean {
  return left.startDate <= right.endDate && right.startDate <= left.endDate;
}

type PeriodsInTheWay = (
  periods: readonly LegacySplitBookFilePeriod[],
) => LegacySplitBookFilePeriod[];

const periodsOfAnotherUserOverAnother: PeriodsInTheWay = (periods) =>
  periods.filter(
    (period) =>
      period.movedFromUserId != null &&
      periods.some(
        (other) =>
          other !== period && overlaps(other.fiscalPeriod, period.fiscalPeriod),
      ),
  );

const ACTIVE_ARCHIVE_STATUS = "active";

const periodsThatCannotStandBesideAnother: PeriodsInTheWay = (periods) => {
  const inTheWay = periodsOfAnotherUserOverAnother(periods);
  const taken: LegacySplitBookFilePeriod[] = [];
  for (const period of periods) {
    if (inTheWay.includes(period)) continue;
    const overlapsOneTakenBefore =
      period.fiscalPeriod.archiveStatus === ACTIVE_ARCHIVE_STATUS &&
      taken.some(
        (other) =>
          other.fiscalPeriod.archiveStatus === ACTIVE_ARCHIVE_STATUS &&
          overlaps(other.fiscalPeriod, period.fiscalPeriod),
      );
    (overlapsOneTakenBefore ? inTheWay : taken).push(period);
  }
  return inTheWay;
};

export async function splitLegacyDatabaseIntoPeriods(
  bytes: Uint8Array,
  ownerUserId: string,
): Promise<LegacyBookSplit> {
  const split = legacyBookSplitOf(
    await splitLegacyBookFilePeriods(bytes, ownerUserId),
    periodsOfAnotherUserOverAnother,
  );
  const storedRows =
    split.periods.length === 0 ? new Map() : await readLegacyPeriodRows(bytes);
  const periods: LegacyBookPeriod[] = [];
  for (const period of split.periods) {
    periods.push({
      ...period,
      fingerprint: await fingerprintLegacyBytes(
        new TextEncoder().encode(
          storedRows.get(period.fiscalPeriodId) ?? ROWS_THAT_COULD_NOT_BE_READ,
        ),
      ),
    });
  }
  return { ...split, periods };
}

export async function splitLegacyDatabaseFile(
  bytes: Uint8Array,
  ownerUserId: string,
): Promise<LegacyBookSplitWithoutFingerprints | null> {
  const split = await splitLegacyDatabaseFilePeriods(bytes, ownerUserId);
  return split == null
    ? null
    : legacyBookSplitOf(split, periodsThatCannotStandBesideAnother);
}

function legacyBookSplitOf(
  { periods, unreadable }: LegacyBookFileSplit,
  periodsInTheWay: PeriodsInTheWay,
): LegacyBookSplitWithoutFingerprints {
  const unreadableIds = unreadable.map((period) => period.fiscalPeriodId);
  const { kept: keptWithNothingSetAside, merged } = mergeLegacyDuplicatePeriods(
    periods.filter((period) => period.setAside == null),
  );
  const keptIds = new Set(
    keptWithNothingSetAside.map((period) => period.fiscalPeriod.id),
  );
  const keptOfEveryUser = periods.filter(
    (period) => period.setAside != null || keptIds.has(period.fiscalPeriod.id),
  );
  const inTheWay = periodsInTheWay(keptOfEveryUser);
  const kept = keptOfEveryUser.filter((period) => !inTheWay.includes(period));
  return {
    periods: kept.map((period) => ({
      fiscalPeriodId: period.fiscalPeriod.id,
      label: fiscalPeriodLabel(period.fiscalPeriod),
      bookLastChangedAt: period.bookLastChangedAt,
      bytes: period.bytes,
      setAside:
        period.setAside == null
          ? null
          : {
              fiscalPeriodId: period.fiscalPeriod.id,
              name: period.fiscalPeriod.name,
              entries: period.setAside.entries.map(setAsideEntryOf),
              fixedAssetCount: period.setAside.fixedAssetCount,
              noticeClosed: false,
            },
    })),
    fiscalPeriodIdsInLegacyDatabase: unreadableIds.every((id) => id != null)
      ? [...periods.map((period) => period.fiscalPeriod.id), ...unreadableIds]
      : null,
    unmovedFiscalPeriods: [
      ...unreadable.map((period) => ({
        fiscalPeriodId: period.fiscalPeriodId,
        ...fiscalPeriodLabel(period),
      })),
      ...inTheWay.map((period) => ({
        fiscalPeriodId: period.fiscalPeriod.id,
        ...fiscalPeriodLabel(period.fiscalPeriod),
      })),
    ],
    mergedFiscalPeriods: merged.map((period) =>
      fiscalPeriodLabel(period.fiscalPeriod),
    ),
  };
}

export const legacyBook = createLegacyBook({
  marker: legacyBookMovedMarker,
  unmovedFiscalPeriodsRecord: createLegacyUnmovedFiscalPeriodsRecord(
    browserPlatformAdapter.storage,
  ),
  mergedFiscalPeriodsRecord: createLegacyMergedFiscalPeriodsRecord(
    browserPlatformAdapter.storage,
  ),
  setAsideFiscalPeriodsRecord: createLegacySetAsideFiscalPeriodsRecord(
    browserPlatformAdapter.storage,
  ),
  watchRecord: createLegacyBookWatchRecordStore(browserPlatformAdapter.storage),
  fingerprintDatabase: fingerprintLegacyBytes,
  exportLegacyDatabase,
  splitIntoPeriods: (bytes) =>
    splitLegacyDatabaseIntoPeriods(bytes, openkkConfig.embeddedUser.id),
  storedBookNames: readStoredBookNamesForLegacyMove,
  newBookName: newInAppBookName,
  buildId: process.env.NEXT_PUBLIC_BUILD_ID ?? "",
});
