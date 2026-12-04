export const JOURNAL_EXPORT_RECORDS: ReadonlyArray<{
  id: string;
  fiscalPeriodId: string;
  date: string;
  weekday: string;
  description: string;
  businessRate: number;
  localId: string | null;
  lines: ReadonlyArray<{
    id: null;
    side: "debit" | "credit";
    accountName: string;
    accountType: string;
    amount: string;
    bookAccountId: string;
    partnerName: string;
    taxCategoryId: string;
    taxCategoryName: string;
    businessCategoryId: string;
    businessCategoryName: string;
  }>;
}>;

export function writeJournalExports(
  releaseExports: {
    exportEntriesAsCsv(records: unknown): string;
    exportEntriesAsJson(records: unknown): string;
  },
  outputDir: string,
): void;

export function writeFirstVersionJournalExports(
  releaseExports: {
    exportEntriesAsCsv(records: unknown): string;
    exportEntriesAsJson(records: unknown): string;
  },
  outputDir: string,
): void;
