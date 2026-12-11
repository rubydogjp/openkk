import { LEGACY_RECORDS_MASTER_SET_ID } from "../../../domain/legacy/legacy-records-master-set.js";
import {
  returnsAFiscalPeriod,
  returnsAFixedAsset,
  returnsFiscalPeriods,
  returnsFixedAssets,
} from "../success-response-validation.js";
import type { OpenkkHttpEndpointKey } from "../types.js";

function legacyMasterSetIdOf(stored: unknown): string {
  return typeof stored === "string" && stored.trim() !== ""
    ? stored
    : LEGACY_RECORDS_MASTER_SET_ID;
}

function withLegacyFiscalPeriodFieldsFilled(period: unknown): unknown {
  const stored = period as Record<string, unknown>;
  return {
    ...stored,
    masterSetId: legacyMasterSetIdOf(stored.masterSetId),
    archivedAt: stored.archivedAt ?? null,
  };
}

function withLegacyFixedAssetFieldsFilled(asset: unknown): unknown {
  const stored = asset as Record<string, unknown>;
  return {
    ...stored,
    acquisitionPaidFrom: stored.acquisitionPaidFrom ?? null,
    disposalProceedsTo: stored.disposalProceedsTo ?? null,
  };
}

export function fillLegacyResponseFields(
  key: OpenkkHttpEndpointKey,
  validBody: unknown,
): unknown {
  const response = validBody as Record<string, unknown>;
  if (returnsAFiscalPeriod(key)) {
    return {
      ...response,
      fiscalPeriod: withLegacyFiscalPeriodFieldsFilled(response.fiscalPeriod),
    };
  }
  if (returnsFiscalPeriods(key)) {
    return {
      ...response,
      fiscalPeriods: (response.fiscalPeriods as unknown[]).map(
        withLegacyFiscalPeriodFieldsFilled,
      ),
    };
  }
  if (returnsAFixedAsset(key)) {
    return {
      ...response,
      fixedAsset: withLegacyFixedAssetFieldsFilled(response.fixedAsset),
    };
  }
  if (returnsFixedAssets(key)) {
    return {
      ...response,
      fixedAssets: (response.fixedAssets as unknown[]).map(
        withLegacyFixedAssetFieldsFilled,
      ),
    };
  }
  return validBody;
}
