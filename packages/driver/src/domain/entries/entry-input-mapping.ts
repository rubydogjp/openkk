import { AppError } from "../shared/app-error.js";
import { formatAmount, parseAmount, weekdayJa } from "../shared/parse-utils.js";
import type { BookAccount, BookAccountType } from "./book-account.js";
import { resolveBookAccountId } from "./book-account.js";
import {
  categoryDisplayName,
  customCategoryLabel,
  resolveCategoryId,
} from "./category-resolution.js";
import {
  OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  OUT_OF_SCOPE_TAX_CATEGORY_ID,
  type EntryLine,
  type EntryRecord,
} from "./entry-record.js";

export type EntryLineInputRecord = {
  side: "debit" | "credit";
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type EntryInputRecord = {
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: EntryLineInputRecord[];
};

export type StoredEntryRecord = {
  id: string;
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: ReadonlyArray<EntryLineInputRecord>;
};

export type EntryLineMaster = {
  accounts: ReadonlyArray<BookAccount>;
  otherAccounts: ReadonlyArray<BookAccount>;
  taxCategories: ReadonlyArray<{ id: string; name: string }>;
  businessCategories: ReadonlyArray<{ id: string; name: string }>;
};

export type UnresolvedAccountMessages = {
  messageForDeveloper: string;
  messageForUser: string;
};

export function entryRecordToImportPayload(
  entry: EntryRecord,
  master: EntryLineMaster,
): EntryInputRecord {
  return {
    date: entry.date,
    description: entry.description,
    localId: entry.localId,
    businessRate: entry.businessRate,
    lines: entryLinesToInputs(entry.lines, master, {
      messageForDeveloper: "entries.import: unresolved bookAccountId",
      messageForUser: "勘定科目が見つからないため取り込めませんでした",
    }),
  };
}

export function unresolvedAccountNameOf(
  entry: EntryRecord,
  master: EntryLineMaster,
): string | null {
  const accounts = [...master.accounts, ...master.otherAccounts];
  const unresolved = entry.lines.find(
    (line) =>
      resolveBookAccountId({
        explicitId: line.bookAccountId,
        accountName: line.accountName,
        accountType: line.accountType,
        accounts,
      }) == null,
  );
  return unresolved == null ? null : unresolved.accountName;
}

export function entryLinesToInputs(
  lines: ReadonlyArray<EntryLine>,
  master: EntryLineMaster,
  unresolvedAccount: UnresolvedAccountMessages,
): EntryLineInputRecord[] {
  return lines.map((line): EntryLineInputRecord => {
    const bookAccountId = resolveBookAccountId({
      explicitId: line.bookAccountId,
      accountName: line.accountName,
      accountType: line.accountType,
      accounts: [...master.accounts, ...master.otherAccounts],
    });
    if (bookAccountId == null) {
      throw new AppError({
        ...unresolvedAccount,
        originalMessage: null,
        statusCode: null,
        code: null,
      });
    }
    return {
      side: line.side,
      bookAccountId,
      amount: parseAmount(line.amount),
      partnerName: line.partnerName ?? "",
      taxCategoryId: resolveCategoryId(
        line.taxCategoryId,
        line.taxCategoryName ?? "",
        master.taxCategories,
        OUT_OF_SCOPE_TAX_CATEGORY_ID,
      ),
      businessCategoryId: resolveCategoryId(
        line.businessCategoryId,
        line.businessCategoryName ?? "",
        master.businessCategories,
        OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
      ),
    };
  });
}

export function storedEntryToRecord(
  entry: StoredEntryRecord,
  fiscalPeriodId: string,
  master: EntryLineMaster,
): EntryRecord {
  const lines = entry.lines.map((line): EntryLine => {
    const account = accountOfLine(line.bookAccountId, master);
    return {
      side: line.side,
      accountName: account.name,
      accountType: account.accountType,
      amount: formatAmount(Math.abs(line.amount)),
      bookAccountId: line.bookAccountId,
      partnerName: line.partnerName,
      taxCategoryId: line.taxCategoryId,
      taxCategoryName: categoryName(line.taxCategoryId, master.taxCategories),
      businessCategoryId: line.businessCategoryId,
      businessCategoryName: categoryName(
        line.businessCategoryId,
        master.businessCategories,
      ),
      id: null,
    };
  });
  return {
    id: entry.id,
    fiscalPeriodId,
    date: entry.date,
    weekday: weekdayJa(entry.date),
    lines,
    description: entry.description,
    businessRate: entry.businessRate,
    localId: entry.localId,
  };
}

function categoryName(
  id: string,
  categories: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (id.length === 0) return "対象外";
  return categoryDisplayName(id, categories);
}

export function accountOfLine(
  bookAccountId: string,
  master: Pick<EntryLineMaster, "accounts" | "otherAccounts">,
): { name: string; accountType: BookAccountType } {
  const inSet = master.accounts.find((account) => account.id === bookAccountId);
  if (inSet != null) {
    return { name: inSet.name, accountType: inSet.accountType };
  }
  const other = master.otherAccounts.find(
    (account) => account.id === bookAccountId,
  );
  return other != null
    ? { name: other.name, accountType: other.accountType }
    : { name: customCategoryLabel(bookAccountId), accountType: "asset" };
}
