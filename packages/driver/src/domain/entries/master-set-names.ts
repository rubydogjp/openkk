import type { BookAccountType } from "./book-account.js";
import { MASTER_SETS, type MasterSet } from "./generated-master-data.js";
import { memoizedPerMasterSet } from "./master-set-lookup.js";

export type NamedBookAccount = {
  accountName: string;
  accountType: BookAccountType;
  bookAccountId: string;
};

export type MasterSetNames = {
  account(bookAccountId: string): NamedBookAccount;
  taxCategoryName(taxCategoryId: string): string;
  businessCategoryName(businessCategoryId: string): string;
};

const namesOfMasterSet = memoizedPerMasterSet((own) =>
  buildNames([own, ...MASTER_SETS.filter((set) => set !== own)]),
);

export function masterSetNamesOf(masterSetId: string): MasterSetNames {
  return namesOfMasterSet(masterSetId);
}

function firstById<Item extends { id: string }>(
  masterSets: ReadonlyArray<MasterSet>,
  itemsOf: (masterSet: MasterSet) => ReadonlyArray<Item>,
): Map<string, Item> {
  const byId = new Map<string, Item>();
  for (const masterSet of masterSets) {
    for (const item of itemsOf(masterSet)) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }
  return byId;
}

function buildNames(
  masterSetsOwnFirst: ReadonlyArray<MasterSet>,
): MasterSetNames {
  const accounts = firstById(masterSetsOwnFirst, (set) => set.bookAccounts);
  const taxCategories = firstById(
    masterSetsOwnFirst,
    (set) => set.taxCategories,
  );
  const businessCategories = firstById(
    masterSetsOwnFirst,
    (set) => set.businessCategories,
  );
  return {
    account(bookAccountId) {
      const account = known(accounts, bookAccountId, "book account");
      return {
        accountName: account.name,
        accountType: account.accountType,
        bookAccountId,
      };
    },
    taxCategoryName: (taxCategoryId) =>
      known(taxCategories, taxCategoryId, "tax category").name,
    businessCategoryName: (businessCategoryId) =>
      known(businessCategories, businessCategoryId, "business category").name,
  };
}

function known<Item>(
  byId: ReadonlyMap<string, Item>,
  id: string,
  kind: string,
): Item {
  const item = byId.get(id);
  if (item == null) {
    throw new Error(`no master set has the ${kind} ${id} that the code writes`);
  }
  return item;
}
