import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  isCarriedUnderItsOwnName as isCarriedUnderItsOwnNameOnTheFrontendSide,
  PROFIT_AND_LOSS_ROWS,
  withClosingVirtualEntries,
  type FixedAsset,
} from "../packages/driver/src/index.js";
import {
  buildCarryoverOpeningBalances,
  isCarriedUnderItsOwnName as isCarriedUnderItsOwnNameOnTheBackendSide,
} from "../packages/engine/src/domain/index.js";
import { entryRecord } from "../packages/driver/test-support/entry-record.js";
import {
  ACCOUNT_TYPE_OF_PROFIT_AND_LOSS_ROW,
  BOOK_ACCOUNT_IDS_CARRIED_INTO_CAPITAL_THE_CODE_NEEDS,
  BOOK_ACCOUNT_IDS_THE_CODE_WRITES,
  BUSINESS_CATEGORY_IDS_THE_CODE_WRITES,
  PROFIT_AND_LOSS_ROWS_EVERY_SET_NEEDS,
  TAX_CATEGORY_IDS_THE_CODE_WRITES,
  validateCatalog,
  validateMasterSets,
} from "../scripts/master-set-rules.mjs";

type BookAccount = Record<string, unknown> & {
  id: string;
  name: string;
  sortOrder: number;
};

type Catalog = {
  taxCategories: Array<{ id: string }>;
  businessCategories: Array<{ id: string }>;
  bookAccounts: BookAccount[];
  profitAndLossRows: Array<{ row: number; accountIds: string[] }>;
  depreciableFixedAssetAccounts: Array<{
    accountId: string;
    memorandumBookValue: number;
  }>;
  accountsCarriedIntoCapital: string[];
  accountsReversedAtOpening: Array<{ accountId: string; accrual: boolean }>;
};

const JP_2026 = JSON.parse(
  fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "../resources/gen/master-sets/jp-2026.json",
    ),
    "utf8",
  ),
) as Catalog;

function changedJp2026(change: (catalog: Catalog) => void): Catalog {
  const catalog = structuredClone(JP_2026);
  change(catalog);
  return catalog;
}

function rowOf(catalog: Catalog, row: number) {
  return catalog.profitAndLossRows.find((candidate) => candidate.row === row)!;
}

function readTwoSets(newer: Catalog) {
  return validateMasterSets(
    [
      {
        id: "jp-2026",
        name: "2026年版",
        effectiveFrom: "2000-01-01",
        file: "jp-2026.json",
      },
      {
        id: "jp-2099",
        name: "2099年版",
        effectiveFrom: "2099-01-01",
        file: "jp-2099.json",
      },
    ],
    (file) => (file === "jp-2026.json" ? JP_2026 : newer),
  );
}

