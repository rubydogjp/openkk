import {
  FIXED_ASSET_ACQUISITION_PAID_FROM_LABELS,
  type FixedAsset,
  type FixedAssetAcquisitionPaidFrom,
  type FixedAssetDraft,
} from "./fixed-asset-data.js";
import {
  isDepreciableFixedAssetAccount,
  isDepreciatedByTheLedger,
} from "./fixed-asset-depreciation.js";
import { fixedAssetDraftAcquisitionPaidFrom } from "./fixed-asset-draft.js";
import type { EntryRecord } from "../entries/entry-record.js";
import { isMaterializedVirtualEntry } from "../entries/virtual-entries.js";
import {
  formatAmount,
  isWholeAmountText,
  parseAmount,
  parseIsoLocalDate,
} from "../shared/parse-utils.js";

const NO_PURCHASE_ENTRY_LABEL = "作らない (仕訳で入れる)";
const LOOKALIKE_DAYS_APART = 31;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const PURCHASE_ENTRY_NOT_FOR_EARLIER_ASSETS =
  "前の年に取得した資産にはありません";

export const FIXED_ASSET_PURCHASE_ENTRY_CHOICES: ReadonlyArray<FixedAssetAcquisitionPaidFrom | null> =
  [null, "bank", "cash", "payable", "owner"];

export function fixedAssetPurchaseEntryLabel(
  paidFrom: FixedAssetAcquisitionPaidFrom | null,
): string {
  return paidFrom == null
    ? NO_PURCHASE_ENTRY_LABEL
    : FIXED_ASSET_ACQUISITION_PAID_FROM_LABELS[paidFrom];
}

export function purchaseEntryLookalikes(input: {
  draft: FixedAssetDraft;
  periodStartDate: string;
  entries: ReadonlyArray<EntryRecord>;
}): EntryRecord[] {
  const { draft } = input;
  const acquired = parseIsoLocalDate(draft.acquisitionDate);
  if (
    fixedAssetDraftAcquisitionPaidFrom(draft, input.periodStartDate) == null ||
    acquired == null ||
    draft.bookAccountId == null ||
    !isWholeAmountText(draft.acquisitionCost)
  ) {
    return [];
  }
  const cost = parseAmount(draft.acquisitionCost);
  return input.entries.filter((entry) => {
    if (isMaterializedVirtualEntry(entry)) return false;
    const date = parseIsoLocalDate(entry.date);
    return (
      date != null &&
      Math.abs(date.getTime() - acquired.getTime()) <=
        LOOKALIKE_DAYS_APART * MS_PER_DAY &&
      entry.lines.some(
        (line) =>
          line.side === "debit" &&
          line.bookAccountId === draft.bookAccountId &&
          parseAmount(line.amount) === cost,
      )
    );
  });
}

export const PURCHASE_ENTRY_LOOKALIKE_TITLE = "仕訳の重複の可能性";

export const PURCHASE_ENTRY_LOOKALIKE_NOTICE =
  "科目と金額が同じ仕訳がすでに存在します。保存すると重複する可能性があります。";

export function purchaseEntryLookalikeLines(
  lookalikes: ReadonlyArray<EntryRecord>,
): string[] {
  const [first, ...rest] = lookalikes;
  if (first == null) return [];
  const entry = `${first.date}「${first.description}」`;
  return rest.length === 0 ? [entry] : [entry, `他 ${rest.length} 件`];
}

export type FixedAssetPurchaseMismatch = {
  accountName: string;
  ledgerCost: number;
  bookedDebit: number;
  ledgerBooksPurchases: boolean;
};

export function fixedAssetPurchaseMismatches(input: {
  assets: ReadonlyArray<FixedAsset>;
  entries: ReadonlyArray<EntryRecord>;
  periodStartDate: string;
}): FixedAssetPurchaseMismatch[] {
  const totals = new Map<string, FixedAssetPurchaseMismatch>();
  const totalOf = (bookAccountId: string, accountName: string) => {
    const total = totals.get(bookAccountId) ?? {
      accountName,
      ledgerCost: 0,
      bookedDebit: 0,
      ledgerBooksPurchases: false,
    };
    totals.set(bookAccountId, total);
    return total;
  };
  for (const asset of input.assets) {
    if (
      asset.acquisitionDate < input.periodStartDate ||
      !isDepreciatedByTheLedger(asset)
    ) {
      continue;
    }
    const total = totalOf(asset.bookAccountId, asset.accountName);
    total.ledgerCost += asset.acquisitionCost;
    if (asset.acquisitionPaidFrom != null) {
      total.bookedDebit += asset.acquisitionCost;
      total.ledgerBooksPurchases = true;
    }
  }
  for (const entry of input.entries) {
    if (isMaterializedVirtualEntry(entry)) continue;
    for (const line of entry.lines) {
      if (
        line.side !== "debit" ||
        line.bookAccountId == null ||
        !isDepreciableFixedAssetAccount(line.bookAccountId)
      ) {
        continue;
      }
      totalOf(line.bookAccountId, line.accountName).bookedDebit += parseAmount(
        line.amount,
      );
    }
  }
  return [...totals.values()].filter(
    (total) => total.ledgerCost !== total.bookedDebit,
  );
}

export function fixedAssetPurchaseMismatchMessage(
  mismatches: ReadonlyArray<FixedAssetPurchaseMismatch>,
  fixedAssetsPlace: string,
): string[] {
  const [first, ...rest] = mismatches;
  if (first == null) return [];
  const amounts = `${fixedAssetsPlace} で今期に買った資産 (${first.accountName}) は ${formatAmount(first.ledgerCost)} 円、仕訳では ${formatAmount(first.bookedDebit)} 円です。`;
  const advice =
    first.ledgerCost > first.bookedDebit
      ? "購入の記録が不足していないか確認してください。"
      : first.ledgerBooksPurchases
        ? "購入の仕訳が重複していないか確認してください。"
        : `${fixedAssetsPlace} への登録が不足していないか確認してください。`;
  const message = amounts + advice;
  return rest.length === 0 ? [message] : [message, `他 ${rest.length} 件`];
}
