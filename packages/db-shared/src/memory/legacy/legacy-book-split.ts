import { withoutClosingGeneratedEntriesBeforeClosing } from "@rubydogjp/openkk-engine";
import {
  assertBookFileSize,
  openMemoryBook,
  readStoredFiscalPeriods,
  rebuildBookFileBytes,
  type BookPeriodRecords,
  type MemoryBook,
} from "../memory-book.js";
import {
  bookFileWithSoundIndexes,
  isBookContentError,
} from "../book-database.js";
import {
  letTheBrowserBreathe,
  MAX_FISCAL_PERIODS_IN_A_BOOK_FILE,
  type BookFilePeriod,
} from "../book-file.js";
import { BookFileFormatError } from "../../sql/book-file-checks.js";
import { inspectLegacyDatabaseFile } from "./legacy-period-rows.js";
import type { LegacySetAside } from "./legacy-set-aside.js";

export type LegacyUnreadableBookFilePeriod = {
  fiscalPeriodId: string | null;
  name: string | null;
  startDate: string | null;
  endDate: string | null;
  error: unknown;
};

export type LegacySplitBookFilePeriod = BookFilePeriod & {
  bookLastChangedAt: number;
  setAside: LegacySetAside | null;
  movedFromUserId: string | null;
};

export type LegacyBookFileSplit = {
  periods: LegacySplitBookFilePeriod[];
  unreadable: LegacyUnreadableBookFilePeriod[];
};

function legacySplitMismatchError(fiscalPeriodId: string): BookFileFormatError {
  return new BookFileFormatError(
    "invalid_content",
    `the split book does not match its source: ${fiscalPeriodId}`,
  );
}

async function readBookPeriodRecords(
  database: MemoryBook,
  fiscalPeriodId: string,
): Promise<BookPeriodRecords | null> {
  const fiscalPeriod = await database.db.fiscalPeriods.getById(fiscalPeriodId);
  if (fiscalPeriod == null) return null;
  return {
    fiscalPeriod,
    entries: await database.db.entries.getAll(fiscalPeriodId),
    fixedAssets: await database.db.fixedAssets.getAll(fiscalPeriodId),
  };
}

function sameContent(left: BookPeriodRecords, right: BookPeriodRecords | null) {
  return right != null && JSON.stringify(left) === JSON.stringify(right);
}

async function keepOnlyPeriod(
  bytes: Uint8Array,
  fiscalPeriodId: string,
  otherIds: readonly string[],
  expected: BookPeriodRecords,
  lastChangedAt: number | null,
): Promise<{ bytes: Uint8Array; lastChangedAt: number }> {
  const copy = await openMemoryBook(bytes);
  try {
    for (const otherId of otherIds) {
      await copy.db.fiscalPeriods.remove(otherId);
    }
    copy.compact();
    if (lastChangedAt != null) copy.restoreLastChangedAt(lastChangedAt);
    const kept = copy.listFiscalPeriodIds();
    if (
      kept.length !== 1 ||
      kept[0] !== fiscalPeriodId ||
      !sameContent(expected, await readBookPeriodRecords(copy, fiscalPeriodId))
    ) {
      throw legacySplitMismatchError(fiscalPeriodId);
    }
    return { bytes: copy.exportBytes(), lastChangedAt: copy.lastChangedAt() };
  } finally {
    copy.close();
  }
}

async function rebuildPeriod(
  content: BookPeriodRecords,
  lastChangedAt: number | null,
): Promise<{ bytes: Uint8Array; lastChangedAt: number }> {
  const bytes = await rebuildBookFileBytes(content, lastChangedAt);
  const rebuilt = await openMemoryBook(bytes);
  try {
    return { bytes, lastChangedAt: rebuilt.lastChangedAt() };
  } finally {
    rebuilt.close();
  }
}

async function keepOnlyPeriodOrRebuild(
  bytes: Uint8Array,
  fiscalPeriodId: string,
  otherIds: readonly string[],
  content: BookPeriodRecords,
  lastChangedAt: number | null,
): Promise<{ bytes: Uint8Array; lastChangedAt: number }> {
  try {
    return await keepOnlyPeriod(
      bytes,
      fiscalPeriodId,
      otherIds,
      content,
      lastChangedAt,
    );
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    console.error(
      `[openkk] fiscal period ${fiscalPeriodId} could not be cut out of the book, so it is rebuilt from its records:`,
      error,
    );
    return rebuildPeriod(content, lastChangedAt);
  }
}

function ownedBy(
  records: BookPeriodRecords,
  userId: string,
): BookPeriodRecords {
  return {
    fiscalPeriod: { ...records.fiscalPeriod, userId },
    entries: records.entries.map((entry) => ({ ...entry, userId })),
    fixedAssets: records.fixedAssets.map((asset) => ({ ...asset, userId })),
  };
}

