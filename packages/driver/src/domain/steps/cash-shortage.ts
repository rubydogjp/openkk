import { withClosingVirtualEntries } from "../entries/virtual-entries.js";
import type { FiscalPeriodReportInput } from "../print/fiscal-period-reports.js";
import { openingBalancesByRow } from "../print/fs-data.js";
import {
  balanceSheetLayoutOf,
  balanceSheetRowLabel,
  formatSignedAmountText,
} from "../shared/balance-sheet-layout.js";
import { parseAmount } from "../shared/parse-utils.js";

const CASH_ROW_LABEL = "現金";

export type CashShortage = { date: string; balance: number };

export function firstCashShortage(
  input: FiscalPeriodReportInput,
): CashShortage | null {
  const { fiscalPeriod } = input;
  const balanceSheet = balanceSheetLayoutOf(fiscalPeriod.masterSetId);
  const opening = openingBalancesByRow(
    balanceSheet,
    fiscalPeriod.opening.balanceLines,
  );
  const changeByDate = new Map<string, number>([
    [
      fiscalPeriod.startDate,
      (opening.assets.get(CASH_ROW_LABEL) ?? 0) -
        (opening.liabilities.get(CASH_ROW_LABEL) ?? 0),
    ],
  ]);
  const entries = withClosingVirtualEntries({
    fiscalPeriodId: fiscalPeriod.id,
    masterSetId: fiscalPeriod.masterSetId,
    phase: fiscalPeriod.phase,
    periodStartDate: fiscalPeriod.startDate,
    periodEndDate: fiscalPeriod.endDate,
    entries: input.entries,
    assets: input.assets,
    carryovers: input.carryovers,
  });
  for (const entry of entries) {
    for (const line of entry.lines) {
      if (
        line.accountType !== "asset" ||
        balanceSheetRowLabel(balanceSheet, "asset", line.accountName) !==
          CASH_ROW_LABEL
      ) {
        continue;
      }
      const amount = parseAmount(line.amount);
      changeByDate.set(
        entry.date,
        (changeByDate.get(entry.date) ?? 0) +
          (line.side === "debit" ? amount : -amount),
      );
    }
  }
  let balance = 0;
  for (const date of [...changeByDate.keys()].sort()) {
    balance += changeByDate.get(date) ?? 0;
    if (balance < 0) return { date, balance };
  }
  return null;
}

export function cashShortageMessage(shortage: CashShortage): string {
  return `現金の残高が ${shortage.date} に ${formatSignedAmountText(shortage.balance)} 円になります。入金の記録の不足や、支払いの重複がないか確認してください。`;
}
