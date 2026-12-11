import { engineValidationError } from "./app-error.js";
import {
  computeFixedAssetPeriodDepreciation,
  FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD,
  isDepreciationRate,
  memorandumBookValueOf,
  NOT_DEPRECIATED_ACCOUNT_ASSET_MESSAGE,
  OLD_STRAIGHT_LINE_METHOD_MESSAGE,
} from "./fixed-asset-depreciation.js";
import { getDefaultBookAccount } from "./master-data.js";
import { depreciableFixedAssetAccountOf } from "./master-set-lookup.js";
import type {
  FixedAsset,
  FixedAssetAcquisitionPaidFrom,
  FixedAssetDisposalProceedsTo,
  FixedAssetStatus,
} from "./models.js";
import {
  assertIsoDate,
  assertNonNegativeSafeInteger,
  assertPositiveInteger,
  assertUnitRate,
  isNonBlankString,
  MAX_FIXED_ASSET_USEFUL_LIFE_YEARS,
  requireObject,
} from "./validation.js";

export const FIXED_ASSET_PATCH_KEYS = [
  "name",
  "acquisitionDate",
  "acquisitionCost",
  "acquisitionPaidFrom",
  "usefulLife",
  "depreciationMethod",
  "depreciationRate",
  "openingBookValue",
  "businessRate",
  "status",
  "disposalDate",
  "disposalPrice",
  "disposalProceedsTo",
  "bookAccountId",
] as const;

const FIXED_ASSET_STATUSES: ReadonlyArray<FixedAssetStatus> = [
  "active",
  "sold",
  "disposed",
  "retired",
];

export const FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS: ReadonlyArray<FixedAssetDisposalProceedsTo> =
  ["bank", "cash", "owner", "receivable"];

export const FIXED_ASSET_ACQUISITION_PAYMENT_SOURCES: ReadonlyArray<FixedAssetAcquisitionPaidFrom> =
  ["bank", "cash", "payable", "owner"];

function isFixedAssetStatus(value: unknown): value is FixedAssetStatus {
  return FIXED_ASSET_STATUSES.some((status) => status === value);
}

function isDisposalProceedsTo(
  value: unknown,
): value is FixedAssetDisposalProceedsTo {
  return FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS.some(
    (destination) => destination === value,
  );
}

export function assertAssetInTheLedger(asset: {
  acquisitionDate: string;
  bookAccountId: string;
}): void {
  assertDepreciatedByTheLedger(asset.acquisitionDate);
  if (depreciableFixedAssetAccountOf(asset.bookAccountId) == null) {
    throw engineValidationError(
      `Fixed asset on ${asset.bookAccountId}, an account the master set does not depreciate, is outside the ledger and cannot be changed`,
      NOT_DEPRECIATED_ACCOUNT_ASSET_MESSAGE,
    );
  }
}

export function assertDepreciatedByTheLedger(acquisitionDate: unknown): void {
  if (
    typeof acquisitionDate === "string" &&
    acquisitionDate < FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD
  ) {
    throw engineValidationError(
      `Fixed asset acquired on ${acquisitionDate} is depreciated by the old straight-line method, which the ledger does not compute`,
      OLD_STRAIGHT_LINE_METHOD_MESSAGE,
    );
  }
}

