import type { MasterSet } from "./generated-master-data.js";
import {
  builtInMasterSetOf,
  depreciableFixedAssetAccountOf,
} from "./master-set-lookup.js";
import { parseIsoDate } from "./validation.js";

export const DEPRECIATION_RATE_UNITS_PER_ONE = 1000;
export const FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD = "2007-04-01";
export const OLD_STRAIGHT_LINE_METHOD_MESSAGE =
  "2007 年 3 月 31 日以前に取得した資産 (旧定額法) は台帳に入れられません。償却費は仕訳で入れてください。";
export const NOT_DEPRECIATED_ACCOUNT_ASSET_MESSAGE =
  "減価償却しない科目の資産は台帳で直せません。売却・廃棄は仕訳で入れてください。";

export function isDepreciatedByTheLedger(asset: {
  acquisitionDate: string;
  bookAccountId: string;
}): boolean {
  return (
    asset.acquisitionDate >= FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD &&
    depreciableFixedAssetAccountOf(asset.bookAccountId) != null
  );
}
const MONTHS_PER_YEAR = 12;
const MEMORANDUM_BOOK_VALUE_OF_UNLISTED_ACCOUNTS = 1;

export function memorandumBookValueOf(bookAccountId: string): number {
  return (
    depreciableFixedAssetAccountOf(bookAccountId)?.memorandumBookValue ??
    MEMORANDUM_BOOK_VALUE_OF_UNLISTED_ACCOUNTS
  );
}

export type DepreciationTerms = {
  acquisitionDate: string;
  acquisitionCost: number;
  depreciationRate: number;
  openingBookValue: number | null;
  bookAccountId: string;
};

export type FixedAssetPeriodDepreciation = {
  depreciation: number;
  bookValue: number;
};

export function depreciationRateUnits(rate: number): number {
  return Math.round(rate * DEPRECIATION_RATE_UNITS_PER_ONE);
}

export function isDepreciationRate(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const units = depreciationRateUnits(value);
  return (
    units >= 1 &&
    units <= DEPRECIATION_RATE_UNITS_PER_ONE &&
    Math.abs(value * DEPRECIATION_RATE_UNITS_PER_ONE - units) < 1e-6
  );
}

export function straightLineDepreciationRate(
  masterSet: Pick<MasterSet, "straightLineDepreciationRates">,
  usefulLife: number,
): number {
  const row = masterSet.straightLineDepreciationRates.find(
    (candidate) => candidate.usefulLife === usefulLife,
  );
  const units =
    row?.ratePerMille ??
    Math.ceil(DEPRECIATION_RATE_UNITS_PER_ONE / Math.max(1, usefulLife));
  return units / DEPRECIATION_RATE_UNITS_PER_ONE;
}

export function straightLineDepreciationRateOfMasterSet(
  masterSetId: string,
  usefulLife: number,
): number {
  return straightLineDepreciationRate(
    builtInMasterSetOf(masterSetId),
    usefulLife,
  );
}

export function depreciationRateAfterUsefulLifeChange(
  asset: { usefulLife: number; depreciationRate: number },
  usefulLife: number,
  masterSetId: string,
): number {
  return usefulLife === asset.usefulLife
    ? asset.depreciationRate
    : straightLineDepreciationRateOfMasterSet(masterSetId, usefulLife);
}

function monthIndex(date: Date): number {
  return date.getUTCFullYear() * MONTHS_PER_YEAR + date.getUTCMonth();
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

export function monthsUsedInPeriod(
  acquisitionDate: string,
  periodStartDate: string,
  asOf: string,
): number {
  const acquisition = parseIsoDate(acquisitionDate);
  const start = parseIsoDate(periodStartDate);
  const end = parseIsoDate(asOf);
  if (acquisition == null || start == null || end == null) return 0;
  const from = acquisition > start ? acquisition : start;
  if (end < from) return 0;
  const endExclusive = utcDate(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate() + 1,
  );
  let months = Math.max(0, monthIndex(endExclusive) - monthIndex(from) - 1);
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
    Math.min(limit, startingValue - memorandumBookValueOf(asset.bookAccountId)),
  );
  return { depreciation, bookValue: startingValue - depreciation };
}
