export type OpenkkFiscalPeriodLabel = {
  name: string | null;
  startDate: string | null;
  endDate: string | null;
};

export type OpenkkBookStorageStatus = "saved" | "saving" | "failed";

export type OpenkkInAppBookProblem =
  "not_a_book" | "newer_version" | "another_user" | "books_changed";

export type OpenkkInAppBookPeriod = {
  id: string;
  name: string;
};

export type OpenkkInAppBookRelation =
  | { kind: "new" }
  | {
      kind: "same_period";
      existing: OpenkkInAppBookPeriod;
      existingLastChangedAt: number;
    }
  | {
      kind: "same_dates";
      existing: OpenkkInAppBookPeriod;
      existingLastChangedAt: number;
    }
  | { kind: "overlapping"; existing: readonly OpenkkInAppBookPeriod[] }
  | {
      kind: "unreadable_book";
      existing: OpenkkFiscalPeriodLabel;
      replaceable: boolean;
    }
  | { kind: "overlapping_unreadable_book"; existing: OpenkkFiscalPeriodLabel };

export type OpenkkInAppBookInFile = {
  fiscalPeriod: OpenkkInAppBookPeriod;
  lastChangedAt: number | null;
  relation: OpenkkInAppBookRelation;
  holdsTheSameRecordsAsTheApp: boolean;
};

export type OpenkkInAppBookExpectation = {
  fiscalPeriodId: string;
  relation: OpenkkInAppBookRelation["kind"];
  existingFiscalPeriodId: string | null;
  existingLastChangedAt: number | null;
};

export type OpenkkInAppBookExport = {
  fiscalPeriod: OpenkkInAppBookPeriod;
  lastChangedAt: number;
  bytes: Uint8Array;
};

export type OpenkkInAppUnreadableBook = {
  storedName: string;
  fiscalPeriod: OpenkkFiscalPeriodLabel;
  replaceable: boolean;
  olderCopyOf: string | null;
};

export interface OpenkkInAppBooksPort {
  readonly unreadableBooks: readonly OpenkkInAppUnreadableBook[];
  storageStatus(): OpenkkBookStorageStatus;
  fiscalPeriodIdsNotStored(): readonly string[];
  subscribe(listener: () => void): () => void;
  flush(): Promise<void>;
  lastChangedAt(fiscalPeriodId: string): number | null;
  exportBook(fiscalPeriodId: string): Promise<OpenkkInAppBookExport | null>;
  readUnreadableBook(storedName: string): Promise<Uint8Array | null>;
  removeUnreadableBook(storedName: string): Promise<void>;
  inspectBookFile(
    bytes: Uint8Array,
    userId: string,
  ): Promise<OpenkkInAppBookInFile[]>;
  importBookFile(
    bytes: Uint8Array,
    userId: string,
    expectations: readonly OpenkkInAppBookExpectation[],
  ): Promise<OpenkkInAppBookPeriod[]>;
  problemOf(error: unknown): OpenkkInAppBookProblem | null;
  stoppedImportOf(error: unknown): {
    fiscalPeriodIdsTakenIn: readonly string[];
    failure: unknown;
  } | null;
}
