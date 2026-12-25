import type { BookAccountType } from "../entries/book-account.js";
import type { MasterSet } from "../entries/generated-master-data.js";
import { memoizedPerMasterSet } from "../entries/master-set-lookup.js";

export type ProfitAndLossRow = {
  row: number;
  accountType: BookAccountType;
  accountNames: readonly string[];
};

export type ProfitAndLossLayout = {
  rows: ReadonlyArray<ProfitAndLossRow>;
};

export const PROFIT_AND_LOSS_ROWS = {
  sales: 1,
  openingInventory: 2,
  purchases: 3,
  costOfSalesSubtotal: 4,
  closingInventory: 5,
  costOfSales: 6,
  grossProfit: 7,
  firstNamedExpense: 8,
  depreciation: 18,
  lastNamedExpense: 24,
  expenseWriteIns: [25, 26, 27, 28, 29, 30],
  miscellaneousExpense: 31,
  expensesTotal: 32,
  ordinaryIncome: 33,
  badDebtReversal: 34,
  reversalWriteIns: [35, 36],
  reversalsTotal: 37,
  familyEmployeeSalary: 38,
  badDebtProvision: 39,
  provisionWriteIns: [40, 41],
  provisionsTotal: 42,
  incomeBeforeTheBlueReturnDeduction: 43,
} as const;

const layoutOfMasterSet = memoizedPerMasterSet(buildLayout);

export function profitAndLossLayoutOf(
  masterSetId: string,
): ProfitAndLossLayout {
  return layoutOfMasterSet(masterSetId);
}

function buildLayout(masterSet: MasterSet): ProfitAndLossLayout {
  const accountById = new Map(
    masterSet.bookAccounts.map((account) => [account.id, account]),
  );
  return {
    rows: masterSet.profitAndLossRows.flatMap(({ row, accountIds }) => {
      const accounts = accountIds.flatMap((id) => accountById.get(id) ?? []);
      const [first] = accounts;
      return first == null
        ? []
        : [
            {
              row,
              accountType: first.accountType,
              accountNames: [
                ...new Set(accounts.map((account) => account.name)),
              ],
            },
          ];
    }),
  };
}

export function profitAndLossRowOf(
  layout: ProfitAndLossLayout,
  accountType: BookAccountType,
  accountName: string,
): number | null {
  return (
    layout.rows.find(
      (row) =>
        row.accountType === accountType &&
        row.accountNames.includes(accountName),
    )?.row ?? null
  );
}

export function accountNamesOfProfitAndLossRow(
  layout: ProfitAndLossLayout,
  row: number,
): readonly string[] {
  return (
    layout.rows.find((candidate) => candidate.row === row)?.accountNames ?? []
  );
}
