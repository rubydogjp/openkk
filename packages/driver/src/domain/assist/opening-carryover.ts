import type { EntryLine } from "../entries/entry-record.js";
import { isDepreciatedByTheLedger } from "./fixed-asset-depreciation.js";

export type OpeningCarryoverRecord = {
  id: string;
  fiscalPeriodId: string;
  date: string;
  description: string;
  businessRate: number;
  lines: EntryLine[];
};

export function fixedAssetsReplacedByCarryover<
  Asset extends { acquisitionDate: string; bookAccountId: string },
>(assets: readonly Asset[], target: { startDate: string }): Asset[] {
  return assets.filter(
    (asset) =>
      asset.acquisitionDate < target.startDate &&
      isDepreciatedByTheLedger(asset),
  );
}

export const CARRIED_FIXED_ASSET_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "retired",
]);

export const FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE =
  "この期間で売却・廃棄を記録した固定資産があるため、固定資産データは引き継げません。その記録を取り消すか、固定資産データを引き継ぐ項目から外してください。";

export function fixedAssetsBlockingCarryover<
  Asset extends {
    acquisitionDate: string;
    bookAccountId: string;
    status: string;
  },
>(assets: readonly Asset[], target: { startDate: string }): Asset[] {
  return fixedAssetsReplacedByCarryover(assets, target).filter(
    (asset) => !CARRIED_FIXED_ASSET_STATUSES.has(asset.status),
  );
}

export type CarriedFixedAssetContent = {
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  usefulLife: number;
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  bookAccountId: string;
  status: string;
};

function carriedContentKey(asset: CarriedFixedAssetContent): string {
  return JSON.stringify([
    asset.name,
    asset.acquisitionDate,
    asset.acquisitionCost,
    asset.usefulLife,
    asset.depreciationRate,
    asset.openingBookValue,
    asset.businessRate,
    asset.bookAccountId,
  ]);
}

export function fixedAssetsDifferingFromSource<
  Asset extends CarriedFixedAssetContent,
>(
  targetAssets: readonly Asset[],
  target: { startDate: string },
  sourceAssets: readonly CarriedFixedAssetContent[],
): Asset[] {
  const unmatched = new Map<string, number>();
  for (const asset of sourceAssets) {
    if (
      !CARRIED_FIXED_ASSET_STATUSES.has(asset.status) ||
      !isDepreciatedByTheLedger(asset)
    ) {
      continue;
    }
    const key = carriedContentKey(asset);
    unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
  }
  return fixedAssetsReplacedByCarryover(targetAssets, target).filter(
    (asset) => {
      const key = carriedContentKey(asset);
      const left = unmatched.get(key) ?? 0;
      if (left === 0) return true;
      unmatched.set(key, left - 1);
      return false;
    },
  );
}
