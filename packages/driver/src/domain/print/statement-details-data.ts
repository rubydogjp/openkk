import {
  fixedAssetStatusRequiresDisposal,
  type FixedAsset,
} from "../assist/fixed-asset-data.js";
import {
  computeFixedAssetPeriodDepreciation,
  depreciationTermsOf,
  formatDepreciationRate,
  isDepreciatedByTheLedger,
  monthsUsedInPeriod,
} from "../assist/fixed-asset-depreciation.js";
import {
  businessShareOfAmount,
  businessShareOfLines,
  excludeBusinessRateTransfer,
  type EntryLine,
  type EntryRecord,
} from "../entries/entry-record.js";
import {
  depreciatedFixedAssetIdOf,
  FIXED_ASSET_DEPRECIATION_DESCRIPTION_SUFFIX,
  fixedAssetDescription,
} from "../entries/virtual-entries.js";
import {
  formatBusinessRatePercent,
  parseAmount,
} from "../shared/parse-utils.js";
import {
  accountNamesOfProfitAndLossRow,
  PROFIT_AND_LOSS_ROWS,
  type ProfitAndLossLayout,
} from "../shared/profit-and-loss-layout.js";
import { compareNames } from "./fs-data.js";

const REDUCED_TAX_RATE_CATEGORY_ID = "tax_8";
export const PARTNERS_LISTED_ON_THE_FORM = 4;
const STRAIGHT_LINE_METHOD_LABEL = "定額法";
const SOLD_NOTE = "売却";
const DISPOSED_NOTE = "廃棄";
const ERAS = [
  { name: "令和", firstDay: "2019-05-01", yearOffset: 2018 },
  { name: "平成", firstDay: "1989-01-08", yearOffset: 1988 },
] as const;
const FIRST_YEAR_OF_AN_ERA = "元";

export type StatementDetailsMonth = {
  label: string;
  sales: number;
  purchases: number;
};

export type StatementDetailsMonthlyTable = {
  months: StatementDetailsMonth[];
  otherRevenue: number;
  salesTotal: number;
  purchasesTotal: number;
  reducedRateSales: number;
  reducedRatePurchases: number;
};

export type StatementDetailsPartner = { name: string; amount: number };

export type StatementDetailsPartners = {
  listed: StatementDetailsPartner[];
  others: number;
  total: number;
};

export type StatementDetailsDepreciationRow = {
  name: string;
  acquiredIn: string;
  acquisitionCost: number;
  depreciationBase: number;
  method: string;
  usefulLife: number;
  rate: string;
  monthsUsed: number;
  ordinaryDepreciation: number;
  depreciationTotal: number;
  businessRatePercent: string;
  expenseAmount: number;
  bookValueAtTheEnd: number;
  note: string;
};

export type StatementDetailsJournaledDepreciationRow = {
  name: string;
  depreciationTotal: number;
  businessRatePercent: string;
  expenseAmount: number;
};

export type StatementDetailsDepreciationTotals = {
  ordinaryDepreciation: number;
  depreciationTotal: number;
  expenseAmount: number;
  bookValueAtTheEnd: number;
};

export type StatementDetails = {
  monthly: StatementDetailsMonthlyTable;
  salesByPartner: StatementDetailsPartners;
  purchasesByPartner: StatementDetailsPartners;
  depreciationRows: StatementDetailsDepreciationRow[];
  journaledDepreciationRows: StatementDetailsJournaledDepreciationRow[];
  depreciationTotals: StatementDetailsDepreciationTotals;
  incomeForTheBlueReturnDeduction: number;
};

type LineKind = "sales" | "otherRevenue" | "purchases" | "depreciation";

