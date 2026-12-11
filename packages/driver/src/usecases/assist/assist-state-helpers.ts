import {
  draftBusinessRate,
  fixedAssetDraftAcquisitionPaidFrom,
  fixedAssetDraftOpeningBookValue,
  fixedAssetStatusRequiresDisposal,
  parseAmount,
  type FixedAssetDraft,
  type FixedAsset,
} from "../../domain/index.js";
import type {
  FixedAssetCreateInput,
  FixedAssetPatchInput,
} from "../../ports/index.js";

export function upsertFixedAsset(
  current: FixedAsset[],
  next: FixedAsset,
): FixedAsset[] {
  return current.some((asset) => asset.id === next.id)
    ? current.map((asset) => (asset.id === next.id ? next : asset))
    : [...current, next];
}

export function listFixedAssetsForPeriod(
  assets: FixedAsset[],
  fiscalPeriodId: string,
): FixedAsset[] {
  return assets.filter((asset) => asset.fiscalPeriodId === fiscalPeriodId);
}

export function fixedAssetDraftToCreateInput(
  draft: FixedAssetDraft,
  bookAccountId: string,
  periodStartDate: string,
): FixedAssetCreateInput {
  return {
    name: draft.name,
    acquisitionDate: draft.acquisitionDate,
    acquisitionCost: parseAmount(draft.acquisitionCost),
    acquisitionPaidFrom: fixedAssetDraftAcquisitionPaidFrom(
      draft,
      periodStartDate,
    ),
    usefulLife: draft.usefulLife,
    depreciationMethod: "straight_line",
    openingBookValue: fixedAssetDraftOpeningBookValue(draft, periodStartDate),
    businessRate: fixedAssetDraftBusinessRate(draft),
    bookAccountId,
  };
}

export function fixedAssetDraftToPatch(
  draft: FixedAssetDraft,
  bookAccountId: string,
  periodStartDate: string,
): FixedAssetPatchInput {
  return {
    name: draft.name,
    acquisitionDate: draft.acquisitionDate,
    acquisitionCost: parseAmount(draft.acquisitionCost),
    acquisitionPaidFrom: fixedAssetDraftAcquisitionPaidFrom(
      draft,
      periodStartDate,
    ),
    usefulLife: draft.usefulLife,
    openingBookValue: fixedAssetDraftOpeningBookValue(draft, periodStartDate),
    businessRate: fixedAssetDraftBusinessRate(draft),
    status: draft.status,
    disposalDate: fixedAssetStatusRequiresDisposal(draft.status)
      ? requireDraftValue(draft.disposalDate, "disposalDate")
      : null,
    disposalPrice:
      draft.status === "sold"
        ? parseAmount(requireDraftValue(draft.disposalPrice, "disposalPrice"))
        : null,
    disposalProceedsTo:
      draft.status === "sold" ? draft.disposalProceedsTo : null,
    bookAccountId,
  };
}

function requireDraftValue(value: string | null, field: string): string {
  if (value == null) throw new Error(`fixed asset draft ${field} is required`);
  return value;
}

export function fixedAssetDraftBusinessRate(draft: FixedAssetDraft): number {
  return draftBusinessRate(draft);
}
