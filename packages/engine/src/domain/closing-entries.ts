import { engineConflictError } from "./app-error.js";
import type {
  BookAccount,
  Entry,
  EntryLine,
  FixedAssetAcquisitionPaidFrom,
  FixedAssetDisposalProceedsTo,
  FixedAssetRecord,
  OpeningJournal,
} from "./models.js";
import {
  BUSINESS_RATE_UNITS_PER_ONE,
  MAX_TEXT_FIELD_LENGTH,
} from "./validation.js";
import {
  computeFixedAssetPeriodDepreciation,
  isDepreciatedByTheLedger,
} from "./fixed-asset-depreciation.js";

export const VIRTUAL_ENTRY_LOCAL_ID_PREFIX = "virtual:";

export function withoutClosingGeneratedEntriesBeforeClosing<
  Item extends { localId: string | null },
>(phase: string, entries: ReadonlyArray<Item>): Item[] {
  return phase === "post_closing"
    ? [...entries]
    : entries.filter(
        (entry) => !entry.localId?.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX),
      );
}
const TAX_OUT_OF_SCOPE = "tax_out_of_scope";
const TAX_TAXABLE_SALE = "tax_10";
const TAX_TAXABLE_PURCHASE = "tax_10";
const BUSINESS_NONE = "biz_none";
const DEPRECIATION_EXPENSE = "acct_depreciation";
const BANK = "acct_bank";
const CASH = "acct_cash";
const ASSET_RETIREMENT_LOSS = "acct_expense_固定資産除却損";
const OWNER_WITHDRAWAL = "acct_proprietor_withdrawal";
const RECEIVABLE = "acct_accrued_revenue";
const PAYABLE = "acct_accrued_expense";
const OWNER_LOAN = "acct_proprietor_loan";

