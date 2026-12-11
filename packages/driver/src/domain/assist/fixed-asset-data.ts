export type FixedAssetStatus = "active" | "retired" | "sold" | "disposed";

export const FIXED_ASSET_STATUS_LABELS: Record<FixedAssetStatus, string> = {
  active: "償却中",
  retired: "償却済み",
  sold: "売却済み",
  disposed: "廃棄済み",
};

export type FixedAssetDisposalProceedsTo =
  "bank" | "cash" | "owner" | "receivable";

export const FIXED_ASSET_DISPOSAL_PROCEEDS_LABELS: Record<
  FixedAssetDisposalProceedsTo,
  string
> = {
  bank: "事業用の口座 (普通預金)",
  cash: "現金",
  owner: "個人の口座・財布",
  receivable: "まだ受け取っていない・下取り (未収入金)",
};

export type FixedAssetAcquisitionPaidFrom =
  "bank" | "cash" | "payable" | "owner";

export const FIXED_ASSET_ACQUISITION_PAID_FROM_LABELS: Record<
  FixedAssetAcquisitionPaidFrom,
  string
> = {
  bank: "事業用の口座 (普通預金)",
  cash: "現金",
  payable: "クレジットカード・後払い (未払金)",
  owner: "個人の口座・財布 (事業主借)",
};

export function fixedAssetStatusRequiresDisposal(
  status: FixedAssetStatus,
): boolean {
  return status === "sold" || status === "disposed";
}

export type FixedAsset = {
  id: string;
  fiscalPeriodId: string;
  name: string;
  accountName: string;
  bookAccountId: string;
  status: FixedAssetStatus;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
  depreciationStartLabel: string;
  remainingDepreciationLabel: string;
  depreciationProgress: number;
  currentBookValue: number;
};

export function canRecordDisposal(status: FixedAssetStatus | string): boolean {
  return status === "active" || status === "retired";
}

export type FixedAssetDraft = {
  name: string;
  bookAccountId: string | null;
  acquisitionDate: string;
  acquisitionCost: string;
  acquisitionPaidFrom: FixedAssetAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationRate: number;
  openingBookValue: string;
  businessRateInput: string;
  businessRate: number | null;
  status: FixedAssetStatus;
  disposalDate: string | null;
  disposalPrice: string | null;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
};
