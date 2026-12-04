import type { EntryRecord } from "../entries/entry-record.js";
import type { OpeningBalanceLine } from "../shared/models.js";
import { parseAmount } from "../shared/parse-utils.js";
import {
  ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS,
  balanceAccountLabel,
  isNegativeCapitalLine,
  OPENING_EQUITY_LABELS,
  balanceSheetExtraSlotCount,
  balanceSheetRowLabel,
  type BalanceSheetLayout,
  type BalanceSheetSlot,
} from "../shared/balance-sheet-layout.js";
import {
  accountNamesOfProfitAndLossRow,
  PROFIT_AND_LOSS_ROWS,
  profitAndLossRowOf,
  type ProfitAndLossLayout,
} from "../shared/profit-and-loss-layout.js";

export type FsBsRow = {
  assetLabel: string;
  assetOpening: number | null;
  assetClosing: number | null;
  liabilityLabel: string;
  liabilityOpening: number | null;
  liabilityClosing: number | null;
};

export type FsExpenseWriteIn = { row: number; label: string; amount: number };

export type FsSummary = {
  revenue: number;
  expenses: number;
  profit: number;
  assets: number;
  liabilities: number;
  equity: number;
};

export type FsAggregate = {
  amounts: Record<number, number | null>;
  accountNamesByRow: Record<number, string>;
  bsRows: FsBsRow[];
  expenseWriteIns: FsExpenseWriteIn[];
  summary: FsSummary;
};

const ACCOUNT_NAME_SEPARATOR = "・";

const NAMED_EXPENSE_ROWS = Array.from(
  {
    length:
      PROFIT_AND_LOSS_ROWS.lastNamedExpense -
      PROFIT_AND_LOSS_ROWS.firstNamedExpense +
      1,
  },
  (_, index) => PROFIT_AND_LOSS_ROWS.firstNamedExpense + index,
);

function addAmount(map: Map<string, number>, name: string, delta: number) {
  if (!name) return;
  map.set(name, (map.get(name) ?? 0) + delta);
}

function sumValues(map: Map<string, number>): number {
  let total = 0;
  for (const value of map.values()) total += value;
  return total;
}

function sumByNames(
  map: Map<string, number>,
  names: readonly string[],
): number {
  return names.reduce((total, name) => total + (map.get(name) ?? 0), 0);
}

function nonZeroOrNull(value: number): number | null {
  return value === 0 ? null : value;
}

type BalanceSheetCells = [string, number | null, number | null];

type BalanceSheetItem = { name: string; opening: number; closing: number };

function balanceCells(
  label: string,
  opening: number,
  closing: number,
): BalanceSheetCells {
  return [label, nonZeroOrNull(opening), nonZeroOrNull(closing)];
}

function extraCells(item: BalanceSheetItem | null): BalanceSheetCells {
  return item == null
    ? ["", null, null]
    : balanceCells(item.name, item.opening, item.closing);
}

