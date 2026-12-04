import {
  DEFAULT_BOOK_ACCOUNTS,
  DEFAULT_BUSINESS_CATEGORIES,
  DEFAULT_TAX_CATEGORIES,
  MASTER_SETS,
} from "../domain/index.js";
import type {
  MasterBookAccountDbRecord,
  MasterBusinessCategoryDbRecord,
  MasterTaxCategoryDbRecord,
} from "../ports/index.js";

export type MasterSetRecord = {
  id: string;
  name: string;
  effectiveFrom: string;
  bookAccounts: MasterBookAccountDbRecord[];
  taxCategories: MasterTaxCategoryDbRecord[];
  businessCategories: MasterBusinessCategoryDbRecord[];
};

const MASTER_RECORD_TIMESTAMP = new Date(0).toISOString();

export function masterSetRecords(): MasterSetRecord[] {
  return MASTER_SETS.map((masterSet) => ({
    id: masterSet.id,
    name: masterSet.name,
    effectiveFrom: masterSet.effectiveFrom,
    bookAccounts: masterSet.bookAccounts.map((account) => ({
      ...account,
      createdAt: MASTER_RECORD_TIMESTAMP,
      updatedAt: MASTER_RECORD_TIMESTAMP,
    })),
    taxCategories: masterSet.taxCategories.map((category) => ({
      ...category,
      createdAt: MASTER_RECORD_TIMESTAMP,
      updatedAt: MASTER_RECORD_TIMESTAMP,
    })),
    businessCategories: masterSet.businessCategories.map((category) => ({
      ...category,
      createdAt: MASTER_RECORD_TIMESTAMP,
      updatedAt: MASTER_RECORD_TIMESTAMP,
    })),
  }));
}

export function latestBookAccountRecords(): MasterBookAccountDbRecord[] {
  return DEFAULT_BOOK_ACCOUNTS.map((account) => ({
    id: account.id,
    name: account.name,
    description: account.description,
    kana: account.kana,
    normalBalanceSide: account.normalBalanceSide,
    accountType: account.accountType,
    balanceSheetSection: account.balanceSheetSection,
    sortOrder: account.sortOrder,
    createdAt: MASTER_RECORD_TIMESTAMP,
    updatedAt: MASTER_RECORD_TIMESTAMP,
  }));
}

export function latestTaxCategoryRecords(): MasterTaxCategoryDbRecord[] {
  return DEFAULT_TAX_CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    rate: category.rate,
    createdAt: MASTER_RECORD_TIMESTAMP,
    updatedAt: MASTER_RECORD_TIMESTAMP,
  }));
}

export function latestBusinessCategoryRecords(): MasterBusinessCategoryDbRecord[] {
  return DEFAULT_BUSINESS_CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    createdAt: MASTER_RECORD_TIMESTAMP,
    updatedAt: MASTER_RECORD_TIMESTAMP,
  }));
}
