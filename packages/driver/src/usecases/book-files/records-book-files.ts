import {
  archiveClosingRecords,
  buildFiscalPeriodArchivePayload,
  buildFiscalPeriodBookFilename,
} from "../../domain/index.js";
import type {
  OpenkkBackendPort,
  OpenkkBookFilePeriod,
  OpenkkBookFormatPort,
  PlatformPort,
} from "../../ports/index.js";
import {
  OpenkkBookFileError,
  type OpenkkBookFiles,
  type OpenkkBookImportItem,
  OpenkkBookImportStoppedError,
  refuseBackupLargerThanABook,
} from "./book-files.js";
import {
  BLOCKED_IMPORT_PLAN_APPLIED,
  isBlockedImportItem,
} from "./book-import.js";

export function keepFiscalPeriodIdInBook(fiscalPeriodId: string): string {
  return fiscalPeriodId;
}

function bookFileNameOf(fiscalPeriodName: string): string {
  return buildFiscalPeriodBookFilename({ name: fiscalPeriodName });
}

export function newFiscalPeriodIdInBook(): string {
  return `fp_${crypto.randomUUID()}`;
}

export type RecordsBookFilesOptions = {
  backend: OpenkkBackendPort;
  bookFormat: OpenkkBookFormatPort;
  platform: Pick<PlatformPort, "files">;
  bookOwnerUserId: string;
  fiscalPeriodIdInBook(fiscalPeriodId: string): string;
  now(): number;
};

type DateRange = { startDate: string; endDate: string };

function rangesOverlap(left: DateRange, right: DateRange): boolean {
  return left.startDate <= right.endDate && right.startDate <= left.endDate;
}

function holdsItsData(period: { archiveStatus: string }): boolean {
  return period.archiveStatus !== "purged";
}

function holdsItsDataInFile(period: OpenkkBookFilePeriod): boolean {
  return holdsItsData(period.fiscalPeriod);
}

async function readBookPeriods(
  bookFormat: OpenkkBookFormatPort,
  bytes: Uint8Array,
): Promise<OpenkkBookFilePeriod[]> {
  try {
    return await bookFormat.read(bytes);
  } catch (error) {
    const problem = bookFormat.problemOf(error);
    throw problem == null ? error : new OpenkkBookFileError(problem);
  }
}

export function createRecordsBookFiles(
  options: RecordsBookFilesOptions,
): OpenkkBookFiles {
  const { backend, bookFormat, bookOwnerUserId } = options;

  return {
    saveTracking: null,
    reloadsAppAfterImport: false,
    fileNameOf: bookFileNameOf,
    async save(fiscalPeriodId) {
      const fiscalPeriod = (await backend.fiscalPeriods.getAll()).find(
        (candidate) => candidate.id === fiscalPeriodId,
      );
      if (fiscalPeriod == null) {
        throw new Error(`fiscal period not found: ${fiscalPeriodId}`);
      }
      const [entries, fixedAssets] = await Promise.all([
        backend.entries.getAll(fiscalPeriodId),
        backend.fixedAssets.getAll(fiscalPeriodId),
      ]);
      const bytes = await bookFormat.write({
        fiscalPeriodId: options.fiscalPeriodIdInBook(fiscalPeriodId),
        ownerUserId: bookOwnerUserId,
        fiscalPeriod,
        entries,
        fixedAssets,
      });
      refuseBackupLargerThanABook(bytes);
      return options.platform.files.saveBookFile(
        bytes,
        bookFileNameOf(fiscalPeriod.name),
      );
    },
    async inspect(bytes) {
      const periods = (await readBookPeriods(bookFormat, bytes)).filter(
        holdsItsDataInFile,
      );
      if (periods.length === 0) {
        throw new OpenkkBookFileError("no_fiscal_period");
      }
      const existing = (await backend.fiscalPeriods.getAll()).filter(
        holdsItsData,
      );
      const items = periods.map(
        ({ fiscalPeriod }, position): OpenkkBookImportItem => {
          const stored =
            existing.find((period) => rangesOverlap(period, fiscalPeriod)) ??
            null;
          const earlierInFile =
            periods
              .slice(0, position)
              .find((earlier) =>
                rangesOverlap(earlier.fiscalPeriod, fiscalPeriod),
              )?.fiscalPeriod ?? null;
          const overlapping = stored ?? earlierInFile;
          return {
            fiscalPeriodId: fiscalPeriod.id,
            fiscalPeriodName: fiscalPeriod.name,
            case: overlapping == null ? "new" : "overlapping",
            existingFiscalPeriodId: stored?.id ?? null,
            existingFiscalPeriodName: overlapping?.name ?? null,
          };
        },
      );
      return {
        items,
        async apply() {
          if (items.some(isBlockedImportItem)) {
            throw new Error(BLOCKED_IMPORT_PLAN_APPLIED);
          }
          const importedIds: string[] = [];
          for (const period of periods) {
            try {
              const imported = await backend.fiscalPeriods.importArchived(
                buildFiscalPeriodArchivePayload({
                  createdAt: new Date(options.now()).toISOString(),
                  fiscalPeriod: {
                    ...period.fiscalPeriod,
                    archiveStatus: "active",
                  },
                  entries: period.entries.map((entry) => ({ ...entry })),
                  fixedAssets: period.fixedAssets.map((asset) => ({
                    ...asset,
                  })),
                  closings: archiveClosingRecords(period.fiscalPeriod),
                }),
              );
              importedIds.push(imported.id);
            } catch (error) {
              const kept = await removeWhatCameIn(backend, importedIds);
              if (kept === 0) throw error;
              throw new OpenkkBookImportStoppedError(
                kept,
                periods.length,
                period.fiscalPeriod.name,
                error,
              );
            }
          }
          return { fiscalPeriodIds: importedIds, allBooksStored: true };
        },
      };
    },
  };
}

async function removeWhatCameIn(
  backend: OpenkkBackendPort,
  importedIds: readonly string[],
): Promise<number> {
  let kept = importedIds.length;
  for (const fiscalPeriodId of [...importedIds].reverse()) {
    try {
      await backend.fiscalPeriods.remove(fiscalPeriodId);
    } catch {
      return kept;
    }
    kept -= 1;
  }
  return kept;
}