export function computeStatementDetails(input: {
  entries: EntryRecord[];
  assets: FixedAsset[];
  periodStartDate: string;
  periodEndDate: string;
  profitAndLoss: ProfitAndLossLayout;
  incomeBeforeTheBlueReturnDeduction: number;
}): StatementDetails {
  const kindOf = lineKindsOf(input.profitAndLoss);
  const monthTotals = new Map<string, { sales: number; purchases: number }>(
    monthKeysBetween(input.periodStartDate, input.periodEndDate).map((key) => [
      key,
      { sales: 0, purchases: 0 },
    ]),
  );
  const salesByPartner = new Map<string, number>();
  const purchasesByPartner = new Map<string, number>();
  let otherRevenue = 0;
  let salesTotal = 0;
  let purchasesTotal = 0;
  let reducedRateSales = 0;
  let reducedRatePurchases = 0;
  const journaledDepreciation = new Map<
    string,
    StatementDetailsJournaledDepreciationRow
  >();
  const ledgerAssets = input.assets.filter(isDepreciatedByTheLedger);
  const assetOfDepreciation = depreciatedAssetsOfEntries(
    input.entries,
    input.assets,
    input.periodStartDate,
    input.periodEndDate,
  );

  for (const entry of excludeBusinessRateTransfer(input.entries)) {
    const monthKey = entry.date.slice(0, 7);
    const depreciatedAsset = assetOfDepreciation.get(entry) ?? null;
    const byTheLedger =
      depreciatedAsset != null && isDepreciatedByTheLedger(depreciatedAsset);
    const sharedLines = businessShareOfLines(entry.lines, entry.businessRate);
    for (const [index, line] of sharedLines.entries()) {
      const kind = kindOf(line);
      if (kind == null) continue;
      const amount = signedAmountOf(line, kind);
      if (kind === "depreciation") {
        if (byTheLedger) continue;
        addJournaledDepreciation(
          journaledDepreciation,
          entry,
          signedAmountOf(entry.lines[index]!, kind),
          amount,
        );
        continue;
      }
      const reducedRate = line.taxCategoryId === REDUCED_TAX_RATE_CATEGORY_ID;
      const partner = line.partnerName?.trim() ?? "";
      if (kind === "otherRevenue") {
        otherRevenue += amount;
        salesTotal += amount;
        if (reducedRate) reducedRateSales += amount;
        continue;
      }
      const month = monthTotals.get(monthKey) ?? { sales: 0, purchases: 0 };
      monthTotals.set(monthKey, month);
      if (kind === "sales") {
        month.sales += amount;
        salesTotal += amount;
        if (reducedRate) reducedRateSales += amount;
        if (partner !== "") addTo(salesByPartner, partner, amount);
      } else {
        month.purchases += amount;
        purchasesTotal += amount;
        if (reducedRate) reducedRatePurchases += amount;
        if (partner !== "") addTo(purchasesByPartner, partner, amount);
      }
    }
  }

  const depreciationRows = ledgerAssets
    .sort(
      (left, right) =>
        left.acquisitionDate.localeCompare(right.acquisitionDate) ||
        compareNames(left.name, right.name),
    )
    .map((asset) =>
      depreciationRowOf(asset, input.periodStartDate, input.periodEndDate),
    );
  const journaledDepreciationRows = [...journaledDepreciation.values()].filter(
    (row) => row.depreciationTotal !== 0 || row.expenseAmount !== 0,
  );
  const journaledDepreciationTotal = sumOf(
    journaledDepreciationRows,
    "depreciationTotal",
  );

  return {
    monthly: {
      months: monthRowsOf(monthTotals),
      otherRevenue,
      salesTotal,
      purchasesTotal,
      reducedRateSales,
      reducedRatePurchases,
    },
    salesByPartner: partnersOf(salesByPartner, salesTotal),
    purchasesByPartner: partnersOf(purchasesByPartner, purchasesTotal),
    depreciationRows,
    journaledDepreciationRows,
    depreciationTotals: {
      ordinaryDepreciation:
        sumOf(depreciationRows, "ordinaryDepreciation") +
        journaledDepreciationTotal,
      depreciationTotal:
        sumOf(depreciationRows, "depreciationTotal") +
        journaledDepreciationTotal,
      expenseAmount:
        sumOf(depreciationRows, "expenseAmount") +
        sumOf(journaledDepreciationRows, "expenseAmount"),
      bookValueAtTheEnd: sumOf(depreciationRows, "bookValueAtTheEnd"),
    },
    incomeForTheBlueReturnDeduction: Math.max(
      0,
      input.incomeBeforeTheBlueReturnDeduction,
    ),
  };
}