describe("validateCatalog", () => {
  it("accepts the 2026 master set", () => {
    expect(() => validateCatalog(JP_2026)).not.toThrow();
  });

  it.each<[string, (catalog: Catalog) => void, RegExp]>([
    [
      "a row of the form that does not gather accounts",
      (catalog) => {
        rowOf(catalog, PROFIT_AND_LOSS_ROWS.closingInventory).row =
          PROFIT_AND_LOSS_ROWS.purchases;
      },
      /not a row of the form that gathers accounts/,
    ],
    [
      "rows out of the order of the form",
      (catalog) => catalog.profitAndLossRows.reverse(),
      /in the order of the form/,
    ],
    [
      "an account of another type",
      (catalog) => {
        rowOf(catalog, PROFIT_AND_LOSS_ROWS.sales).accountIds.push("acct_cash");
      },
      /gathers revenue accounts, not acct_cash/,
    ],
    [
      "an account two rows gather",
      (catalog) => {
        rowOf(catalog, PROFIT_AND_LOSS_ROWS.firstNamedExpense).accountIds.push(
          "acct_misc_expense",
        );
      },
      /gathered by two profit and loss rows/,
    ],
    [
      "no row the code reads the miscellaneous expenses from",
      (catalog) => {
        catalog.profitAndLossRows = catalog.profitAndLossRows.filter(
          ({ row }) => row !== PROFIT_AND_LOSS_ROWS.miscellaneousExpense,
        );
      },
      /row 31 that the statements are worked out from is missing/,
    ],
    [
      "accounts of one name in different rows, while rows gather accounts by name",
      (catalog) => {
        const misc = catalog.bookAccounts.find(
          (account) => account.id === "acct_misc_expense",
        )!;
        catalog.bookAccounts.push({
          ...misc,
          id: "acct_expense_雑費_2",
          sortOrder: catalog.bookAccounts.at(-1)!.sortOrder + 1,
        });
      },
      /named 雑費 must all be gathered by the same profit and loss row/,
    ],
    [
      "a depreciable account that is not a fixed asset",
      (catalog) => {
        catalog.depreciableFixedAssetAccounts.push({
          accountId: "acct_cash",
          memorandumBookValue: 1,
        });
      },
      /must be a fixed asset on the debit side: acct_cash/,
    ],
    [
      "a depreciable account listed twice",
      (catalog) => {
        catalog.depreciableFixedAssetAccounts.push({
          accountId: "acct_equipment",
          memorandumBookValue: 1,
        });
      },
      /工具器具備品 must be listed once/,
    ],
    [
      "a memorandum book value below zero",
      (catalog) => {
        catalog.depreciableFixedAssetAccounts[0]!.memorandumBookValue = -1;
      },
      /memorandum book value must be a non-negative integer/,
    ],
    [
      "a depreciable account on the credit side, as the accumulated depreciation is",
      (catalog) => {
        catalog.depreciableFixedAssetAccounts.push({
          accountId: "acct_asset_減価償却累計額",
          memorandumBookValue: 1,
        });
      },
      /must be a fixed asset on the debit side: acct_asset_減価償却累計額/,
    ],
    [
      "a version without an account the generated entries write",
      (catalog) => {
        catalog.bookAccounts = catalog.bookAccounts.filter(
          (account) => account.id !== "acct_expense_固定資産除却損",
        );
      },
      /the book account acct_expense_固定資産除却損 that the code writes or reads is missing/,
    ],
    [
      "a version without a tax category the generated entries write",
      (catalog) => {
        catalog.taxCategories = catalog.taxCategories.filter(
          (category) => category.id !== "tax_out_of_scope",
        );
      },
      /the tax category tax_out_of_scope that the code writes or reads is missing/,
    ],
    [
      "a version without the reduced-rate tax category the statement details read",
      (catalog) => {
        catalog.taxCategories = catalog.taxCategories.filter(
          (category) => category.id !== "tax_8",
        );
      },
      /the tax category tax_8 that the code writes or reads is missing/,
    ],
    [
      "a version without a business category the generated entries write",
      (catalog) => {
        catalog.businessCategories = catalog.businessCategories.filter(
          (category) => category.id !== "biz_none",
        );
      },
      /the business category biz_none that the code writes or reads is missing/,
    ],
    [
      "no depreciable account",
      (catalog) => {
        catalog.depreciableFixedAssetAccounts = [];
      },
      /depreciableFixedAssetAccounts must be a non-empty array/,
    ],
  ])("refuses %s", (_label, change, message) => {
    expect(() => validateCatalog(changedJp2026(change))).toThrow(message);
  });
});

