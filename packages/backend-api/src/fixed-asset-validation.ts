import {
  applyPatch,
  assertDepreciableFixedAssetAccount,
  assertFixedAssetMatchesRules,
  depreciationRateAfterUsefulLifeChange,
  FIXED_ASSET_PATCH_KEYS,
  requireObject,
  assertNewFixedAssetUsefulLife,
  engineValidationError,
  straightLineDepreciationRateOfMasterSet,
} from "@rubydogjp/openkk-engine";
import type {
  FiscalPeriodApiRecord,
  FixedAssetApiRecord,
  FixedAssetCreateInput,
  FixedAssetPatchInput,
} from "./contract.js";
import {
  assertNonBlankTextField,
  assertTextFieldChange,
} from "./common-validation.js";

export function assertFixedAssetCreateInput(
  input: unknown,
  period: FiscalPeriodApiRecord,
): asserts input is FixedAssetCreateInput {
  const value = requireObject(input, "Fixed asset input");
  assertNoDepreciationRate(value);
  assertNonBlankTextField(value.name, "Fixed asset name");
  assertDepreciableFixedAssetAccount(value.bookAccountId);
  assertFixedAssetMatchesRules(
    {
      ...value,
      depreciationRate: straightLineDepreciationRateOfMasterSet(
        period.masterSetId,
        value.usefulLife as number,
      ),
      status: "active",
      disposalDate: null,
      disposalPrice: null,
      disposalProceedsTo: null,
    },
    period,
  );
  assertNewFixedAssetUsefulLife(value.usefulLife);
}

export function assertFixedAssetPatchInput(
  patch: unknown,
  existing: FixedAssetApiRecord,
): asserts patch is FixedAssetPatchInput {
  const value = requireObject(patch, "Fixed asset patch");
  const unknownKey =
    Object.keys(value).find(
      (key) => !(FIXED_ASSET_PATCH_KEYS as readonly string[]).includes(key),
    ) ?? null;
  if (unknownKey != null) {
    throw engineValidationError(
      `Fixed asset patch has an unknown key: ${unknownKey}`,
      null,
    );
  }
  assertNoDepreciationRate(value);
  if (value.name !== undefined) {
    assertTextFieldChange(value.name, existing.name, "Fixed asset name");
  }
  if (
    value.usefulLife !== undefined &&
    value.usefulLife !== existing.usefulLife
  ) {
    assertNewFixedAssetUsefulLife(value.usefulLife);
  }
  if (
    value.bookAccountId !== undefined &&
    value.bookAccountId !== existing.bookAccountId
  ) {
    assertDepreciableFixedAssetAccount(value.bookAccountId);
  }
}

function assertNoDepreciationRate(value: Record<string, unknown>): void {
  if (value.depreciationRate !== undefined) {
    throw engineValidationError(
      "Fixed asset depreciation rate is decided from the useful life and cannot be sent",
      null,
    );
  }
}

export function assertPatchedFixedAsset(
  existing: FixedAssetApiRecord,
  patch: FixedAssetPatchInput,
  period: FiscalPeriodApiRecord,
): void {
  assertFixedAssetMatchesRules(
    {
      ...applyPatch(existing, patch, FIXED_ASSET_PATCH_KEYS),
      depreciationRate: depreciationRateAfterUsefulLifeChange(
        existing,
        patch.usefulLife ?? existing.usefulLife,
        period.masterSetId,
      ),
    },
    period,
  );
}