function lineKindsOf(
  layout: ProfitAndLossLayout,
): (line: EntryLine) => LineKind | null {
  const rowNames = (row: number) =>
    new Set(accountNamesOfProfitAndLossRow(layout, row));
  const sales = rowNames(PROFIT_AND_LOSS_ROWS.sales);
  const depreciation = rowNames(PROFIT_AND_LOSS_ROWS.depreciation);
  const badDebtReversal = rowNames(PROFIT_AND_LOSS_ROWS.badDebtReversal);
  const inventories = new Set([
    ...rowNames(PROFIT_AND_LOSS_ROWS.openingInventory),
    ...rowNames(PROFIT_AND_LOSS_ROWS.closingInventory),
  ]);
  return (line) => {
    if (line.accountType === "revenue") {
      if (badDebtReversal.has(line.accountName)) return null;
      return sales.has(line.accountName) ? "sales" : "otherRevenue";
    }
    if (
      line.accountType === "cost_of_sales" &&
      !inventories.has(line.accountName)
    ) {
      return "purchases";
    }
    if (line.accountType === "expense" && depreciation.has(line.accountName)) {
      return "depreciation";
    }
    return null;
  };
}

function signedAmountOf(line: EntryLine, kind: LineKind): number {
  const amount = parseAmount(line.amount);
  const increases =
    kind === "purchases" || kind === "depreciation" ? "debit" : "credit";
  return line.side === increases ? amount : -amount;
}

function addTo(totals: Map<string, number>, key: string, amount: number) {
  totals.set(key, (totals.get(key) ?? 0) + amount);
}

function addJournaledDepreciation(
  rows: Map<string, StatementDetailsJournaledDepreciationRow>,
  entry: EntryRecord,
  depreciation: number,
  expense: number,
) {
  const businessRatePercent = formatBusinessRatePercent(entry.businessRate);
  const key = JSON.stringify([entry.description, businessRatePercent]);
  const row = rows.get(key);
  rows.set(key, {
    name: entry.description,
    depreciationTotal: (row?.depreciationTotal ?? 0) + depreciation,
    businessRatePercent,
    expenseAmount: (row?.expenseAmount ?? 0) + expense,
  });
}

