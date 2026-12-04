import type { BookAccountType } from "./book-account.js";
import type { EntryPreviewRow } from "./entries-types.js";
import { masterSetNamesOf, type MasterSetNames } from "./master-set-names.js";
import {
  BUSINESS_RATE_UNITS_PER_ONE,
  formatAmount,
  parseAmount,
} from "../shared/parse-utils.js";

export type EntryLine = {
  id: string | null;
  side: "debit" | "credit";
  accountName: string;
  accountType: BookAccountType;
  amount: string;
  bookAccountId: string | null;
  partnerName: string | null;
  taxCategoryId: string | null;
  taxCategoryName: string | null;
  businessCategoryId: string | null;
  businessCategoryName: string | null;
};

export type EntryLineMetadata = {
  partner: string;
  taxCategory: string;
  businessCategory: string;
};

export function resolveEntryLineMetadata(line: EntryLine): EntryLineMetadata {
  return {
    partner: line.partnerName ?? "",
    taxCategory: line.taxCategoryName ?? line.taxCategoryId ?? "",
    businessCategory:
      line.businessCategoryName ?? line.businessCategoryId ?? "",
  };
}

export type EntryVisualPair = {
  debit: EntryLine | null;
  credit: EntryLine | null;
};

export function resolveEntryPairMetadata(
  pair: EntryVisualPair,
): EntryLineMetadata {
  const debit =
    pair.debit == null ? null : resolveEntryLineMetadata(pair.debit);
  const credit =
    pair.credit == null ? null : resolveEntryLineMetadata(pair.credit);
  return {
    partner: combinePairedMetadata(
      debit?.partner ?? null,
      credit?.partner ?? null,
    ),
    taxCategory: combinePairedMetadata(
      debit?.taxCategory ?? null,
      credit?.taxCategory ?? null,
    ),
    businessCategory: combinePairedMetadata(
      debit?.businessCategory ?? null,
      credit?.businessCategory ?? null,
    ),
  };
}

function combinePairedMetadata(
  debit: string | null,
  credit: string | null,
): string {
  if (debit == null) return credit ?? "";
  if (credit == null || debit === credit) return debit;
  return `借: ${debit || "—"} / 貸: ${credit || "—"}`;
}

const PERSONAL_EXPENSE_ACCOUNT_ID = "acct_proprietor_withdrawal";
const PERSONAL_REVENUE_ACCOUNT_ID = "acct_proprietor_loan";

function isProfitAndLossType(type: BookAccountType): boolean {
  return type === "revenue" || type === "expense" || type === "cost_of_sales";
}

const BUSINESS_RATE_SCALE = BigInt(BUSINESS_RATE_UNITS_PER_ONE);

export function businessShareOfAmount(amount: number, rate: number): number {
  if (!Number.isSafeInteger(amount) || !Number.isFinite(rate)) {
    return Math.round(amount * rate);
  }
  const rateUnits = BigInt(Math.round(rate * BUSINESS_RATE_UNITS_PER_ONE));
  const doubled = BigInt(amount) * rateUnits * 2n;
  const share =
    doubled >= 0n
      ? (doubled + BUSINESS_RATE_SCALE) / (2n * BUSINESS_RATE_SCALE)
      : -((-doubled + BUSINESS_RATE_SCALE - 1n) / (2n * BUSINESS_RATE_SCALE));
  return Number(share);
}

export function businessShareOfLines(
  lines: EntryLine[],
  rate: number,
): EntryLine[] {
  if (rate >= 1) return lines;
  return lines.map((line) =>
    isProfitAndLossType(line.accountType)
      ? {
          ...line,
          amount: formatAmount(
            businessShareOfAmount(parseAmount(line.amount), rate),
          ),
        }
      : line,
  );
}

function applyBusinessRateToLines(
  lines: EntryLine[],
  rate: number,
  names: MasterSetNames,
): EntryLine[] {
  if (rate >= 1) return lines;
  const adjustments = new Map<string, EntryLine>();
  for (const line of lines) {
    if (!isProfitAndLossType(line.accountType)) continue;
    const raw = parseAmount(line.amount);
    const personal = raw - businessShareOfAmount(raw, rate);
    if (personal <= 0) continue;
    const account = names.account(
      line.accountType === "revenue"
        ? PERSONAL_REVENUE_ACCOUNT_ID
        : PERSONAL_EXPENSE_ACCOUNT_ID,
    );
    const key = `${account.bookAccountId}|${line.side}`;
    const existing = adjustments.get(key);
    if (existing != null) {
      existing.amount = formatAmount(parseAmount(existing.amount) + personal);
    } else {
      adjustments.set(key, {
        ...account,
        side: line.side,
        amount: formatAmount(personal),
        id: null,
        partnerName: null,
        taxCategoryId: null,
        taxCategoryName: null,
        businessCategoryId: null,
        businessCategoryName: null,
      });
    }
  }
  return [...businessShareOfLines(lines, rate), ...adjustments.values()];
}