describe("validateMasterSets", () => {
  it("reads a later version that keeps what the code looks up by id or name", () => {
    expect(readTwoSets(JP_2026).map((set) => set.id)).toEqual([
      "jp-2026",
      "jp-2099",
    ]);
  });

  it("refuses a later version that changes the memorandum book value of a depreciable account, as assets are read by account without their period's version", () => {
    const newer = changedJp2026((catalog) => {
      const software = catalog.depreciableFixedAssetAccounts.find(
        (account) => account.accountId === "acct_asset_ソフトウエア",
      )!;
      software.memorandumBookValue = 1;
    });

    expect(() => readTwoSets(newer)).toThrow(
      /ソフトウエア must be depreciated the same way in every master set/,
    );
  });

  it("refuses a later version that starts depreciating an account an earlier version has without depreciating it", () => {
    const newer = changedJp2026((catalog) => {
      catalog.depreciableFixedAssetAccounts.push({
        accountId: "acct_asset_電話加入権",
        memorandumBookValue: 0,
      });
    });

    expect(() => readTwoSets(newer)).toThrow(
      /電話加入権 must be depreciated the same way in every master set/,
    );
  });

  it("refuses a later version that stops depreciating an account it still has", () => {
    const newer = changedJp2026((catalog) => {
      catalog.depreciableFixedAssetAccounts =
        catalog.depreciableFixedAssetAccounts.filter(
          (account) => account.accountId !== "acct_asset_ソフトウエア",
        );
    });

    expect(() => readTwoSets(newer)).toThrow(
      /ソフトウエア must be depreciated the same way in every master set/,
    );
  });

  it("refuses a later version that keeps the name of a depreciated account only outside the fixed assets, as assets find their account by name", () => {
    const newer = changedJp2026((catalog) => {
      const software = catalog.bookAccounts.find(
        (account) => account.id === "acct_asset_ソフトウエア",
      )!;
      software.id = "acct_current_ソフトウエア";
      software.balanceSheetSection = "current_asset";
      catalog.depreciableFixedAssetAccounts =
        catalog.depreciableFixedAssetAccounts.filter(
          (account) => account.accountId !== "acct_asset_ソフトウエア",
        );
    });

    expect(() => readTwoSets(newer)).toThrow(
      /ソフトウエア must be depreciated the same way in every master set/,
    );
  });

  it("refuses a later version that renames an account of the same id", () => {
    const newer = changedJp2026((catalog) => {
      catalog.bookAccounts.find(
        (account) => account.id === "acct_misc_expense",
      )!.name = "その他の経費";
    });

    expect(() => readTwoSets(newer)).toThrow(
      /acct_misc_expense must keep its name, accountType, balanceSheetSection, normalBalanceSide in every master set/,
    );
  });

  it("refuses a later version that moves an account of the same id to another section, as accounts are read by id whatever the version of the period", () => {
    const newer = changedJp2026((catalog) => {
      catalog.bookAccounts.find(
        (account) => account.id === "acct_vehicle",
      )!.balanceSheetSection = "current_asset";
      catalog.depreciableFixedAssetAccounts =
        catalog.depreciableFixedAssetAccounts.filter(
          (account) => account.accountId !== "acct_vehicle",
        );
    });

    expect(() => readTwoSets(newer)).toThrow(
      /acct_vehicle must keep its name, accountType, balanceSheetSection, normalBalanceSide in every master set: 車両運搬具 \/ asset \/ fixed_asset \/ debit and 車両運搬具 \/ asset \/ current_asset \/ debit/,
    );
  });
});

describe("the rows of the profit and loss statement", () => {
  it("lets the master sets gather accounts into the rows the statements read them from, of the same types", () => {
    const rows = PROFIT_AND_LOSS_ROWS;
    const namedExpenseRows = Array.from(
      { length: rows.lastNamedExpense - rows.firstNamedExpense + 1 },
      (_, index) => rows.firstNamedExpense + index,
    );

    expect(new Map(ACCOUNT_TYPE_OF_PROFIT_AND_LOSS_ROW)).toEqual(
      new Map<number, string>([
        [rows.sales, "revenue"],
        [rows.openingInventory, "cost_of_sales"],
        [rows.closingInventory, "cost_of_sales"],
        ...namedExpenseRows.map((row) => [row, "expense"] as [number, string]),
        [rows.miscellaneousExpense, "expense"],
        [rows.badDebtReversal, "revenue"],
        [rows.familyEmployeeSalary, "expense"],
        [rows.badDebtProvision, "expense"],
      ]),
    );
    expect([...PROFIT_AND_LOSS_ROWS_EVERY_SET_NEEDS].sort()).toEqual(
      [
        rows.sales,
        rows.openingInventory,
        rows.closingInventory,
        rows.miscellaneousExpense,
        rows.badDebtReversal,
        rows.familyEmployeeSalary,
        rows.badDebtProvision,
      ].sort(),
    );
  });
});