async function splitOutPeriod(
  source: MemoryBook,
  bytes: Uint8Array,
  ids: readonly string[],
  id: string,
  ownerUserId: string,
): Promise<LegacySplitBookFilePeriod> {
  const { stored, setAside, readLeniently } =
    await readPeriodSettingAsideWhatBreaksTheRules(source, id);
  const movedFromUserId =
    stored.fiscalPeriod.userId === ownerUserId
      ? null
      : stored.fiscalPeriod.userId;
  const owned = movedFromUserId == null ? stored : ownedBy(stored, ownerUserId);
  const content = {
    ...owned,
    entries: withoutClosingGeneratedEntriesBeforeClosing(
      owned.fiscalPeriod.phase,
      owned.entries,
    ),
  };
  const dropsEntriesMadeAtClosing =
    content.entries.length !== stored.entries.length;
  const single =
    dropsEntriesMadeAtClosing ||
    readLeniently ||
    movedFromUserId != null ||
    source.holdsLegacyFixedAssetsWithoutTerms(id)
      ? await rebuildPeriod(content, source.lastChangedAtOnOpen)
      : await keepOnlyPeriodOrRebuild(
          bytes,
          id,
          ids.filter((otherId) => otherId !== id),
          content,
          source.lastChangedAtOnOpen,
        );
  return {
    ...content,
    lastChangedAt: source.lastChangedAtOnOpen,
    bytes: single.bytes,
    bookLastChangedAt: single.lastChangedAt,
    setAside,
    movedFromUserId,
  };
}

async function readPeriodSettingAsideWhatBreaksTheRules(
  source: MemoryBook,
  id: string,
): Promise<{
  stored: BookPeriodRecords;
  setAside: LegacySetAside | null;
  readLeniently: boolean;
}> {
  let stored: BookPeriodRecords | null;
  try {
    stored = await readBookPeriodRecords(source, id);
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    const settingAside = await source.readLegacyPeriodSettingAside(id);
    if (settingAside == null) throw error;
    const { setAside } = settingAside;
    return {
      stored: settingAside.records,
      setAside:
        setAside.entries.length === 0 && setAside.fixedAssetCount === 0
          ? null
          : setAside,
      readLeniently: true,
    };
  }
  if (stored == null) throw legacySplitMismatchError(id);
  return { stored, setAside: null, readLeniently: false };
}

function wholeBookUnreadable(error: unknown): LegacyBookFileSplit {
  console.error("[openkk] the book cannot be opened:", error);
  return {
    periods: [],
    unreadable: [
      {
        fiscalPeriodId: null,
        name: null,
        startDate: null,
        endDate: null,
        error,
      },
    ],
  };
}

const UNKNOWN_FISCAL_PERIOD_LABEL = {
  name: null,
  startDate: null,
  endDate: null,
};

function storedLabelOf(source: MemoryBook, fiscalPeriodId: string) {
  try {
    return source.readStoredFiscalPeriodLabel(fiscalPeriodId);
  } catch (error) {
    console.error(
      `[openkk] the name of fiscal period ${fiscalPeriodId} cannot be read:`,
      error,
    );
    return UNKNOWN_FISCAL_PERIOD_LABEL;
  }
}

export async function splitLegacyBookFilePeriods(
  storedBytes: Uint8Array,
  ownerUserId: string,
): Promise<LegacyBookFileSplit> {
  let bytes: Uint8Array;
  let source: MemoryBook;
  try {
    bytes = await bookFileWithSoundIndexes(storedBytes);
    source = await openMemoryBook(bytes);
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    return wholeBookUnreadable(error);
  }
  try {
    let ids: string[];
    try {
      ids = source.listFiscalPeriodIds();
    } catch (error) {
      if (!isBookContentError(error)) throw error;
      return wholeBookUnreadable(error);
    }
    const split: LegacyBookFileSplit = { periods: [], unreadable: [] };
    for (const id of ids) {
      await letTheBrowserBreathe();
      try {
        split.periods.push(
          await splitOutPeriod(source, bytes, ids, id, ownerUserId),
        );
      } catch (error) {
        if (!isBookContentError(error)) {
          console.error(
            `[openkk] fiscal period ${id} could not be split out:`,
            error,
          );
          throw error;
        }
        console.error(`[openkk] fiscal period ${id} cannot be read:`, error);
        split.unreadable.push({
          fiscalPeriodId: id,
          ...storedLabelOf(source, id),
          error,
        });
      }
    }
    return split;
  } finally {
    source.close();
  }
}

export async function splitLegacyDatabaseFilePeriods(
  bytes: Uint8Array,
  ownerUserId: string,
): Promise<LegacyBookFileSplit | null> {
  assertBookFileSize(bytes);
  const legacyDatabase = await inspectLegacyDatabaseFile(bytes);
  if (legacyDatabase == null) return null;
  if (
    legacyDatabase.fiscalPeriodCount != null &&
    legacyDatabase.fiscalPeriodCount > MAX_FISCAL_PERIODS_IN_A_BOOK_FILE
  ) {
    throw new BookFileFormatError(
      "too_large",
      `the database of a legacy release holds more than ${MAX_FISCAL_PERIODS_IN_A_BOOK_FILE} fiscal periods`,
    );
  }
  return splitLegacyBookFilePeriods(bytes, ownerUserId);
}

export async function readStoredBookNamesForLegacyMove(store: {
  list(): Promise<string[]>;
  read(name: string): Promise<Uint8Array | null>;
}): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const name of await store.list()) {
    const bytes = await store.read(name);
    if (bytes == null) continue;
    for (const { id } of await readStoredFiscalPeriods(bytes)) {
      if (id != null && !names.has(id)) names.set(id, name);
    }
  }
  return names;
}
