import {
  fixedAssetStatusRequiresDisposal,
  type FixedAsset,
  type FixedAssetAcquisitionPaidFrom,
  type FixedAssetDraft,
} from "./fixed-asset-data.js";
import {
  type DepreciationSnapshot,
  type DepreciationTerms,
  fixedAssetDepreciationSnapshot,
  isAcquiredUnderTheOldStraightLineMethod,
  isDepreciableFixedAssetAccount,
  MAX_FIXED_ASSET_USEFUL_LIFE_YEARS,
  memorandumBookValueOf,
  NOT_DEPRECIABLE_ACCOUNT_MESSAGE,
  OLD_STRAIGHT_LINE_METHOD_MESSAGE,
  straightLineDepreciationRate,
} from "./fixed-asset-depreciation.js";
import {
  BUSINESS_RATE_INPUT_MESSAGE,
  formatAmount,
  formatBusinessRatePercent,
  isBusinessRatePercentText,
  isWholeAmountText,
  normalizeAmountInput,
  normalizeBusinessRateInput,
  parseAmount,
  parseIsoLocalDate,
} from "../shared/parse-utils.js";

const NEW_FIXED_ASSET_USEFUL_LIFE = 3;
const USUAL_NEW_FIXED_ASSET_ACCOUNT = "工具器具備品";

function memorandumBookValueOfDraft(draft: FixedAssetDraft): number {
  return memorandumBookValueOf(draft.bookAccountId ?? "");
}

export function newFixedAssetDraft(
  period: { startDate: string; masterSetId: string },
  accountOptions: ReadonlyArray<{ id: string; name: string }>,
): FixedAssetDraft {
  return {
    name: "",
    bookAccountId:
      (
        accountOptions.find(
          (option) => option.name === USUAL_NEW_FIXED_ASSET_ACCOUNT,
        ) ?? accountOptions[0]
      )?.id ?? null,
    acquisitionDate: period.startDate,
    acquisitionCost: "",
    acquisitionPaidFrom: null,
    usefulLife: NEW_FIXED_ASSET_USEFUL_LIFE,
    depreciationRate: straightLineDepreciationRate(
      period.masterSetId,
      NEW_FIXED_ASSET_USEFUL_LIFE,
    ),
    openingBookValue: "",
    businessRateInput: formatBusinessRatePercent(1),
    businessRate: 1,
    status: "active",
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
  };
}

export function fixedAssetToDraft(asset: FixedAsset): FixedAssetDraft {
  return {
    name: asset.name,
    bookAccountId: asset.bookAccountId,
    acquisitionDate: asset.acquisitionDate,
    acquisitionCost: formatAmount(asset.acquisitionCost),
    acquisitionPaidFrom: asset.acquisitionPaidFrom,
    usefulLife: asset.usefulLife,
    depreciationRate: asset.depreciationRate,
    openingBookValue:
      asset.openingBookValue == null
        ? ""
        : formatAmount(asset.openingBookValue),
    businessRateInput: formatBusinessRatePercent(asset.businessRate),
    businessRate: asset.businessRate,
    status: asset.status,
    disposalDate: asset.disposalDate,
    disposalPrice:
      asset.disposalPrice == null ? null : formatAmount(asset.disposalPrice),
    disposalProceedsTo: asset.disposalProceedsTo,
  };
}

export function fixedAssetDraftContent(draft: FixedAssetDraft): string {
  return JSON.stringify({
    ...draft,
    acquisitionCost: normalizeAmountInput(draft.acquisitionCost),
    openingBookValue: normalizeAmountInput(draft.openingBookValue),
    businessRateInput: normalizeBusinessRateInput(draft.businessRateInput),
    disposalPrice:
      draft.disposalPrice == null
        ? null
        : normalizeAmountInput(draft.disposalPrice),
  });
}

export function capFixedAssetPreviewDate(
  today: Date,
  fiscalPeriodEndDate: string | null,
): Date {
  const periodEnd =
    fiscalPeriodEndDate == null ? null : parseIsoLocalDate(fiscalPeriodEndDate);
  if (periodEnd == null || today.getTime() <= periodEnd.getTime()) return today;
  return periodEnd;
}

const PHASES_SHOWN_AT_PERIOD_END: ReadonlySet<string> = new Set([
  "pre_closing",
  "post_closing",
]);

export function fixedAssetPreviewAsOf(
  period: { phase: string; endDate: string } | null,
  today: Date,
): Date {
  const endDate = period?.endDate ?? null;
  const periodEnd =
    period != null && PHASES_SHOWN_AT_PERIOD_END.has(period.phase)
      ? parseIsoLocalDate(period.endDate)
      : null;
  return periodEnd ?? capFixedAssetPreviewDate(today, endDate);
}

export function resolveFixedAssetDraftPreviewDate(
  periodAsOf: Date,
  status: FixedAssetDraft["status"],
  disposalDate: string | null,
  retirementAsOf: Date | null,
): Date {
  if (status === "retired") return retirementAsOf ?? periodAsOf;
  if (!fixedAssetStatusRequiresDisposal(status) || disposalDate == null) {
    return periodAsOf;
  }
  return parseIsoLocalDate(disposalDate) ?? periodAsOf;
}

export function fixedAssetDraftOpeningBookValue(
  draft: FixedAssetDraft,
  periodStartDate: string,
): number | null {
  return draft.acquisitionDate < periodStartDate
    ? parseAmount(draft.openingBookValue)
    : null;
}

export function fixedAssetDraftAcquisitionPaidFrom(
  draft: FixedAssetDraft,
  periodStartDate: string,
): FixedAssetAcquisitionPaidFrom | null {
  return draft.acquisitionDate < periodStartDate
    ? null
    : draft.acquisitionPaidFrom;
}