function asset(overrides: Partial<FixedAsset>): FixedAsset {
  return {
    id: "fa",
    name: "業務用PC",
    accountName: "工具器具備品",
    bookAccountId: "acct_equipment",
    status: "active",
    acquisitionDate: "2025-01-01",
    acquisitionCost: 1_200_000,
    acquisitionPaidFrom: null,
    usefulLife: 5,
    depreciationRate: 0.2,
    openingBookValue: 960_000,
    fiscalPeriodId: "fp-2026",
    businessRate: 0.5,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    depreciationStartLabel: "",
    remainingDepreciationLabel: "",
    depreciationProgress: 0,
    currentBookValue: 960_000,
    ...overrides,
  };
}

function sold(
  id: string,
  disposalPrice: number,
  disposalProceedsTo: FixedAsset["disposalProceedsTo"],
): FixedAsset {
  return asset({
    id,
    status: "sold",
    disposalDate: "2026-06-30",
    disposalPrice,
    disposalProceedsTo,
  });
}

describe("the ids the generated entries write", () => {
  it("are the accounts and categories the generator makes every version hold, besides the account of the fixed asset itself", () => {
    const generated = withClosingVirtualEntries({
      masterSetId: "jp-2026",
      fiscalPeriodId: "fp-2026",
      phase: "pre_closing",
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [
        entryRecord(
          { id: "rent", fiscalPeriodId: "fp-2026", businessRate: 0.5 },
          {
            date: "2026-03-01",
            debit: "地代家賃",
            debitType: "expense",
            debitAmount: "100,000",
            credit: "普通預金",
            creditType: "asset",
            creditAmount: "100,000",
            description: "家賃",
            partner: "",
            taxCategory: "対象外",
          },
        ),
      ],
      assets: [
        asset({ id: "in-use" }),
        sold("to-bank-at-a-gain", 2_000_000, "bank"),
        sold("for-cash", 100_000, "cash"),
        sold("to-the-owner", 100_000, "owner"),
        sold("on-account", 100_000, "receivable"),
        asset({
          id: "thrown-away",
          status: "disposed",
          disposalDate: "2026-06-30",
        }),
      ],
      carryovers: [],
    }).filter((entry) => entry.localId?.startsWith("virtual:"));
    const lines = generated.flatMap((entry) => entry.lines);
    const idsOf = (pick: (line: (typeof lines)[number]) => string | null) =>
      [...new Set(lines.flatMap((line) => pick(line) ?? []))].sort();

    expect(
      idsOf((line) => line.bookAccountId).filter(
        (id) => id !== "acct_equipment",
      ),
    ).toEqual([...BOOK_ACCOUNT_IDS_THE_CODE_WRITES].sort());
    expect(idsOf((line) => line.taxCategoryId)).toEqual(
      [...TAX_CATEGORY_IDS_THE_CODE_WRITES].sort(),
    );
    expect(idsOf((line) => line.businessCategoryId)).toEqual(
      [...BUSINESS_CATEGORY_IDS_THE_CODE_WRITES].sort(),
    );
  });
});

