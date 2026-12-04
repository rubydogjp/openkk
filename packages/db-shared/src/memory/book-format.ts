import type {
  EntryDbRecord,
  FiscalPeriodDbRecord,
  FixedAssetDbRecord,
} from "@rubydogjp/openkk-engine";

import { BookFileFormatError } from "../sql/book-file-checks.js";
import { isBookContentError } from "./book-database.js";
import { readBookFilePeriodRecords } from "./book-file.js";
import { createBookFileBytes, type BookPeriodRecords } from "./memory-book.js";

export type BookFileContents = {
  fiscalPeriodId: string;
  ownerUserId: string;
  fiscalPeriod: Omit<
    FiscalPeriodDbRecord,
    "id" | "userId" | "archiveStatus" | "archivedAt"
  >;
  entries: readonly Omit<EntryDbRecord, "fiscalPeriodId" | "userId">[];
  fixedAssets: readonly Omit<FixedAssetDbRecord, "fiscalPeriodId" | "userId">[];
};

export type BookFileReadProblem = "not_a_book" | "newer_version";

export const bookFormat = {
  write(contents: BookFileContents): Promise<Uint8Array> {
    const { fiscalPeriodId, ownerUserId } = contents;
    return createBookFileBytes(
      {
        fiscalPeriods: [
          {
            ...contents.fiscalPeriod,
            id: fiscalPeriodId,
            userId: ownerUserId,
            archiveStatus: "active",
            archivedAt: null,
          },
        ],
        entries: contents.entries.map((entry) => ({
          ...entry,
          fiscalPeriodId,
          userId: ownerUserId,
        })),
        fixedAssets: contents.fixedAssets.map((asset) => ({
          ...asset,
          fiscalPeriodId,
          userId: ownerUserId,
        })),
      },
      null,
    );
  },
  async read(bytes: Uint8Array): Promise<BookPeriodRecords[]> {
    return (await readBookFilePeriodRecords(bytes)).map(
      ({ fiscalPeriod, entries, fixedAssets }) => ({
        fiscalPeriod,
        entries,
        fixedAssets,
      }),
    );
  },
  problemOf(error: unknown): BookFileReadProblem | null {
    if (error instanceof BookFileFormatError) {
      return error.problem === "newer_schema" ? "newer_version" : "not_a_book";
    }
    return isBookContentError(error) ? "not_a_book" : null;
  },
};
