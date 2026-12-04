import {
  computeFixedAssetPeriodDepreciation,
  memorandumBookValueOf,
  straightLineDepreciationRateOfMasterSet,
  type DepreciationTerms,
} from "../fixed-asset-depreciation.js";
import { depreciableFixedAssetAccountOf } from "../master-set-lookup.js";
import { parseIsoDate } from "../validation.js";

export function legacyFixedAssetTerms<Status extends string>(
  asset: {
    acquisitionDate: string;
    acquisitionCost: number;
    usefulLife: number;
    status: Status;
    disposalDate: string | null;
    bookAccountId: string;
  },
  period: { startDate: string; endDate: string; masterSetId: string },
): Pick<DepreciationTerms, "depreciationRate" | "openingBookValue"> & {
  status: Status | "active";
} {
  const depreciationRate = straightLineDepreciationRateOfMasterSet(
    period.masterSetId,
    asset.usefulLife,
  );
  if (depreciableFixedAssetAccountOf(asset.bookAccountId) == null) {
    return {
      depreciationRate,
      openingBookValue:
        asset.acquisitionDate < period.startDate ? asset.acquisitionCost : null,
      status:
        asset.status === RETIRED_STATUS && asset.disposalDate === null
          ? ACTIVE_STATUS
          : asset.status,
    };
  }
  const openingBookValue =
    asset.acquisitionDate < period.startDate
      ? legalBookValueBefore(
          {
            acquisitionDate: asset.acquisitionDate,
            acquisitionCost: asset.acquisitionCost,
            depreciationRate,
            bookAccountId: asset.bookAccountId,
          },
          period.startDate,
        )
      : null;
  const stillDepreciating =
    computeFixedAssetPeriodDepreciation(
      {
        acquisitionDate: asset.acquisitionDate,
        acquisitionCost: asset.acquisitionCost,
        depreciationRate,
        openingBookValue,
        bookAccountId: asset.bookAccountId,
      },
      period.startDate,
      period.endDate,
    ).bookValue > memorandumBookValueOf(asset.bookAccountId);
  return {
    depreciationRate,
    openingBookValue,
    status:
      asset.status === RETIRED_STATUS &&
      asset.disposalDate === null &&
      stillDepreciating
        ? ACTIVE_STATUS
        : asset.status,
  };
}

const RETIRED_STATUS = "retired";
const ACTIVE_STATUS = "active";

function sameDayYearsBefore(date: Date, years: number): Date {
  const before = new Date(date);
  before.setUTCFullYear(date.getUTCFullYear() - years);
  return before;
}

function isoDateOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function legalBookValueBefore(
  asset: {
    acquisitionDate: string;
    acquisitionCost: number;
    depreciationRate: number;
    bookAccountId: string;
  },
  periodStartDate: string,
): number {
  const acquisition = parseIsoDate(asset.acquisitionDate);
  const start = parseIsoDate(periodStartDate);
  if (acquisition == null || start == null) return asset.acquisitionCost;
  let yearsBefore = 1;
  while (sameDayYearsBefore(start, yearsBefore) > acquisition) {
    yearsBefore += 1;
  }
  let bookValue: number | null = null;
  for (let years = yearsBefore; years >= 1; years -= 1) {
    const priorStart = sameDayYearsBefore(start, years);
    const priorEnd = sameDayYearsBefore(start, years - 1);
    priorEnd.setUTCDate(priorEnd.getUTCDate() - 1);
    bookValue = computeFixedAssetPeriodDepreciation(
      {
        acquisitionDate: asset.acquisitionDate,
        acquisitionCost: asset.acquisitionCost,
        depreciationRate: asset.depreciationRate,
        openingBookValue: bookValue,
        bookAccountId: asset.bookAccountId,
      },
      isoDateOf(priorStart),
      isoDateOf(priorEnd),
    ).bookValue;
    if (bookValue <= memorandumBookValueOf(asset.bookAccountId)) {
      return bookValue;
    }
  }
  return bookValue ?? asset.acquisitionCost;
}
