import {
  MASTER_SETS,
  type DefaultBookAccount,
  type MasterSet,
} from "./generated-master-data.js";
import { engineValidationError } from "./app-error.js";
import { masterSetOnDate, ownOrLatestOf } from "./master-set-lookup.js";

export * from "./generated-master-data.js";

const KNOWN_BOOK_ACCOUNT_BY_ID = new Map<string, DefaultBookAccount>(
  MASTER_SETS.flatMap((masterSet) =>
    masterSet.bookAccounts.map((account) => [account.id, account] as const),
  ),
);

export function getDefaultBookAccount(id: string): DefaultBookAccount | null {
  return KNOWN_BOOK_ACCOUNT_BY_ID.get(id) ?? null;
}

export function bookAccountsOfMasterSet(
  masterSetId: string,
  masterSets: ReadonlyArray<MasterSet>,
): DefaultBookAccount[] {
  const own = ownOrLatestOf(masterSets, masterSetId)?.bookAccounts;
  const accounts = new Map<string, DefaultBookAccount>();
  for (const masterSet of masterSets) {
    for (const account of masterSet.bookAccounts) {
      accounts.set(account.id, account);
    }
  }
  for (const account of own ?? []) accounts.set(account.id, account);
  return [...accounts.values()];
}

function findMasterSet(id: string): MasterSet | null {
  return MASTER_SETS.find((masterSet) => masterSet.id === id) ?? null;
}

export function masterSetForStartDate(startDate: string): MasterSet {
  return masterSetOnDate(startDate, MASTER_SETS) ?? MASTER_SETS[0]!;
}

export function assertKnownMasterSetId(id: unknown): asserts id is string {
  if (typeof id !== "string" || findMasterSet(id) == null) {
    throw engineValidationError(
      `Unknown master set: ${String(id)}`,
      "この版の科目と区分は、このアプリにはありません",
    );
  }
}
