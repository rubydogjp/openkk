import {
  LATEST_MASTER_SET,
  MASTER_SETS,
  type MasterSet,
} from "./generated-master-data.js";

export function ownOrLatestOf<Set extends { id: string }>(
  masterSets: ReadonlyArray<Set>,
  masterSetId: string | null,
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

export function memoizedPerMasterSet<Value>(
  build: (masterSet: MasterSet) => Value,
): (masterSetId: string) => Value {
  const built = new Map<string, Value>();
  return (masterSetId) => {
    const masterSet = builtInMasterSetOf(masterSetId);
    if (!built.has(masterSet.id)) built.set(masterSet.id, build(masterSet));
    return built.get(masterSet.id)!;
  };
}

export type CarryoverAccounts = {
  namesReversedAtOpening: ReadonlySet<string>;
  accrualNamesReversedAtOpening: ReadonlySet<string>;
};

export const carryoverAccountsOf = memoizedPerMasterSet(
  (masterSet): CarryoverAccounts => {
    const nameById = new Map(
      masterSet.bookAccounts.map((account) => [account.id, account.name]),
    );
    const namesOf = (ids: ReadonlyArray<string>) =>
      new Set(ids.flatMap((id) => nameById.get(id) ?? []));
    return {
      namesReversedAtOpening: namesOf(
        masterSet.accountsReversedAtOpening.map((row) => row.accountId),
      ),
      accrualNamesReversedAtOpening: namesOf(
        masterSet.accountsReversedAtOpening
          .filter((row) => row.accrual)
          .map((row) => row.accountId),
      ),
    };
  },
);