export function buildExpectedClosingEntries(input: {
  periodStartDate: string;
  periodEndDate: string;
  entries: Entry[];
  fixedAssets: Array<FixedAssetRecord>;
  openingJournals: OpeningJournal[];
  bookAccounts: BookAccount[];
}): Entry[] {
  const openingEntries = input.openingJournals.map((journal): Entry => ({
    date: journal.date,
    description: journal.description,
    localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-opening-carryover-${journal.id}`,
    businessRate: journal.businessRate,
    lines: journal.lines.map((line) => ({ ...line })),
  }));
  const fixedAssetEntries = input.fixedAssets.flatMap((asset) =>
    buildFixedAssetEntries(asset, input.periodStartDate, input.periodEndDate),
  );
  const assistEntries = [...openingEntries, ...fixedAssetEntries];
  const ordinaryEntries = input.entries.filter(
    (entry) => !entry.localId?.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX),
  );
  const transfer = buildBusinessRateTransfer({
    date: input.periodEndDate,
    entries: [...ordinaryEntries, ...assistEntries],
    bookAccounts: input.bookAccounts,
  });
  return transfer == null ? assistEntries : [...assistEntries, transfer];
}

export function assertClosingEntriesMatch(
  actual: Entry[],
  expected: Entry[],
): void {
  const sent = actual.map(canonicalClosingEntry).sort();
  const computed = expected.map(canonicalClosingEntry).sort();
  if (JSON.stringify(sent) === JSON.stringify(computed)) return;
  throw engineConflictError(
    `Closing entries do not match the current fiscal-period source data (${closingMismatchSummary(actual, expected)})`,
    "本締め用の自動仕訳が最新データと一致しません。画面を再読み込みしてから再実行してください。",
  );
}

function canonicalClosingEntry(entry: Entry): string {
  return JSON.stringify({
    date: entry.date,
    description: entry.description,
    localId: entry.localId,
    businessRate: entry.businessRate,
    lines: entry.lines
      .map((line) =>
        JSON.stringify([
          line.side,
          line.bookAccountId,
          line.amount,
          line.partnerName,
          line.taxCategoryId,
          line.businessCategoryId,
        ]),
      )
      .sort(),
  });
}

const MISMATCHED_ENTRY_NUMBERS_IN_A_MESSAGE = 10;

function closingMismatchSummary(actual: Entry[], expected: Entry[]): string {
  const numbersMissingFrom = (entries: Entry[], others: Entry[]) => {
    const known = new Set(others.map(canonicalClosingEntry));
    return entries
      .filter((entry) => !known.has(canonicalClosingEntry(entry)))
      .map((entry) => entry.localId)
      .slice(0, MISMATCHED_ENTRY_NUMBERS_IN_A_MESSAGE);
  };
  return [
    `${actual.length} sent, ${expected.length} expected`,
    `sent but not expected: ${JSON.stringify(numbersMissingFrom(actual, expected))}`,
    `expected but not sent: ${JSON.stringify(numbersMissingFrom(expected, actual))}`,
  ].join("; ");
}

function buildFixedAssetEntries(
  asset: FixedAssetRecord,
  periodStartDate: string,
  periodEndDate: string,
): Entry[] {
  if (!isDepreciatedByTheLedger(asset)) return [];
  const entries: Entry[] = [];
  if (asset.acquisitionPaidFrom != null) {
    entries.push({
      date: asset.acquisitionDate,
      description: fixedAssetDescription(asset.name, "の購入"),
      localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-fixed-asset-purchase-${asset.id}`,
      businessRate: asset.businessRate,
      lines: [
        line("debit", asset.bookAccountId, asset.acquisitionCost),
        line(
          "credit",
          acquisitionPaymentAccount(asset.acquisitionPaidFrom),
          asset.acquisitionCost,
        ),
      ].map((purchaseLine) => ({
        ...purchaseLine,
        taxCategoryId: TAX_TAXABLE_PURCHASE,
      })),
    });
  }
  const endDate =
    asset.status === "active" || asset.status === "retired"
      ? periodEndDate
      : asset.disposalDate;
  if (endDate == null) return entries;
  const { depreciation, bookValue } = computeFixedAssetPeriodDepreciation(
    asset,
    periodStartDate,
    endDate,
  );
  if (depreciation > 0) {
    entries.push({
      date: endDate,
      description: fixedAssetDescription(asset.name, "の減価償却"),
      localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-fixed-asset-${asset.id}`,
      businessRate: asset.businessRate,
      lines: [
        line("debit", DEPRECIATION_EXPENSE, depreciation),
        line("credit", asset.bookAccountId, depreciation),
      ],
    });
  }
  if (asset.status !== "sold" && asset.status !== "disposed") return entries;

  if (asset.status === "sold") {
    const disposalPrice = asset.disposalPrice;
    if (disposalPrice == null) {
      throw new Error(`sold fixed asset has no disposal price: ${asset.id}`);
    }
    const gain = Math.max(0, disposalPrice - bookValue);
    const loss = Math.max(0, bookValue - disposalPrice);
    const soldForMoney = disposalPrice > 0;
    const bookValueSold = soldForMoney && loss > 0 ? disposalPrice : bookValue;
    const saleLines = [
      ...(soldForMoney
        ? [
            line(
              "debit",
              disposalProceedsAccount(asset.disposalProceedsTo),
              disposalPrice,
            ),
          ]
        : []),
      ...(!soldForMoney && loss > 0
        ? [line("debit", OWNER_WITHDRAWAL, loss)]
        : []),
      ...(bookValueSold > 0
        ? [line("credit", asset.bookAccountId, bookValueSold)]
        : []),
      ...(gain > 0 ? [line("credit", OWNER_LOAN, gain)] : []),
    ];
    if (saleLines.length > 0) {
      entries.push({
        date: endDate,
        description: fixedAssetDescription(asset.name, "の売却"),
        localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-fixed-asset-sale-${asset.id}`,
        businessRate: asset.businessRate,
        lines: saleLines.map((saleLine) => ({
          ...saleLine,
          taxCategoryId: soldForMoney ? TAX_TAXABLE_SALE : TAX_OUT_OF_SCOPE,
        })),
      });
    }
    if (soldForMoney && loss > 0) {
      entries.push({
        date: endDate,
        description: fixedAssetDescription(
          asset.name,
          "の売却 (帳簿価額との差)",
        ),
        localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-fixed-asset-sale-difference-${asset.id}`,
        businessRate: asset.businessRate,
        lines: [
          line("debit", OWNER_WITHDRAWAL, loss),
          line("credit", asset.bookAccountId, loss),
        ],
      });
    }
  } else if (bookValue > 0) {
    entries.push({
      date: endDate,
      description: fixedAssetDescription(asset.name, "の除却"),
      localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}virtual-fixed-asset-retire-${asset.id}`,
      businessRate: asset.businessRate,
      lines: [
        line("debit", ASSET_RETIREMENT_LOSS, bookValue),
        line("credit", asset.bookAccountId, bookValue),
      ],
    });
  }
  return entries;
}

