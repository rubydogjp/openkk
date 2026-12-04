import { MASTER_SETS } from "../entries/generated-master-data.js";
import {
  builtInMasterSetOf,
  memoizedPerMasterSet,
} from "../entries/master-set-lookup.js";

export const MAX_FIXED_ASSET_USEFUL_LIFE_YEARS = 100;
export const FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD = "2007-04-01";
export const OLD_STRAIGHT_LINE_METHOD_MESSAGE =
  "2007 年 3 月 31 日以前に取得した資産 (旧定額法) は台帳に入れられません。償却費は仕訳で入れてください。";
export const NOT_DEPRECIABLE_ACCOUNT_MESSAGE =
  "固定資産の勘定科目は、減価償却する科目から選んでください";
const OLD_STRAIGHT_LINE_METHOD_REMAINING_LABEL = "償却費は仕訳で";
const NOT_DEPRECIABLE_ACCOUNT_REMAINING_LABEL = "償却しない科目";
const OLD_STRAIGHT_LINE_METHOD_ASSET_NOTICE =
  "2007 年 3 月 31 日以前に取得した資産 (旧定額法) なので、台帳では償却費と売却・廃棄の仕訳を作らず、次の期間へも引き継ぎません。償却費と売却・廃棄は仕訳で入れてください。";

type LedgerTerms = { acquisitionDate: string; bookAccountId: string | null };

export function isAcquiredUnderTheOldStraightLineMethod(asset: {
  acquisitionDate: string;
}): boolean {
  return asset.acquisitionDate < FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD;
}

export function isDepreciableFixedAssetAccount(bookAccountId: string): boolean {
  return DEPRECIABLE_ACCOUNTS_OF_EVERY_SET.some(
    (account) => account.id === bookAccountId,
  );
}

export function isDepreciatedByTheLedger(asset: LedgerTerms): boolean {
  return (
    !isAcquiredUnderTheOldStraightLineMethod(asset) &&
    (asset.bookAccountId == null ||
      isDepreciableFixedAssetAccount(asset.bookAccountId))
  );
}

export function assetOutsideTheLedgerNotice(
  asset: LedgerTerms & { accountName: string },
): string {
  return isAcquiredUnderTheOldStraightLineMethod(asset)
    ? OLD_STRAIGHT_LINE_METHOD_ASSET_NOTICE
    : `「${asset.accountName}」は減価償却しない科目なので、台帳では売却・廃棄の仕訳を作らず、次の期間へも引き継ぎません。売却・廃棄は仕訳で入れてください。`;
}

function outsideTheLedgerRemainingLabel(asset: LedgerTerms): string {
  return isAcquiredUnderTheOldStraightLineMethod(asset)
    ? OLD_STRAIGHT_LINE_METHOD_REMAINING_LABEL
    : NOT_DEPRECIABLE_ACCOUNT_REMAINING_LABEL;
}
const MEMORANDUM_BOOK_VALUE_OF_UNLISTED_ACCOUNTS = 1;
const DEPRECIATION_RATE_UNITS_PER_ONE = 1000;
const MONTHS_PER_YEAR = 12;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-\d{2}$/;
const ISO_DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;

type DepreciableFixedAssetAccount = {
  id: string;
  name: string;
  memorandumBookValue: number;
};

const depreciableAccountsOfMasterSet = memoizedPerMasterSet(
  (masterSet): ReadonlyArray<DepreciableFixedAssetAccount> => {
    const nameById = new Map(
      masterSet.bookAccounts.map((account) => [account.id, account.name]),
    );
    return masterSet.depreciableFixedAssetAccounts.map((account) => ({
      id: account.accountId,
      name: nameById.get(account.accountId)!,
      memorandumBookValue: account.memorandumBookValue,
    }));
  },
);
const DEPRECIABLE_ACCOUNTS_OF_EVERY_SET = MASTER_SETS.flatMap((masterSet) =>
  depreciableAccountsOfMasterSet(masterSet.id),
);

export type DepreciationTerms = {
  acquisitionDate: string;
  acquisitionCost: number;
  depreciationRate: number;
  openingBookValue: number | null;
  memorandumBookValue: number;
  bookAccountId: string | null;
};

export function depreciableFixedAssetAccountsOf(
  masterSetId: string,
): Array<{ id: string; name: string }> {
  return depreciableAccountsOfMasterSet(masterSetId).map((account) => ({
    id: account.id,
    name: account.name,
  }));
}

export function memorandumBookValueOf(bookAccountId: string): number {
  return (
    DEPRECIABLE_ACCOUNTS_OF_EVERY_SET.find(
      (account) => account.id === bookAccountId,
    )?.memorandumBookValue ?? MEMORANDUM_BOOK_VALUE_OF_UNLISTED_ACCOUNTS
  );
}

export function depreciationTermsOf(asset: {
  acquisitionDate: string;
  acquisitionCost: number;
  depreciationRate: number;
  openingBookValue: number | null;
  bookAccountId: string;
}): DepreciationTerms {
  return {
    acquisitionDate: asset.acquisitionDate,
    acquisitionCost: asset.acquisitionCost,
    depreciationRate: asset.depreciationRate,
    openingBookValue: asset.openingBookValue,
    memorandumBookValue: memorandumBookValueOf(asset.bookAccountId),
    bookAccountId: asset.bookAccountId,
  };
}

export type FixedAssetPeriodDepreciation = {
  depreciation: number;
  bookValue: number;
};

export type DepreciationSnapshot = FixedAssetPeriodDepreciation & {
  periodLabel: string;
  progress: number;
  remainingMonths: number;
  remainingLabel: string;
};