export function entryLineAccountKey(line: EntryLine): string {
  return line.bookAccountId == null || line.bookAccountId === ""
    ? `name:${line.accountType}:${line.accountName}`
    : `id:${line.bookAccountId}`;
}

export const VIRTUAL_ENTRY_LOCAL_ID_PREFIX = "virtual:";

export function virtualEntryLocalId(recordId: string): string {
  return `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}${recordId}`;
}

export const BUSINESS_RATE_TRANSFER_LOCAL_ID = virtualEntryLocalId(
  "business-rate-transfer",
);

export function excludeBusinessRateTransfer<
  T extends { localId: string | null },
>(entries: T[]): T[] {
  return entries.filter(
    (entry) => entry.localId !== BUSINESS_RATE_TRANSFER_LOCAL_ID,
  );
}

export function buildBusinessRateTransferEntry(input: {
  fiscalPeriodId: string;
  masterSetId: string;
  entries: EntryRecord[];
  date: string;
}): EntryRecord | null {
  const names = masterSetNamesOf(input.masterSetId);
  const delta = new Map<
    string,
    {
      accountName: string;
      accountType: BookAccountType;
      bookAccountId: string | null;
      signed: number;
    }
  >();
  const accumulate = (lines: EntryLine[], factor: number) => {
    for (const line of lines) {
      const signed =
        (line.side === "debit" ? 1 : -1) * parseAmount(line.amount) * factor;
      const key = entryLineAccountKey(line);
      const current = delta.get(key);
      if (current == null) {
        delta.set(key, {
          accountName: line.accountName,
          accountType: line.accountType,
          bookAccountId: line.bookAccountId,
          signed,
        });
      } else {
        current.signed += signed;
      }
    }
  };

  for (const record of input.entries) {
    const rate = record.businessRate;
    if (rate >= 1) continue;
    const raw = record.lines;
    accumulate(applyBusinessRateToLines(raw, rate, names), 1);
    accumulate(raw, -1);
  }

  const debits: EntryLine[] = [];
  const credits: EntryLine[] = [];
  for (const {
    accountName,
    accountType,
    bookAccountId,
    signed,
  } of delta.values()) {
    const amount = Math.round(signed);
    if (amount === 0) continue;
    const line: EntryLine = {
      side: amount > 0 ? "debit" : "credit",
      accountName,
      accountType,
      amount: formatAmount(Math.abs(amount)),
      bookAccountId,
      id: null,
      partnerName: "",
      taxCategoryId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
      taxCategoryName: names.taxCategoryName(OUT_OF_SCOPE_TAX_CATEGORY_ID),
      businessCategoryId: OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
      businessCategoryName: names.businessCategoryName(
        OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
      ),
    };
    (amount > 0 ? debits : credits).push(line);
  }

  const lines = [...debits, ...credits];
  if (lines.length === 0) return null;

  return {
    id: `materialized-business-rate-transfer-${input.fiscalPeriodId}`,
    fiscalPeriodId: input.fiscalPeriodId,
    date: input.date,
    weekday: "",
    lines,
    description: "家事按分の振替",
    businessRate: 1,
    localId: BUSINESS_RATE_TRANSFER_LOCAL_ID,
  };
}

export type EntryRecord = {
  id: string;
  fiscalPeriodId: string;
  date: string;
  weekday: string;
  lines: EntryLine[];
  description: string;
  businessRate: number;
  localId: string | null;
};

export function entryToVisualPairs(entry: {
  lines: EntryLine[];
}): EntryVisualPair[] {
  const lines = entry.lines;
  const debits = lines.filter((line) => line.side === "debit");
  const credits = lines.filter((line) => line.side === "credit");
  const rowCount = Math.max(debits.length, credits.length, 1);
  const pairs: EntryVisualPair[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    pairs.push({
      debit: debits[index] ?? null,
      credit: credits[index] ?? null,
    });
  }
  return pairs;
}

export type EntrySharedLineValues = {
  partnerName: string | null;
  taxCategoryId: string | null;
  taxCategoryName: string | null;
  businessCategoryId: string | null;
  businessCategoryName: string | null;
};

