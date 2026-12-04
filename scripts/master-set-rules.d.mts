export const LEGACY_RECORDS_MASTER_SET_ID: string;
export const ACCOUNT_TYPE_OF_PROFIT_AND_LOSS_ROW: ReadonlyMap<number, string>;
export const PROFIT_AND_LOSS_ROWS_EVERY_SET_NEEDS: readonly number[];
export const BOOK_ACCOUNT_IDS_THE_CODE_WRITES: readonly string[];
export const BOOK_ACCOUNT_IDS_CARRIED_INTO_CAPITAL_THE_CODE_NEEDS: readonly string[];
export const TAX_CATEGORY_IDS_THE_CODE_WRITES: readonly string[];
export const TAX_CATEGORY_IDS_THE_CODE_READS: readonly string[];
export const BUSINESS_CATEGORY_IDS_THE_CODE_WRITES: readonly string[];
export function validateCatalog(value: unknown): void;
export function validateMasterSets(
  index: unknown,
  readCatalog: (file: string) => unknown,
): Array<{ id: string; name: string; effectiveFrom: string; catalog: unknown }>;