function acquisitionPaymentAccount(
  source: FixedAssetAcquisitionPaidFrom,
): string {
  switch (source) {
    case "bank":
      return BANK;
    case "cash":
      return CASH;
    case "payable":
      return PAYABLE;
    case "owner":
      return OWNER_LOAN;
  }
}

function disposalProceedsAccount(
  destination: FixedAssetDisposalProceedsTo | null,
): string {
  switch (destination) {
    case "cash":
      return CASH;
    case "owner":
      return OWNER_WITHDRAWAL;
    case "receivable":
      return RECEIVABLE;
    case "bank":
    case null:
      return BANK;
  }
}

function buildBusinessRateTransfer(input: {
  date: string;
  entries: Entry[];
  bookAccounts: BookAccount[];
}): Entry | null {
  const accountTypeById = new Map(
    input.bookAccounts.map((account) => [account.id, account.accountType]),
  );
  const delta = new Map<string, number>();
  const fold = (accountId: string, amount: number) => {
    delta.set(accountId, (delta.get(accountId) ?? 0) + amount);
  };
  for (const entry of input.entries) {
    if (entry.businessRate >= 1) continue;
    for (const entryLine of entry.lines) {
      const type = accountTypeById.get(entryLine.bookAccountId);
      if (
        type !== "revenue" &&
        type !== "expense" &&
        type !== "cost_of_sales"
      ) {
        continue;
      }
      const businessAmount = businessShareOfAmount(
        entryLine.amount,
        entry.businessRate,
      );
      const personalAmount = entryLine.amount - businessAmount;
      if (personalAmount <= 0) continue;
      const sign = entryLine.side === "debit" ? 1 : -1;
      fold(entryLine.bookAccountId, -sign * personalAmount);
      fold(
        type === "revenue" ? OWNER_LOAN : OWNER_WITHDRAWAL,
        sign * personalAmount,
      );
    }
  }
  const lines: EntryLine[] = [];
  for (const [bookAccountId, signedAmount] of delta) {
    const amount = Math.round(signedAmount);
    if (amount === 0) continue;
    lines.push(
      line(amount > 0 ? "debit" : "credit", bookAccountId, Math.abs(amount)),
    );
  }
  if (lines.length === 0) return null;
  return {
    date: input.date,
    description: "家事按分の振替",
    localId: `${VIRTUAL_ENTRY_LOCAL_ID_PREFIX}business-rate-transfer`,
    businessRate: 1,
    lines,
  };
}

function line(
  side: EntryLine["side"],
  bookAccountId: string,
  amount: number,
): EntryLine {
  return {
    side,
    bookAccountId,
    amount,
    partnerName: "",
    taxCategoryId: TAX_OUT_OF_SCOPE,
    businessCategoryId: BUSINESS_NONE,
  };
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

function fixedAssetDescription(name: string, suffix: string): string {
  const maxLength = MAX_TEXT_FIELD_LENGTH - suffix.length;
  const shortened =
    name.length <= maxLength
      ? name
      : name.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, "");
  return `${shortened}${suffix}`;
}