export function fixedAssetDraftDepreciationTerms(
  draft: FixedAssetDraft,
  periodStartDate: string,
): DepreciationTerms {
  return {
    acquisitionDate: draft.acquisitionDate,
    acquisitionCost: parseAmount(draft.acquisitionCost),
    depreciationRate: draft.depreciationRate,
    openingBookValue: fixedAssetDraftOpeningBookValue(draft, periodStartDate),
    memorandumBookValue: memorandumBookValueOfDraft(draft),
    bookAccountId: draft.bookAccountId,
  };
}

export function fixedAssetDraftDepreciationSnapshot(input: {
  draft: FixedAssetDraft;
  periodStartDate: string;
  asOf: string;
}): DepreciationSnapshot | null {
  if (
    input.draft.acquisitionDate < input.periodStartDate &&
    !isOpeningBookValueText(input.draft)
  ) {
    return null;
  }
  return fixedAssetDepreciationSnapshot(
    fixedAssetDraftDepreciationTerms(input.draft, input.periodStartDate),
    input.periodStartDate,
    input.asOf,
  );
}

export const MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS = 2;

function isOpeningBookValueText(draft: FixedAssetDraft): boolean {
  const openingBookValue = parseAmount(draft.openingBookValue);
  return (
    draft.openingBookValue.trim() !== "" &&
    isWholeAmountText(draft.openingBookValue) &&
    Number.isSafeInteger(openingBookValue) &&
    openingBookValue >= memorandumBookValueOfDraft(draft) &&
    openingBookValue <= parseAmount(draft.acquisitionCost)
  );
}

export function validateFixedAssetDraft(input: {
  draft: FixedAssetDraft;
  periodStartDate: string;
  periodEndDate: string;
  currentBookValue: number;
  storedUsefulLife: number | null;
}): string | null {
  const { draft, periodStartDate, periodEndDate } = input;
  if (draft.name.trim() === "" || draft.bookAccountId == null) {
    return "名称と勘定科目を入力してください";
  }
  if (parseIsoLocalDate(draft.acquisitionDate) == null) {
    return "正しい取得日を入力してください";
  }
  if (isAcquiredUnderTheOldStraightLineMethod(draft)) {
    return OLD_STRAIGHT_LINE_METHOD_MESSAGE;
  }
  if (!isDepreciableFixedAssetAccount(draft.bookAccountId)) {
    return NOT_DEPRECIABLE_ACCOUNT_MESSAGE;
  }
  if (
    parseIsoLocalDate(periodEndDate) != null &&
    draft.acquisitionDate > periodEndDate
  ) {
    return "取得日は会計期間の終了日以前にしてください";
  }
  const acquisitionCost = parseAmount(draft.acquisitionCost);
  if (
    !isWholeAmountText(draft.acquisitionCost) ||
    !Number.isSafeInteger(acquisitionCost) ||
    acquisitionCost <= 0
  ) {
    return "取得価額は 1 以上、9,007 兆円以下の整数で入力してください";
  }
  if (
    !Number.isSafeInteger(draft.usefulLife) ||
    draft.usefulLife > MAX_FIXED_ASSET_USEFUL_LIFE_YEARS
  ) {
    return `耐用年数は ${MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS}〜${MAX_FIXED_ASSET_USEFUL_LIFE_YEARS} 年で入力してください`;
  }
  if (
    draft.usefulLife < MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS &&
    draft.usefulLife !== input.storedUsefulLife
  ) {
    return `耐用年数は ${MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS} 年以上にしてください`;
  }
  if (
    draft.acquisitionDate < periodStartDate &&
    !isOpeningBookValueText(draft)
  ) {
    return `期首の未償却残高は ${memorandumBookValueOfDraft(draft)} 円以上、取得価額以下で入力してください`;
  }
  if (
    draft.businessRate == null &&
    normalizeBusinessRateInput(draft.businessRateInput) !== "" &&
    !isBusinessRatePercentText(draft.businessRateInput)
  ) {
    return BUSINESS_RATE_INPUT_MESSAGE;
  }
  if (fixedAssetStatusRequiresDisposal(draft.status)) {
    const disposalDate = draft.disposalDate;
    if (disposalDate == null || parseIsoLocalDate(disposalDate) == null) {
      return "正しい処分日を入力してください";
    }
    if (disposalDate < draft.acquisitionDate) {
      return "処分日は取得日以降にしてください";
    }
    if (
      (parseIsoLocalDate(periodStartDate) != null &&
        disposalDate < periodStartDate) ||
      (parseIsoLocalDate(periodEndDate) != null && disposalDate > periodEndDate)
    ) {
      return "処分日は会計期間内にしてください";
    }
  }
  if (draft.status === "sold") {
    const disposalPriceText = draft.disposalPrice;
    if (disposalPriceText == null || disposalPriceText.trim() === "") {
      return "売却額は 0 以上、9,007 兆円以下の整数で入力してください";
    }
    const disposalPrice = parseAmount(disposalPriceText);
    if (
      !isWholeAmountText(disposalPriceText) ||
      !Number.isSafeInteger(disposalPrice) ||
      disposalPrice < 0
    ) {
      return "売却額は 0 以上、9,007 兆円以下の整数で入力してください";
    }
  }
  if (
    draft.status === "retired" &&
    input.currentBookValue > memorandumBookValueOfDraft(draft)
  ) {
    return "期末時点で償却が終わっていない固定資産は償却済みにできません";
  }
  return null;
}
