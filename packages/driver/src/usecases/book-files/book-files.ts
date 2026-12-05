import type {
  OpenkkBookStorageStatus,
  OpenkkFiscalPeriodLabel,
  PlatformFileSaveResult,
} from "../../ports/index.js";
import { MAX_BOOK_FILE_BYTES } from "../../domain/index.js";

export type OpenkkBookFileSubject = {
  id: string;
  name: string;
  createdAt: string;
  archiveStatus: string;
};

export type OpenkkBookFileState = {
  fileName: string;
  hasUnsavedChanges: boolean;
  lastSavedAt: number | null;
  lastSavedByDownload: boolean;
  reminderDue: boolean;
};

export type OpenkkBookFileSaveResult = PlatformFileSaveResult;

export type OpenkkBookImportCase =
  | "new"
  | "same"
  | "changed_outside"
  | "replaces_unreadable_book"
  | "replaces_app_changes"
  | "file_is_older"
  | "changed_both"
  | "same_dates"
  | "overlapping"
  | "held_by_newer_version";

export type OpenkkBookImportItem = {
  fiscalPeriodId: string;
  fiscalPeriodName: string;
  case: OpenkkBookImportCase;
  existingFiscalPeriodId: string | null;
  existingFiscalPeriodName: string | null;
};

export type OpenkkBookImportResult = {
  fiscalPeriodIds: string[];
  allBooksStored: boolean;
};

export interface OpenkkBookImportPlan {
  readonly items: readonly OpenkkBookImportItem[];
  apply(): Promise<OpenkkBookImportResult>;
}

export type OpenkkBookFileProblem =
  | "not_a_book"
  | "newer_version"
  | "no_fiscal_period"
  | "another_user"
  | "books_changed"
  | "too_large_to_back_up";

export function refuseBackupLargerThanABook(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_BOOK_FILE_BYTES) {
    throw new OpenkkBookFileError("too_large_to_back_up");
  }
}

export class OpenkkBookImportStoppedError extends Error {
  constructor(
    readonly importedCount: number,
    readonly totalCount: number,
    readonly stoppedFiscalPeriodName: string,
    readonly reason: unknown,
  ) {
    super(
      `book import stopped at ${stoppedFiscalPeriodName} after ${importedCount} of ${totalCount} fiscal periods`,
    );
    this.name = "OpenkkBookImportStoppedError";
  }
}

export class OpenkkBookFileError extends Error {
  readonly problem: OpenkkBookFileProblem;

  constructor(problem: OpenkkBookFileProblem) {
    super(`book file cannot be imported: ${problem}`);
    this.name = "OpenkkBookFileError";
    this.problem = problem;
  }
}

export type OpenkkLegacyUnmovedFiscalPeriod = OpenkkFiscalPeriodLabel & {
  fiscalPeriodId: string | null;
};

export type OpenkkLegacySetAsideEntryLine = {
  side: "debit" | "credit";
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type OpenkkLegacySetAsideEntry = {
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: readonly OpenkkLegacySetAsideEntryLine[];
};

export type OpenkkLegacySetAsideFiscalPeriod = {
  fiscalPeriodId: string;
  name: string;
  entries: readonly OpenkkLegacySetAsideEntry[];
  fixedAssetCount: number;
  noticeClosed: boolean;
};

export type OpenkkLegacyBookChanges = {
  changedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[];
  removedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[];
};

export type OpenkkLegacyDatabaseSaveResult =
  "saved" | "nothing_to_save" | "already_saving";

export interface OpenkkLegacyDatabaseSave {
  isWaitingForAnotherTab(): boolean;
  save(): Promise<OpenkkLegacyDatabaseSaveResult>;
}

export type OpenkkUnreadableBookKind = "broken" | "incompatible" | "olderCopy";

export const UNREADABLE_BOOK_LABELS: Readonly<
  Record<OpenkkUnreadableBookKind, string>
> = {
  broken: "破損",
  incompatible: "非互換",
  olderCopy: "古いコピー",
};

const UNREADABLE_BOOK_KINDS_NAMED_IN_THEIR_FILE: ReadonlySet<OpenkkUnreadableBookKind> =
  new Set(["broken", "olderCopy"]);

export function unreadableBookFileName(
  name: string,
  kind: OpenkkUnreadableBookKind,
): string {
  return UNREADABLE_BOOK_KINDS_NAMED_IN_THEIR_FILE.has(kind)
    ? `${name}-${UNREADABLE_BOOK_LABELS[kind]}`
    : name;
}

export type OpenkkUnreadableBook = {
  key: string;
  fiscalPeriod: OpenkkFiscalPeriodLabel;
  kind: OpenkkUnreadableBookKind;
};

export interface OpenkkBookSaveTracking {
  getUnreadableBooks(): readonly OpenkkUnreadableBook[];
  saveUnreadableBookFile(key: string): Promise<OpenkkBookFileSaveResult>;
  removeUnreadableBook(key: string): Promise<void>;
  getLegacyUnmovedFiscalPeriods(): readonly OpenkkLegacyUnmovedFiscalPeriod[];
  forgetLegacyUnmovedFiscalPeriod(
    period: OpenkkLegacyUnmovedFiscalPeriod,
  ): void;
  getLegacySetAsideFiscalPeriods(): readonly OpenkkLegacySetAsideFiscalPeriod[];
  closeLegacySetAsideNotice(fiscalPeriodId: string): void;
  forgetLegacySetAsideFiscalPeriod(fiscalPeriodId: string): void;
  getLegacyMergedFiscalPeriods(): readonly OpenkkFiscalPeriodLabel[];
  readonly legacyDatabaseSave: OpenkkLegacyDatabaseSave | null;
  getLegacyBookChanges(): OpenkkLegacyBookChanges | null;
  legacyChangesOverwritingApp(): readonly OpenkkFiscalPeriodLabel[];
  moveLegacyBookChanges(): Promise<OpenkkBookImportResult>;
  getStorageStatus(): OpenkkBookStorageStatus;
  getFiscalPeriodIdsNotStored(): readonly string[];
  getState(fiscalPeriod: OpenkkBookFileSubject): OpenkkBookFileState | null;
  subscribe(listener: () => void): () => void;
  retryStorage(): Promise<void>;
}

export interface OpenkkBookFiles {
  readonly saveTracking: OpenkkBookSaveTracking | null;
  readonly reloadsAppAfterImport: boolean;
  fileNameOf(fiscalPeriodName: string): string;
  save(fiscalPeriodId: string): Promise<OpenkkBookFileSaveResult>;
  inspect(bytes: Uint8Array): Promise<OpenkkBookImportPlan>;
}