export function assertFixedAssetMatchesRules(
  asset: unknown,
  period: { startDate: string; endDate: string },
): asserts asset is FixedAsset {
  const value = requireObject(asset, "Fixed asset");
  if (!isNonBlankString(value.name)) {
    throw engineValidationError(
      "Fixed asset name is required",
      "固定資産の名称を入力してください",
    );
  }
  if (!isFixedAssetStatus(value.status)) {
    throw engineValidationError(
      "Fixed asset status is invalid",
      "固定資産の状態が不正です",
    );
  }
  if (value.depreciationMethod !== "straight_line") {
    throw engineValidationError(
      "Fixed asset depreciation method is invalid",
      "固定資産の償却方法が不正です",
    );
  }
  assertIsoDate(value.acquisitionDate, "Fixed asset acquisition date");
  assertPositiveInteger(value.acquisitionCost, "Fixed asset acquisition cost");
  assertPositiveInteger(value.usefulLife, "Fixed asset useful life");
  if (value.usefulLife > MAX_FIXED_ASSET_USEFUL_LIFE_YEARS) {
    throw engineValidationError(
      `Fixed asset useful life must not exceed ${MAX_FIXED_ASSET_USEFUL_LIFE_YEARS} years`,
      `固定資産の耐用年数は ${MAX_FIXED_ASSET_USEFUL_LIFE_YEARS} 年以下にしてください`,
    );
  }
  if (!isDepreciationRate(value.depreciationRate)) {
    throw engineValidationError(
      "Fixed asset depreciation rate must be a rate in thousandths from 0.001 to 1",
      "固定資産の償却率が不正です",
    );
  }
  assertFixedAssetAccount(value.bookAccountId);
  assertOpeningBookValue(
    value.openingBookValue,
    value.acquisitionDate,
    value.acquisitionCost,
    period.startDate,
    memorandumBookValueOf(String(value.bookAccountId)),
  );
  assertUnitRate(value.businessRate, "Fixed asset business rate");
  assertAcquisitionPaidFrom(
    value.acquisitionPaidFrom,
    value.acquisitionDate,
    period.startDate,
  );
  assertFixedAssetDisposal({
    status: value.status,
    acquisitionDate: value.acquisitionDate,
    disposalDate: value.disposalDate,
    disposalPrice: value.disposalPrice,
    disposalProceedsTo: value.disposalProceedsTo,
  });
  if (value.acquisitionDate > period.endDate) {
    throw engineValidationError(
      `Fixed asset acquisition date ${value.acquisitionDate} must not be after fiscal period end ${period.endDate}`,
      "固定資産の取得日は会計期間の終了日以前にしてください",
    );
  }
  if (
    value.disposalDate != null &&
    (value.disposalDate < period.startDate ||
      value.disposalDate > period.endDate)
  ) {
    throw engineValidationError(
      `Fixed asset disposal date ${value.disposalDate} must be within fiscal period ${period.startDate} to ${period.endDate}`,
      "固定資産の処分日は会計期間内にしてください",
    );
  }
  if (
    value.status === "retired" &&
    computeFixedAssetPeriodDepreciation(
      {
        acquisitionDate: value.acquisitionDate,
        acquisitionCost: value.acquisitionCost,
        depreciationRate: value.depreciationRate,
        openingBookValue: value.openingBookValue as number | null,
        bookAccountId: String(value.bookAccountId),
      },
      period.startDate,
      period.endDate,
    ).bookValue > memorandumBookValueOf(String(value.bookAccountId))
  ) {
    throw engineValidationError(
      `Fixed asset cannot be retired before it reaches memorandum value at fiscal period end ${period.endDate}`,
      "期末時点で償却が終わっていない固定資産は償却済みにできません",
    );
  }
}

function assertOpeningBookValue(
  openingBookValue: unknown,
  acquisitionDate: string,
  acquisitionCost: number,
  periodStartDate: string,
  memorandumBookValue: number,
): void {
  if (openingBookValue === undefined) {
    throw engineValidationError(
      "Fixed asset opening book value is required (null for an asset acquired within the fiscal period)",
      "固定資産の期首の未償却残高がありません",
    );
  }
  if (acquisitionDate >= periodStartDate) {
    if (openingBookValue !== null) {
      throw engineValidationError(
        "Fixed asset acquired within the fiscal period has no opening book value",
        "この期間に取得した固定資産には、期首の未償却残高はありません",
      );
    }
    return;
  }
  if (
    typeof openingBookValue !== "number" ||
    !Number.isSafeInteger(openingBookValue) ||
    openingBookValue < memorandumBookValue ||
    openingBookValue > acquisitionCost
  ) {
    throw engineValidationError(
      `Fixed asset acquired before the fiscal period needs an opening book value from ${memorandumBookValue} to its acquisition cost`,
      `期首より前に取得した固定資産の期首の未償却残高は、${memorandumBookValue} 円以上、取得価額以下で入力してください`,
    );
  }
}

