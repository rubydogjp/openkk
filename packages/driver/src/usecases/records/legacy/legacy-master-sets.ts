import {
  BUILT_IN_MASTER_SETS,
  LEGACY_RECORDS_MASTER_SET_ID,
  masterSetName,
} from "../../../domain/index.js";
import type {
  MasterSetApiRecord,
  OpenkkBackendPort,
} from "../../../ports/index.js";

const LEGACY_SINGLE_MASTER_SET_EFFECTIVE_FROM = "2000-01-01";

export async function legacyMasterSetsFromSeparateLists(
  backend: OpenkkBackendPort,
): Promise<MasterSetApiRecord[]> {
  const [bookAccounts, taxCategories, businessCategories] = await Promise.all([
    backend.masterData.getBookAccounts(),
    backend.masterData.getTaxCategories(),
    backend.masterData.getBusinessCategories(),
  ]);
  return [
    {
      id: LEGACY_RECORDS_MASTER_SET_ID,
      name: masterSetName(LEGACY_RECORDS_MASTER_SET_ID, BUILT_IN_MASTER_SETS),
      effectiveFrom: LEGACY_SINGLE_MASTER_SET_EFFECTIVE_FROM,
      bookAccounts,
      taxCategories,
      businessCategories,
    },
  ];
}
