import {
  assertBookFileSize,
  openMemoryBook,
  readBookRecords,
  rebuildBookFileBytes,
} from "./memory-book.js";
import {
  bookFileWithSoundIndexes,
  isBookContentError,
} from "./book-database.js";
import { BookFileFormatError } from "../sql/book-file-checks.js";
import {
  withoutClosingGeneratedEntriesBeforeClosing,
  type EntryDbRecord,
  type FiscalPeriodDbRecord,
  type FixedAssetDbRecord,
} from "@rubydogjp/openkk-engine";

export const MAX_FISCAL_PERIODS_IN_A_BOOK_FILE = 100;

export type BookFilePeriodRecords = {
  fiscalPeriod: FiscalPeriodDbRecord;
  entries: EntryDbRecord[];
  fixedAssets: FixedAssetDbRecord[];
  lastChangedAt: number | null;
};

export type BookFilePeriod = BookFilePeriodRecords & {
  bytes: Uint8Array;
};

export function letTheBrowserBreathe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function asBookContentFailure(error: unknown): unknown {
  if (error instanceof BookFileFormatError || !isBookContentError(error)) {
    return error;
  }
  return new BookFileFormatError(
    "invalid_content",
    `the book holds records that cannot be read: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

export async function readBookFilePeriodRecords(
  bytes: Uint8Array,
): Promise<BookFilePeriodRecords[]> {
  assertBookFileSize(bytes);
  const source = await openMemoryBook(await bookFileWithSoundIndexes(bytes));
  try {
    if (
      source.listFiscalPeriodIds().length > MAX_FISCAL_PERIODS_IN_A_BOOK_FILE
    ) {
      throw new BookFileFormatError(
        "too_large",
        `book file holds more than ${MAX_FISCAL_PERIODS_IN_A_BOOK_FILE} fiscal periods`,
      );
    }
    const lastChangedAt = source.lastChangedAtOnOpen;
    return (await readBookRecords(source)).map((stored) => ({
      ...stored,
      entries: withoutClosingGeneratedEntriesBeforeClosing(
        stored.fiscalPeriod.phase,
        stored.entries,
      ),
      lastChangedAt,
    }));
  } finally {
    source.close();
  }
}

export type SplitBookFile = {
  periods: BookFilePeriod[];
  holdsPeriodsOfAnotherUser: boolean;
};

export async function splitBookFile(
  bytes: Uint8Array,
  ownerUserId: string,
): Promise<SplitBookFile> {
  try {
    const periods: BookFilePeriod[] = [];
    let holdsPeriodsOfAnotherUser = false;
    for (const records of await readBookFilePeriodRecords(bytes)) {
      if (records.fiscalPeriod.userId !== ownerUserId) {
        holdsPeriodsOfAnotherUser = true;
        continue;
      }
      periods.push({
        ...records,
        bytes: await rebuildBookFileBytes(
          {
            fiscalPeriod: records.fiscalPeriod,
            entries: records.entries,
            fixedAssets: records.fixedAssets,
          },
          records.lastChangedAt,
        ),
      });
    }
    return { periods, holdsPeriodsOfAnotherUser };
  } catch (error) {
    throw asBookContentFailure(error);
  }
}