export function compareNames(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function fitToSlots(
  items: BalanceSheetItem[],
  slotCount: number,
): BalanceSheetItem[] {
  const shown = items
    .filter((item) => item.opening !== 0 || item.closing !== 0)
    .sort(
      (left, right) =>
        Math.abs(right.closing) - Math.abs(left.closing) ||
        Math.abs(right.opening) - Math.abs(left.opening) ||
        compareNames(left.name, right.name),
    );
  if (shown.length <= slotCount) return shown;
  const overflow = shown.slice(slotCount - 1);
  return [
    ...shown.slice(0, slotCount - 1),
    {
      name: "その他",
      opening: overflow.reduce((sum, item) => sum + item.opening, 0),
      closing: overflow.reduce((sum, item) => sum + item.closing, 0),
    },
  ];
}

function bsRow(
  [assetLabel, assetOpening, assetClosing]: BalanceSheetCells,
  [liabilityLabel, liabilityOpening, liabilityClosing]: BalanceSheetCells,
): FsBsRow {
  return {
    assetLabel,
    assetOpening,
    assetClosing,
    liabilityLabel,
    liabilityOpening,
    liabilityClosing,
  };
}

export type OpeningBalancesByName = {
  assets: Map<string, number>;
  liabilities: Map<string, number>;
  equity: Map<string, number>;
};

export function openingBalancesByName(
  openingBalanceLines: ReadonlyArray<{ accountId: string; amount: number }>,
): OpeningBalancesByName {
  const assets = new Map<string, number>();
  const liabilities = new Map<string, number>();
  const equity = new Map<string, number>();
  for (const line of openingBalanceLines) {
    const name = line.accountId.slice(2);
    if (line.accountId.startsWith("a:")) {
      if (isNegativeCapitalLine(line)) {
        addAmount(equity, name, -line.amount);
      } else {
        assets.set(name, line.amount);
      }
    } else if (line.accountId.startsWith("l:")) {
      if (OPENING_EQUITY_LABELS.has(name)) addAmount(equity, name, line.amount);
      else liabilities.set(name, line.amount);
    }
  }
  return { assets, liabilities, equity };
}

export function openingBalancesByRow(
  balanceSheet: BalanceSheetLayout,
  openingBalanceLines: ReadonlyArray<{ accountId: string; amount: number }>,
): OpeningBalancesByName {
  const balances = openingBalancesByName(openingBalanceLines);
  foldSharedBalanceSheetRows(
    balanceSheet,
    balances.assets,
    balances.liabilities,
  );
  return balances;
}

function foldSharedBalanceSheetRows(
  balanceSheet: BalanceSheetLayout,
  assets: Map<string, number>,
  liabilities: Map<string, number>,
): void {
  for (const row of balanceSheet.rows) {
    for (const slot of [row.asset, row.liability]) {
      if (slot.kind !== "account" || slot.accountNames.length < 2) continue;
      const names = slot.accountNames;
      if (!names.some((name) => assets.has(name) || liabilities.has(name))) {
        continue;
      }
      const netAsset =
        sumByNames(assets, names) - sumByNames(liabilities, names);
      for (const name of names) {
        assets.delete(name);
        liabilities.delete(name);
      }
      if (netAsset > 0) assets.set(slot.label, netAsset);
      if (netAsset < 0) liabilities.set(slot.label, -netAsset);
    }
  }
}

function reclassifyContraryBalances(
  assets: Map<string, number>,
  liabilities: Map<string, number>,
): void {
  const names = new Set([...assets.keys(), ...liabilities.keys()]);
  for (const name of names) {
    const netAsset = (assets.get(name) ?? 0) - (liabilities.get(name) ?? 0);
    assets.delete(name);
    liabilities.delete(name);
    if (netAsset > 0) assets.set(name, netAsset);
    if (netAsset < 0) liabilities.set(name, Math.abs(netAsset));
  }
}

export function computeFsAggregate({
  entries,
  openingBalanceLines,
  balanceSheet,
  profitAndLoss,
}: {
  entries: EntryRecord[];
  openingBalanceLines: OpeningBalanceLine[];
  balanceSheet: BalanceSheetLayout;
  profitAndLoss: ProfitAndLossLayout;
}): FsAggregate {
  const revenueByName = new Map<string, number>();
  const expenseByName = new Map<string, number>();
  const costOfSalesByName = new Map<string, number>();
  const assetNetByName = new Map<string, number>();
  const liabilityNetByName = new Map<string, number>();
  const equityNetByName = new Map<string, number>();

  for (const entry of entries) {
    for (const line of entry.lines) {
      const amount = parseAmount(line.amount);
      const sign = line.side === "debit" ? 1 : -1;

      if (line.accountType === "revenue") {
        addAmount(revenueByName, line.accountName, -sign * amount);
      }
      if (line.accountType === "expense") {
        addAmount(expenseByName, line.accountName, sign * amount);
      }
      if (line.accountType === "cost_of_sales") {
        addAmount(costOfSalesByName, line.accountName, sign * amount);
      }
      if (line.accountType === "asset") {
        addAmount(assetNetByName, line.accountName, sign * amount);
      }
      if (line.accountType === "liability") {
        addAmount(liabilityNetByName, line.accountName, -sign * amount);
      }
      if (line.accountType === "equity") {
        addAmount(equityNetByName, line.accountName, -sign * amount);
      }
    }
  }

  const {
    assets: assetOpeningByName,
    liabilities: liabilityOpeningByName,
    equity: equityOpeningByName,
  } = openingBalancesByName(openingBalanceLines);

  function closingMap(
    opening: Map<string, number>,
    net: Map<string, number>,
  ): Map<string, number> {
    const result = new Map<string, number>(opening);
    for (const [name, value] of net) {
      result.set(name, (result.get(name) ?? 0) + value);
    }
    return result;
  }
  const assetClosingByName = closingMap(assetOpeningByName, assetNetByName);
  const liabilityClosingByName = closingMap(
    liabilityOpeningByName,
    liabilityNetByName,
  );
  const equityClosingByName = closingMap(equityOpeningByName, equityNetByName);
  foldSharedBalanceSheetRows(
    balanceSheet,
    assetOpeningByName,
    liabilityOpeningByName,
  );
  foldSharedBalanceSheetRows(
    balanceSheet,
    assetClosingByName,
    liabilityClosingByName,
  );
  reclassifyContraryBalances(assetClosingByName, liabilityClosingByName);

  const revenueTotal = sumValues(revenueByName);
  const costOfSalesTotal = sumValues(costOfSalesByName);
  const expensesTotal = sumValues(expenseByName);
  const grossProfit = revenueTotal - costOfSalesTotal;
  const profit = grossProfit - expensesTotal;
  const sumOfRow = (amountsByName: Map<string, number>, row: number): number =>
    sumByNames(
      amountsByName,
      accountNamesOfProfitAndLossRow(profitAndLoss, row),
    );
  const badDebtReversal = sumOfRow(
    revenueByName,
    PROFIT_AND_LOSS_ROWS.badDebtReversal,
  );
  const badDebtProvision = sumOfRow(
    expenseByName,
    PROFIT_AND_LOSS_ROWS.badDebtProvision,
  );
  const familyEmployeeSalary = sumOfRow(
    expenseByName,
    PROFIT_AND_LOSS_ROWS.familyEmployeeSalary,
  );
  const salesForDisplay = revenueTotal - badDebtReversal;
  const grossProfitForDisplay = salesForDisplay - costOfSalesTotal;
  const operatingExpensesForDisplay =
    expensesTotal - badDebtProvision - familyEmployeeSalary;
  const ordinaryIncomeForDisplay =
    grossProfitForDisplay - operatingExpensesForDisplay;
  const reversalSubtotal = badDebtReversal;
  const provisionSubtotal = familyEmployeeSalary + badDebtProvision;

  const allowanceOpeningBalance =
    (liabilityOpeningByName.get(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS) ?? 0) -
    (assetOpeningByName.get(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS) ?? 0);
  const allowanceClosingBalance =
    (liabilityClosingByName.get(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS) ?? 0) -
    (assetClosingByName.get(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS) ?? 0);
  assetOpeningByName.delete(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS);
  assetClosingByName.delete(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS);
  liabilityOpeningByName.delete(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS);
  liabilityClosingByName.delete(ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS);
  const allowanceOpening = Math.max(0, allowanceOpeningBalance);
  const allowanceClosing = Math.max(0, allowanceClosingBalance);
  if (allowanceOpeningBalance < 0) {
    assetOpeningByName.set(
      ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS,
      Math.abs(allowanceOpeningBalance),
    );
  }
  if (allowanceClosingBalance < 0) {
    assetClosingByName.set(
      ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS,
      Math.abs(allowanceClosingBalance),
    );
  }

  const openingInventoryAmount = sumOfRow(
    costOfSalesByName,
    PROFIT_AND_LOSS_ROWS.openingInventory,
  );
  const closingInventoryAmount = -sumOfRow(
    costOfSalesByName,
    PROFIT_AND_LOSS_ROWS.closingInventory,
  );
  const purchasesAmount =
    costOfSalesTotal - openingInventoryAmount + closingInventoryAmount;

  const writeInCandidates = [...expenseByName.entries()]
    .filter(
      ([name, value]) =>
        value !== 0 &&
        profitAndLossRowOf(profitAndLoss, "expense", name) == null,
    )
    .sort(
      (left, right) => right[1] - left[1] || compareNames(left[0], right[0]),
    );
  const writeInRows = PROFIT_AND_LOSS_ROWS.expenseWriteIns;
  const expenseWriteIns: FsExpenseWriteIn[] = writeInCandidates
    .slice(0, writeInRows.length)
    .map(([label, amount], slot) => ({
      row: writeInRows[slot]!,
      label,
      amount,
    }));
  const writeInOverflow = writeInCandidates
    .slice(writeInRows.length)
    .reduce((sum, [, value]) => sum + value, 0);
  const miscTotal =
    sumOfRow(expenseByName, PROFIT_AND_LOSS_ROWS.miscellaneousExpense) +
    writeInOverflow;
  const writeInAmount = (row: number): number | null =>
    expenseWriteIns.find((writeIn) => writeIn.row === row)?.amount ?? null;

  const rows = PROFIT_AND_LOSS_ROWS;
  const amounts: Record<number, number | null> = {
    [rows.sales]: nonZeroOrNull(salesForDisplay),
    [rows.openingInventory]: nonZeroOrNull(openingInventoryAmount),
    [rows.purchases]: nonZeroOrNull(purchasesAmount),
    [rows.costOfSalesSubtotal]: openingInventoryAmount + purchasesAmount,
    [rows.closingInventory]: nonZeroOrNull(closingInventoryAmount),
    [rows.costOfSales]: costOfSalesTotal,
    [rows.grossProfit]: grossProfitForDisplay,
    ...Object.fromEntries(
      NAMED_EXPENSE_ROWS.map((row) => [
        row,
        nonZeroOrNull(sumOfRow(expenseByName, row)),
      ]),
    ),
    ...Object.fromEntries(writeInRows.map((row) => [row, writeInAmount(row)])),
    [rows.miscellaneousExpense]: nonZeroOrNull(miscTotal),
    [rows.expensesTotal]: operatingExpensesForDisplay,
    [rows.ordinaryIncome]: ordinaryIncomeForDisplay,
    [rows.badDebtReversal]: nonZeroOrNull(badDebtReversal),
    ...Object.fromEntries(rows.reversalWriteIns.map((row) => [row, null])),
    [rows.reversalsTotal]: reversalSubtotal,
    [rows.familyEmployeeSalary]: nonZeroOrNull(familyEmployeeSalary),
    [rows.badDebtProvision]: nonZeroOrNull(badDebtProvision),
    ...Object.fromEntries(rows.provisionWriteIns.map((row) => [row, null])),
    [rows.provisionsTotal]: provisionSubtotal,
    [rows.incomeBeforeTheBlueReturnDeduction]: profit,
  };

  const assetExtras = fitToSlots(
    [...new Set([...assetOpeningByName.keys(), ...assetClosingByName.keys()])]
      .filter(
        (name) => balanceSheetRowLabel(balanceSheet, "asset", name) == null,
      )
      .map((name) => ({
        name: balanceAccountLabel(balanceSheet, name),
        opening: assetOpeningByName.get(name) ?? 0,
        closing: assetClosingByName.get(name) ?? 0,
      })),
    balanceSheetExtraSlotCount(balanceSheet, "asset"),
  );
  const liabilityExtras = fitToSlots(
    [
      ...new Set([
        ...liabilityOpeningByName.keys(),
        ...liabilityClosingByName.keys(),
        ...equityOpeningByName.keys(),
        ...equityClosingByName.keys(),
      ]),
    ]
      .filter(
        (name) => balanceSheetRowLabel(balanceSheet, "liability", name) == null,
      )
      .map((name) => ({
        name: balanceAccountLabel(balanceSheet, name),
        opening:
          (liabilityOpeningByName.get(name) ?? 0) +
          (equityOpeningByName.get(name) ?? 0),
        closing:
          (liabilityClosingByName.get(name) ?? 0) +
          (equityClosingByName.get(name) ?? 0),
      })),
    balanceSheetExtraSlotCount(balanceSheet, "liability"),
  );

  const openingAssetsTotal = sumValues(assetOpeningByName);
  const openingLiabilitiesTotal =
    sumValues(liabilityOpeningByName) +
    sumValues(equityOpeningByName) +
    allowanceOpening;
  const assetsTotal = sumValues(assetClosingByName);
  const liabilitiesAndEquityTotal =
    sumValues(liabilityClosingByName) +
    sumValues(equityClosingByName) +
    profit +
    allowanceClosing;

  const assetCells = (slot: BalanceSheetSlot) => {
    if (slot.kind !== "account") return extraCells(assetExtras.shift() ?? null);
    const names = slot.accountNames;
    return balanceCells(
      slot.label,
      sumByNames(assetOpeningByName, names),
      sumByNames(assetClosingByName, names),
    );
  };
  const liabilityCells = (slot: BalanceSheetSlot) => {
    if (slot.kind === "profit") {
      return balanceCells("青色申告特別控除前の所得金額", 0, profit);
    }
    if (slot.kind === "extra")
      return extraCells(liabilityExtras.shift() ?? null);
    if (slot.label === ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS) {
      return balanceCells(slot.label, allowanceOpening, allowanceClosing);
    }
    const names = slot.accountNames;
    return balanceCells(
      slot.label,
      sumByNames(liabilityOpeningByName, names) +
        sumByNames(equityOpeningByName, names),
      sumByNames(liabilityClosingByName, names) +
        sumByNames(equityClosingByName, names),
    );
  };

  const bsRows: FsBsRow[] = balanceSheet.rows.map(({ asset, liability }) =>
    bsRow(assetCells(asset), liabilityCells(liability)),
  );
  bsRows.push(
    bsRow(
      balanceCells("合計", openingAssetsTotal, assetsTotal),
      balanceCells("合計", openingLiabilitiesTotal, liabilitiesAndEquityTotal),
    ),
  );

  const summary: FsSummary = {
    revenue: revenueTotal,
    expenses: costOfSalesTotal + expensesTotal,
    profit,
    assets: assetsTotal,
    liabilities: sumValues(liabilityClosingByName) + allowanceClosing,
    equity: sumValues(equityClosingByName) + profit,
  };

  return {
    amounts,
    accountNamesByRow: Object.fromEntries(
      profitAndLoss.rows.map(({ row, accountNames }) => [
        row,
        accountNames.join(ACCOUNT_NAME_SEPARATOR),
      ]),
    ),
    bsRows,
    expenseWriteIns,
    summary,
  };
}
