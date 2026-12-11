import { AppError } from "../shared/app-error.js";
import { formatAmount, formatIsoLocalDate } from "../shared/parse-utils.js";
import type { BookAccountType } from "../entries/book-account.js";
import { customCategoryLabel } from "../entries/category-resolution.js";
import {
  depreciationTermsOf,
  fixedAssetDepreciationSnapshot,
  isDepreciatedByTheLedger,
  memorandumBookValueOf,
} from "./fixed-asset-depreciation.js";
import type {
  FixedAsset,
  FixedAssetAcquisitionPaidFrom,
  FixedAssetDisposalProceedsTo,
  FixedAssetStatus,
} from "./fixed-asset-data.js";
import type { OpeningCarryoverRecord } from "./opening-carryover.js";

export type StoredOpeningJournal = {
  id: string;
  date: string;
  description: string;
  businessRate: number;
  lines: ReadonlyArray<{
    id: string;
    side: "debit" | "credit";
    bookAccountId: string;
    amount: number;
    partnerName: string;
    taxCategoryId: string;
    businessCategoryId: string;
  }>;
};

export type StoredFixedAsset = {
  id: string;
  fiscalPeriodId: string;
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  status: FixedAssetStatus;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
  bookAccountId: string;
};

export function mapOpeningJournalToRecord(
  journal: StoredOpeningJournal,
  fiscalPeriodId: string,
  accountNameById: Record<string, string>,
  accountTypeById: Record<string, BookAccountType>,
  taxCategoryNameById: Record<string, string>,
  businessCategoryNameById: Record<string, string>,
): OpeningCarryoverRecord {
  const lines = journal.lines.map((line) => ({
    id: line.id,
    side: line.side,
    accountName:
      accountNameById[line.bookAccountId] ??
      customCategoryLabel(line.bookAccountId),
    accountType: accountTypeById[line.bookAccountId] ?? "asset",
    amount: formatAmount(Math.abs(line.amount)),
    bookAccountId: line.bookAccountId,
    partnerName: line.partnerName,
    taxCategoryId: line.taxCategoryId,
    taxCategoryName:
      taxCategoryNameById[line.taxCategoryId] ??
      customCategoryLabel(line.taxCategoryId),
    businessCategoryId: line.businessCategoryId,
    businessCategoryName:
      businessCategoryNameById[line.businessCategoryId] ??
      customCategoryLabel(line.businessCategoryId),
  }));
  return {
    id: journal.id,
    fiscalPeriodId,
    date: journal.date,
    description: journal.description,
    businessRate: journal.businessRate,
    lines,
  };
}

export function mapFixedAsset(
  asset: StoredFixedAsset,
  accountName: string | null,
  previewAsOf: Date,
  fiscalPeriod: { startDate: string; endDate: string },
): FixedAsset {
  assertFixedAssetHoldsDepreciationTerms(asset);
  const isClosed = asset.status !== "active";
  const asOf =
    asset.status === "retired"
      ? fiscalPeriod.endDate
      : isClosed && asset.disposalDate != null
        ? asset.disposalDate
        : formatIsoLocalDate(previewAsOf);
  const depreciation = fixedAssetDepreciationSnapshot(
    depreciationTermsOf(asset),
    fiscalPeriod.startDate,
    asOf,
  );
  return {
    id: asset.id,
    fiscalPeriodId: asset.fiscalPeriodId,
    name: asset.name,
    accountName: accountName ?? customCategoryLabel(asset.bookAccountId),
    bookAccountId: asset.bookAccountId,
    status: asset.status,
    acquisitionDate: asset.acquisitionDate,
    acquisitionCost: asset.acquisitionCost,
    usefulLife: asset.usefulLife,
    depreciationRate: asset.depreciationRate,
    openingBookValue: asset.openingBookValue,
    businessRate: asset.businessRate,
    disposalDate: asset.disposalDate,
    disposalPrice: asset.disposalPrice,
    disposalProceedsTo: asset.disposalProceedsTo,
    acquisitionPaidFrom: asset.acquisitionPaidFrom,
    depreciationStartLabel: depreciation.periodLabel,
    remainingDepreciationLabel:
      asset.status === "active" || !isDepreciatedByTheLedger(asset)
        ? depreciation.remainingLabel
        : "",
    depreciationProgress: depreciation.progress,
    currentBookValue: depreciation.bookValue,
  };
}

function assertFixedAssetHoldsDepreciationTerms(asset: StoredFixedAsset): void {
  if (
    typeof asset.depreciationRate === "number" &&
    asset.openingBookValue !== undefined
  ) {
    return;
  }
  throw unusableFixedAssetRecord(
    asset,
    "came without depreciationRate or openingBookValue",
  );
}

export function assertFixedAssetTermsFitThePeriod(
  asset: StoredFixedAsset,
  fiscalPeriod: { startDate: string },
): void {
  const boughtBeforeThePeriod = asset.acquisitionDate < fiscalPeriod.startDate;
  const fits =
    asset.openingBookValue === null
      ? !boughtBeforeThePeriod
      : boughtBeforeThePeriod &&
        asset.openingBookValue >= memorandumBookValueOf(asset.bookAccountId) &&
        asset.openingBookValue <= asset.acquisitionCost;
  if (fits) return;
  throw unusableFixedAssetRecord(
    asset,
    `came with an openingBookValue that does not fit the period starting ${fiscalPeriod.startDate}`,
  );
}

function unusableFixedAssetRecord(
  asset: StoredFixedAsset,
  problem: string,
): AppError {
  return new AppError({
    messageForDeveloper: `fixed asset ${asset.id} ${problem}: the backend does not keep the contract for these values`,
    messageForUser: "固定資産を読み込めませんでした",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}