function assertAcquisitionPaidFrom(
  acquisitionPaidFrom: unknown,
  acquisitionDate: string,
  periodStartDate: string,
): void {
  if (acquisitionPaidFrom === undefined) {
    throw engineValidationError(
      "Fixed asset acquisitionPaidFrom is required (null when the ledger does not make the purchase entry)",
      "固定資産の購入の支払元がありません",
    );
  }
  if (acquisitionPaidFrom === null) return;
  if (
    !FIXED_ASSET_ACQUISITION_PAYMENT_SOURCES.some(
      (source) => source === acquisitionPaidFrom,
    )
  ) {
    throw engineValidationError(
      `Fixed asset acquisitionPaidFrom ${String(acquisitionPaidFrom)} is invalid`,
      "固定資産の購入の支払元が不正です",
    );
  }
  if (acquisitionDate < periodStartDate) {
    throw engineValidationError(
      "Fixed asset acquired before the fiscal period has no purchase entry in it",
      "期首より前に取得した固定資産には、購入の仕訳を作れません",
    );
  }
}

function assertFixedAssetDisposal(asset: {
  status: FixedAssetStatus;
  acquisitionDate: string;
  disposalDate: unknown;
  disposalPrice: unknown;
  disposalProceedsTo: unknown;
}): void {
  const status = asset.status;
  if (asset.disposalDate !== null) {
    assertIsoDate(asset.disposalDate, "Fixed asset disposal date");
  }
  if (asset.disposalPrice !== null) {
    assertNonNegativeSafeInteger(
      asset.disposalPrice,
      "Fixed asset disposal price",
    );
  }
  const disposed = status === "sold" || status === "disposed";
  if (disposed && asset.disposalDate == null) {
    throw engineValidationError(
      `Fixed asset with status ${status} requires a disposal date`,
      "売却・廃棄の固定資産には処分日を入力してください",
    );
  }
  if (!disposed && asset.disposalDate != null) {
    throw engineValidationError(
      `Fixed asset with status ${status} must not have a disposal date`,
      "償却中・償却済みの固定資産には処分日を設定できません",
    );
  }
  if (status === "sold" && asset.disposalPrice == null) {
    throw engineValidationError(
      "Fixed asset with status sold requires a disposal price",
      "売却済みの固定資産には売却額を入力してください",
    );
  }
  if (status !== "sold" && asset.disposalPrice != null) {
    throw engineValidationError(
      `Fixed asset with status ${status} must not have a disposal price`,
      "売却済み以外の固定資産には売却額を設定できません",
    );
  }
  if (
    asset.disposalProceedsTo !== null &&
    (status !== "sold" || !isDisposalProceedsTo(asset.disposalProceedsTo))
  ) {
    throw engineValidationError(
      `Fixed asset with status ${status} cannot have disposal proceeds destination ${String(asset.disposalProceedsTo)}`,
      "売却の代金の入った先が不正です",
    );
  }
  if (typeof asset.disposalDate !== "string") return;
  if (asset.disposalDate < asset.acquisitionDate) {
    throw engineValidationError(
      `Fixed asset disposal date ${asset.disposalDate} must not be before acquisition date ${asset.acquisitionDate}`,
      "固定資産の処分日は取得日以降にしてください",
    );
  }
}

function assertFixedAssetAccount(bookAccountId: unknown): void {
  const account =
    typeof bookAccountId === "string"
      ? getDefaultBookAccount(bookAccountId)
      : null;
  if (
    account == null ||
    account.accountType !== "asset" ||
    account.balanceSheetSection !== "fixed_asset"
  ) {
    throw engineValidationError(
      `Fixed asset book account must reference a fixed-asset account: ${String(bookAccountId)}`,
      "固定資産の勘定科目が不正です",
    );
  }
}

export function assertDepreciableFixedAssetAccount(
  bookAccountId: unknown,
): void {
  if (
    typeof bookAccountId !== "string" ||
    depreciableFixedAssetAccountOf(bookAccountId) == null
  ) {
    throw engineValidationError(
      `Fixed asset book account must be a depreciable account: ${String(bookAccountId)}`,
      "固定資産の勘定科目は、減価償却する科目から選んでください",
    );
  }
}