function depreciationRateUnits(rate: number): number {
  return Math.round(rate * DEPRECIATION_RATE_UNITS_PER_ONE);
}

export function straightLineDepreciationRate(
  masterSetId: string,
  usefulLife: number,
): number {
  const row = builtInMasterSetOf(
    masterSetId,
  ).straightLineDepreciationRates.find(
    (candidate) => candidate.usefulLife === usefulLife,
  );
  const units =
    row?.ratePerMille ??
    Math.ceil(DEPRECIATION_RATE_UNITS_PER_ONE / Math.max(1, usefulLife));
  return units / DEPRECIATION_RATE_UNITS_PER_ONE;
}

export function formatDepreciationRate(rate: number): string {
  return rate.toFixed(3);
}

function utcDateOf(isoDate: string): Date | null {
  const match = ISO_DATE_PARTS.exec(isoDate);
  if (match == null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month &&
    date.getUTCDate() === day
    ? date
    : null;
}

function utcDate(year: number, monthIndexInYear: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndexInYear, day));
}

function endOfMonthsFrom(from: Date, months: number): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth() + months;
  const day = from.getUTCDate();
  const daysInMonth = utcDate(year, month + 1, 0).getUTCDate();
  return day <= daysInMonth
    ? utcDate(year, month, day)
    : utcDate(year, month + 1, 1);
}

function utcMonthIndex(date: Date): number {
  return date.getUTCFullYear() * MONTHS_PER_YEAR + date.getUTCMonth();
}

export function monthsUsedInPeriod(
  acquisitionDate: string,
  periodStartDate: string,
  asOf: string,
): number {
  const acquisition = utcDateOf(acquisitionDate);
  const start = utcDateOf(periodStartDate);
  const end = utcDateOf(asOf);
  if (acquisition == null || start == null || end == null) return 0;
  const from = acquisition > start ? acquisition : start;
  if (end < from) return 0;
  const endExclusive = utcDate(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate() + 1,
  );
  let months = Math.max(
    0,
    utcMonthIndex(endExclusive) - utcMonthIndex(from) - 1,
  );
  while (endOfMonthsFrom(from, months) < endExclusive) months += 1;
  return months;
}

function divideRoundingUp(dividend: bigint, divisor: bigint): bigint {
  return (dividend + divisor - BigInt(1)) / divisor;
}

export function computeFixedAssetPeriodDepreciation(
  asset: DepreciationTerms,
  periodStartDate: string,
  asOf: string,
): FixedAssetPeriodDepreciation {
  const startingValue = asset.openingBookValue ?? asset.acquisitionCost;
  const months = monthsUsedInPeriod(
    asset.acquisitionDate,
    periodStartDate,
    asOf,
  );
  const limit = Number(
    divideRoundingUp(
      BigInt(asset.acquisitionCost) *
        BigInt(depreciationRateUnits(asset.depreciationRate)) *
        BigInt(months),
      BigInt(DEPRECIATION_RATE_UNITS_PER_ONE * MONTHS_PER_YEAR),
    ),
  );
  const depreciation = Math.max(
    0,
    Math.min(limit, startingValue - asset.memorandumBookValue),
  );
  return { depreciation, bookValue: startingValue - depreciation };
}

export function fixedAssetDepreciationSnapshot(
  asset: DepreciationTerms,
  periodStartDate: string,
  asOf: string,
): DepreciationSnapshot {
  const depreciatedByTheLedger = isDepreciatedByTheLedger(asset);
  const period = depreciatedByTheLedger
    ? computeFixedAssetPeriodDepreciation(asset, periodStartDate, asOf)
    : {
        depreciation: 0,
        bookValue: asset.openingBookValue ?? asset.acquisitionCost,
      };
  const memorandumBookValue = asset.memorandumBookValue;
  const depreciable = asset.acquisitionCost - memorandumBookValue;
  const monthlyUnits =
    asset.acquisitionCost * depreciationRateUnits(asset.depreciationRate);
  const remainingMonths =
    period.bookValue <= memorandumBookValue || monthlyUnits <= 0
      ? 0
      : Math.ceil(
          ((period.bookValue - memorandumBookValue) *
            MONTHS_PER_YEAR *
            DEPRECIATION_RATE_UNITS_PER_ONE) /
            monthlyUnits,
        );
  const match = ISO_DATE_PATTERN.exec(asset.acquisitionDate);
  return {
    ...period,
    periodLabel: match == null ? "" : `${match[1]}年${Number(match[2])}月〜`,
    progress:
      depreciable <= 0
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              (asset.acquisitionCost - period.bookValue) / depreciable,
            ),
          ),
    remainingMonths,
    remainingLabel: !depreciatedByTheLedger
      ? outsideTheLedgerRemainingLabel(asset)
      : remainingMonths > 0
        ? `あと${remainingMonths}ヶ月`
        : "償却済み",
  };
}

export function accountNamesHoldingAssetsOutsideTheLedger(
  assets: ReadonlyArray<LedgerTerms & { accountName: string }>,
): Set<string> {
  return new Set(
    assets
      .filter((asset) => !isDepreciatedByTheLedger(asset))
      .map((asset) => asset.accountName),
  );
}

export function sumOpeningBookValuesByAccount(
  assets: ReadonlyArray<{
    accountName: string;
    openingBookValue: number | null;
  }>,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const asset of assets) {
    if (asset.openingBookValue == null) continue;
    totals.set(
      asset.accountName,
      (totals.get(asset.accountName) ?? 0) + asset.openingBookValue,
    );
  }
  return totals;
}