export const OUT_OF_SCOPE_TAX_CATEGORY_ID = "tax_out_of_scope";
export const OUT_OF_SCOPE_BUSINESS_CATEGORY_ID = "biz_none";
const OUT_OF_SCOPE_CATEGORY_NAME = "対象外";

export type EntrySharedLineField = "取引先" | "税区分" | "事業区分";

function entryLinesInOrder(entry: { lines: EntryLine[] }): EntryLine[] {
  return entryToVisualPairs(entry).flatMap((pair) =>
    [pair.debit, pair.credit].filter((line) => line != null),
  );
}

function sharedLineReaders(): Array<{
  field: EntrySharedLineField;
  read: (line: EntryLine) => string;
  outOfScopeId: string | null;
}> {
  return [
    {
      field: "取引先",
      read: (line) => line.partnerName ?? "",
      outOfScopeId: null,
    },
    {
      field: "税区分",
      read: (line) => line.taxCategoryId ?? line.taxCategoryName ?? "",
      outOfScopeId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
    },
    {
      field: "事業区分",
      read: (line) =>
        line.businessCategoryId ?? line.businessCategoryName ?? "",
      outOfScopeId: OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
    },
  ];
}

function isOutOfScopeValue(
  value: string,
  outOfScopeId: string | null,
): boolean {
  return (
    outOfScopeId != null &&
    (value === outOfScopeId || value === OUT_OF_SCOPE_CATEGORY_NAME)
  );
}

export function entrySharedLineValues(entry: {
  lines: EntryLine[];
}): EntrySharedLineValues {
  const lines = entryLinesInOrder(entry);
  const [partner, tax, business] = sharedLineReaders().map(
    ({ read, outOfScopeId }) =>
      lines.find((line) => {
        const value = read(line);
        return value !== "" && !isOutOfScopeValue(value, outOfScopeId);
      }) ??
      lines.find((line) => read(line) !== "") ??
      null,
  );
  return {
    partnerName: partner?.partnerName ?? null,
    taxCategoryId: tax?.taxCategoryId ?? null,
    taxCategoryName: tax?.taxCategoryName ?? null,
    businessCategoryId: business?.businessCategoryId ?? null,
    businessCategoryName: business?.businessCategoryName ?? null,
  };
}

export function entryLineValueDifferences(entry: {
  lines: EntryLine[];
}): EntrySharedLineField[] {
  const lines = entryLinesInOrder(entry);
  return sharedLineReaders()
    .filter(({ read }) => new Set(lines.map(read)).size > 1)
    .map(({ field }) => field);
}

export function withSharedLineValues(lines: EntryLine[]): EntryLine[] {
  const shared = entrySharedLineValues({ lines });
  return lines.map((line) => ({ ...line, ...shared }));
}

export function recordToPreviewRows(record: EntryRecord): EntryPreviewRow[] {
  const pairs = entryToVisualPairs(record);
  const dateLabel = `${record.date.slice(5, 7)}/${record.date.slice(8, 10)}`;
  return pairs.map((pair, index): EntryPreviewRow => {
    const metadata = resolveEntryPairMetadata(pair);
    return {
      recordId: record.id,
      lineIndex: index,
      lineCount: pairs.length,
      isFirstOfRecord: index === 0,
      date: dateLabel,
      weekday: record.weekday,
      debit: pair.debit?.accountName ?? "",
      debitType: pair.debit?.accountType ?? "asset",
      debitAmount: pair.debit?.amount ?? "",
      debitBookAccountId: pair.debit?.bookAccountId ?? null,
      debitPartnerName: pair.debit?.partnerName ?? null,
      debitTaxCategoryId: pair.debit?.taxCategoryId ?? null,
      debitBusinessCategoryId: pair.debit?.businessCategoryId ?? null,
      credit: pair.credit?.accountName ?? "",
      creditType: pair.credit?.accountType ?? "asset",
      creditAmount: pair.credit?.amount ?? "",
      creditBookAccountId: pair.credit?.bookAccountId ?? null,
      creditPartnerName: pair.credit?.partnerName ?? null,
      creditTaxCategoryId: pair.credit?.taxCategoryId ?? null,
      creditBusinessCategoryId: pair.credit?.businessCategoryId ?? null,
      description: record.description,
      partner: metadata.partner,
      businessRate: record.businessRate,
      taxCategory: metadata.taxCategory,
      businessCategory: metadata.businessCategory,
      virtual: null,
    };
  });
}
