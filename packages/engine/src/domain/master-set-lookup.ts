import {
  LATEST_MASTER_SET,
  MASTER_SETS,
  type MasterDepreciableFixedAssetAccount,
  type MasterSet,
} from "./generated-master-data.js";

export function ownOrLatestOf<Set extends { id: string }>(
  masterSets: ReadonlyArray<Set>,
  masterSetId: string,
): Set | null {
  return (
    masterSets.find((masterSet) => masterSet.id === masterSetId) ??
    masterSets[masterSets.length - 1] ??
    null
  );
}

export function builtInMasterSetOf(masterSetId: string): MasterSet {
  return ownOrLatestOf(MASTER_SETS, masterSetId) ?? LATEST_MASTER_SET;
}

export function masterSetOnDate<Set extends { effectiveFrom: string }>(
  startDate: string,
  masterSets: ReadonlyArray<Set>,
): Set | null {
  const effective = masterSets.filter(
    (masterSet) => masterSet.effectiveFrom <= startDate,
  );
  return effective[effective.length - 1] ?? masterSets[0] ?? null;
}

const DEPRECIABLE_FIXED_ASSET_ACCOUNT_BY_ID = new Map<
  string,
  MasterDepreciableFixedAssetAccount
>(
  MASTER_SETS.flatMap((masterSet) =>
    masterSet.depreciableFixedAssetAccounts.map(
      (account) => [account.accountId, account] as const,
    ),
  ),
);

export function depreciableFixedAssetAccountOf(
  bookAccountId: string,
): MasterDepreciableFixedAssetAccount | null {
  return DEPRECIABLE_FIXED_ASSET_ACCOUNT_BY_ID.get(bookAccountId) ?? null;
}

export type CarryoverAccounts = {
  namesCarriedIntoCapital: ReadonlySet<string>;
  namesReversedAtOpening: ReadonlySet<string>;
  idsReversedAtOpening: ReadonlySet<string>;
};

const carryoverAccountsBySetId = new Map<string, CarryoverAccounts>();

export function carryoverAccountsOf(masterSetId: string): CarryoverAccounts {
  const masterSet = builtInMasterSetOf(masterSetId);
  const known = carryoverAccountsBySetId.get(masterSet.id);
  if (known != null) return known;
  const nameById = new Map(
    masterSet.bookAccounts.map((account) => [account.id, account.name]),
  );
  const accounts: CarryoverAccounts = {
    namesCarriedIntoCapital: new Set(
      masterSet.accountsCarriedIntoCapital.flatMap(
        (id) => nameById.get(id) ?? [],
      ),
    ),
    namesReversedAtOpening: new Set(
      masterSet.accountsReversedAtOpening.flatMap(
        (row) => nameById.get(row.accountId) ?? [],
      ),
    ),
    idsReversedAtOpening: new Set(
      masterSet.accountsReversedAtOpening.map((row) => row.accountId),
    ),
  };
  carryoverAccountsBySetId.set(masterSet.id, accounts);
  return accounts;
}

export function balanceSheetRowNamesByAccountName(
  masterSetId: string,
): ReadonlyMap<string, string> {
  const masterSet = builtInMasterSetOf(masterSetId);
  const accountNameById = new Map(
    masterSet.bookAccounts.map((account) => [account.id, account.name]),
  );
  const rowNames = new Map<string, string>();
  for (const row of masterSet.balanceSheetRows) {
    for (const slot of [row.asset, row.liability]) {
      if (slot.kind !== "account") continue;
      for (const accountId of slot.accountIds) {
        const accountName = accountNameById.get(accountId);
        if (accountName != null) rowNames.set(accountName, slot.label);
      }
    }
  }
  return rowNames;
}