describe("the accounts the version data carries into 元入金 or reverses at opening", () => {
  const nameById = new Map(
    JP_2026.bookAccounts.map((account) => [account.id, account.name]),
  );
  const accountNames = JP_2026.bookAccounts.map((account) => account.name);
  const reversedNames = JP_2026.accountsReversedAtOpening.map((row) =>
    nameById.get(row.accountId)!,
  );

  it("carries the same accounts under their own name on both sides, and only those the version data lists", () => {
    expect([...reversedNames].sort()).toEqual(
      [
        "未収入金",
        "未収収益",
        "前払金",
        "前払費用",
        "貯蔵品",
        "未払金",
        "未払費用",
        "前受金",
        "前受収益",
      ].sort(),
    );
    expect(
      JP_2026.accountsReversedAtOpening
        .filter((row) => row.accrual)
        .map((row) => nameById.get(row.accountId))
        .sort(),
    ).toEqual(
      ["前払費用", "未払費用", "未収収益", "前受収益", "貯蔵品"].sort(),
    );
    expect(
      accountNames
        .filter((name) =>
          isCarriedUnderItsOwnNameOnTheFrontendSide("jp-2026", name),
        )
        .sort(),
    ).toEqual([...reversedNames].sort());
    expect(
      accountNames
        .filter((name) =>
          isCarriedUnderItsOwnNameOnTheBackendSide("jp-2026", name),
        )
        .sort(),
    ).toEqual([...reversedNames].sort());
  });

  it("folds the accounts the version data lists into 元入金", () => {
    expect([...JP_2026.accountsCarriedIntoCapital].sort()).toEqual(
      [...BOOK_ACCOUNT_IDS_CARRIED_INTO_CAPITAL_THE_CODE_NEEDS].sort(),
    );
    for (const id of JP_2026.accountsCarriedIntoCapital) {
      const name = nameById.get(id)!;
      const side = name === "事業主貸" ? "a" : "l";
      expect(
        buildCarryoverOpeningBalances({
          masterSetId: "jp-2026",
          openingBalanceLines: [
            {
              id: `${side}:${name}`,
              accountId: `${side}:${name}`,
              amount: 1000,
            },
            {
              id: side === "a" ? "l:未払金" : "a:現金",
              accountId: side === "a" ? "l:未払金" : "a:現金",
              amount: 1000,
            },
          ],
          entries: [],
        }).map((line) => line.accountId),
        name,
      ).toContain(side === "a" ? "a:元入金" : "l:元入金");
    }
  });

  it("refuses version data that does not carry an account the code writes into 元入金, or lists an account both ways", () => {
    expect(() =>
      validateCatalog(
        changedJp2026((catalog) => {
          catalog.accountsCarriedIntoCapital =
            catalog.accountsCarriedIntoCapital.filter(
              (id) => id !== "acct_proprietor_loan",
            );
        }),
      ),
    ).toThrow(
      "the account acct_proprietor_loan that the code writes and folds into 元入金 is not carried into 元入金",
    );
    expect(() =>
      validateCatalog(
        changedJp2026((catalog) => {
          catalog.accountsReversedAtOpening.push({
            accountId: "acct_proprietor_withdrawal",
            accrual: false,
          });
        }),
      ),
    ).toThrow(
      "an account reversed at opening is listed twice or also carried into 元入金: acct_proprietor_withdrawal",
    );
    expect(() =>
      validateCatalog(
        changedJp2026((catalog) => {
          catalog.accountsReversedAtOpening.push({
            accountId: "acct_sales",
            accrual: false,
          });
        }),
      ),
    ).toThrow(
      "an account reversed at opening must be an asset or a liability of the set: acct_sales",
    );
  });

  it("refuses a later version that carries over an account it shares with an earlier one in another way", () => {
    const newer = changedJp2026((catalog) => {
      for (const row of catalog.accountsReversedAtOpening) {
        if (row.accountId === "acct_accrued_expense") row.accrual = true;
      }
    });

    expect(() => readTwoSets(newer)).toThrow(
      /未払金 must be carried over the same way in every master set/,
    );
  });
});