function monthKeysBetween(startDate: string, endDate: string): string[] {
  const keys: string[] = [];
  let year = Number(startDate.slice(0, 4));
  let month = Number(startDate.slice(5, 7));
  const lastKey = endDate.slice(0, 7);
  while (keys.length === 0 || keys[keys.length - 1]! < lastKey) {
    keys.push(
      `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`,
    );
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

function monthRowsOf(
  totals: ReadonlyMap<string, { sales: number; purchases: number }>,
): StatementDetailsMonth[] {
  const keys = [...totals.keys()].sort();
  const monthNumbers = keys.map((key) => Number(key.slice(5, 7)));
  const repeatsAMonth = new Set(monthNumbers).size < monthNumbers.length;
  return keys.map((key) => {
    const month = Number(key.slice(5, 7));
    return {
      label: repeatsAMonth
        ? `${Number(key.slice(0, 4))}年${month}月`
        : `${month}月`,
      ...totals.get(key)!,
    };
  });
}

function partnersOf(
  amounts: ReadonlyMap<string, number>,
  total: number,
): StatementDetailsPartners {
  const listed = [...amounts]
    .filter(([, amount]) => amount > 0)
    .sort(
      (left, right) => right[1] - left[1] || compareNames(left[0], right[0]),
    )
    .slice(0, PARTNERS_LISTED_ON_THE_FORM)
    .map(([name, amount]) => ({ name, amount }));
  return {
    listed,
    others: total - listed.reduce((sum, partner) => sum + partner.amount, 0),
    total,
  };
}

function creditedLineOf(entry: EntryRecord): EntryLine | null {
  return entry.lines.find((line) => line.side === "credit") ?? null;
}

function depreciatedAssetsOfEntries(
  entries: ReadonlyArray<EntryRecord>,
  assets: ReadonlyArray<FixedAsset>,
  periodStartDate: string,
  periodEndDate: string,
): Map<EntryRecord, FixedAsset> {
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const found = new Map<EntryRecord, FixedAsset>();
  const unmatched: EntryRecord[] = [];
  for (const entry of entries) {
    const assetId =
      entry.localId == null ? null : depreciatedFixedAssetIdOf(entry.localId);
    if (assetId == null) continue;
    const asset = assetsById.get(assetId);
    if (asset == null) unmatched.push(entry);
    else found.set(entry, asset);
  }
  const renumbered = new Set(
    assets.filter((asset) => ![...found.values()].includes(asset)),
  );
  const namedIn = (entry: EntryRecord, asset: FixedAsset) =>
    entry.description ===
    fixedAssetDescription(
      asset.name,
      FIXED_ASSET_DEPRECIATION_DESCRIPTION_SUFFIX,
    );
  const amountOfTheLedgerIn = (entry: EntryRecord, asset: FixedAsset) =>
    isDepreciatedByTheLedger(asset) &&
    parseAmount(creditedLineOf(entry)?.amount ?? "") ===
      depreciationRowOf(asset, periodStartDate, periodEndDate)
        .depreciationTotal;
  const matchesFromTheStrongest: ReadonlyArray<
    (entry: EntryRecord, asset: FixedAsset) => boolean
  > = [
    (entry, asset) =>
      namedIn(entry, asset) && amountOfTheLedgerIn(entry, asset),
    namedIn,
    amountOfTheLedgerIn,
  ];
  for (const matches of matchesFromTheStrongest) {
    for (const entry of unmatched) {
      if (found.has(entry)) continue;
      const asset =
        [...renumbered].find(
          (candidate) =>
            creditedLineOf(entry)?.bookAccountId === candidate.bookAccountId &&
            matches(entry, candidate),
        ) ?? null;
      if (asset == null) continue;
      renumbered.delete(asset);
      found.set(entry, asset);
    }
  }
  return found;
}

function depreciationRowOf(
  asset: FixedAsset,
  periodStartDate: string,
  periodEndDate: string,
): StatementDetailsDepreciationRow {
  const disposedOn = fixedAssetStatusRequiresDisposal(asset.status)
    ? asset.disposalDate
    : null;
  const asOf = disposedOn ?? periodEndDate;
  const { depreciation, bookValue } = computeFixedAssetPeriodDepreciation(
    depreciationTermsOf(asset),
    periodStartDate,
    asOf,
  );
  return {
    name: asset.name,
    acquiredIn: japaneseEraYearMonth(asset.acquisitionDate),
    acquisitionCost: asset.acquisitionCost,
    depreciationBase: asset.acquisitionCost,
    method: STRAIGHT_LINE_METHOD_LABEL,
    usefulLife: asset.usefulLife,
    rate: formatDepreciationRate(asset.depreciationRate),
    monthsUsed: monthsUsedInPeriod(
      asset.acquisitionDate,
      periodStartDate,
      asOf,
    ),
    ordinaryDepreciation: depreciation,
    depreciationTotal: depreciation,
    businessRatePercent: formatBusinessRatePercent(asset.businessRate),
    expenseAmount: businessShareOfAmount(depreciation, asset.businessRate),
    bookValueAtTheEnd: bookValue,
    note:
      disposedOn == null
        ? ""
        : `${Number(disposedOn.slice(5, 7))}月${Number(disposedOn.slice(8, 10))}日 ${asset.status === "sold" ? SOLD_NOTE : DISPOSED_NOTE}`,
  };
}

export function japaneseEraYearMonth(isoDate: string): string {
  const era = ERAS.find((candidate) => isoDate >= candidate.firstDay);
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  if (era == null) return `${year}年${month}月`;
  const eraYear = year - era.yearOffset;
  return `${era.name}${eraYear === 1 ? FIRST_YEAR_OF_AN_ERA : eraYear}年${month}月`;
}

function sumOf<Key extends string>(
  rows: ReadonlyArray<Record<Key, number>>,
  key: Key,
): number {
  return rows.reduce((sum, row) => sum + row[key], 0);
}
