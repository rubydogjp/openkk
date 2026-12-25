import type { FixedAsset } from "../assist/fixed-asset-data.js";
import type { OpeningCarryoverRecord } from "../assist/opening-carryover.js";
import type { EntryRecord } from "../entries/entry-record.js";
import {
  buildClosingVirtualEntries,
  isMaterializedVirtualEntry,
  withClosingVirtualEntries,
} from "../entries/virtual-entries.js";
import { balanceSheetLayoutOf } from "../shared/balance-sheet-layout.js";
import {
  PROFIT_AND_LOSS_ROWS,
  profitAndLossLayoutOf,
} from "../shared/profit-and-loss-layout.js";
import type { FiscalPeriodPhase } from "../shared/models.js";
import { buildFinancialStatementsDocument } from "./financial-statements-print.js";
import { computeFsAggregate, type FsAggregate } from "./fs-data.js";
import { buildGeneralLedgerDocument } from "./general-ledger-print.js";
import { buildJournalDocument } from "./journal-print.js";
import { buildPrintHeading } from "./print-heading.js";
import {
  computeStatementDetails,
  type StatementDetails,
} from "./statement-details-data.js";
import {
  buildStatementDetailsDocument,
  STATEMENT_DETAILS_TITLE,
} from "./statement-details-print.js";

export const FISCAL_PERIOD_REPORT_KINDS = [
  "journal",
  "generalLedger",
  "financialStatements",
  "statementDetails",
] as const;

export type FiscalPeriodReportKind =
  (typeof FISCAL_PERIOD_REPORT_KINDS)[number];

export const FISCAL_PERIOD_REPORT_LABELS: Record<
  FiscalPeriodReportKind,
  { name: string; description: string }
> = {
  journal: {
    name: "仕訳帳",
    description: "日付順に並んだ、すべての取引記録",
  },
  generalLedger: {
    name: "総勘定元帳",
    description: "勘定科目ごとにまとめた取引記録",
  },
  financialStatements: {
    name: "財務諸表",
    description: "一般に P/L・B/S と呼ばれる書類",
  },
  statementDetails: {
    name: STATEMENT_DETAILS_TITLE,
    description:
      "青色申告決算書の 2・3 ページの表 (月別の売上と仕入・減価償却など)",
  },
};

export type FiscalPeriodReportInput = {
  fiscalPeriod: {
    id: string;
    name: string;
    phase: FiscalPeriodPhase;
    startDate: string;
    endDate: string;
    masterSetId: string;
    opening: {
      balanceLines: Array<{ id: string; accountId: string; amount: number }>;
    };
  };
  entries: EntryRecord[];
  assets: FixedAsset[];
  carryovers: OpeningCarryoverRecord[];
};

export function isProvisionalReport(phase: FiscalPeriodPhase): boolean {
  return phase !== "post_closing";
}

export function buildFiscalPeriodReport(
  kind: FiscalPeriodReportKind,
  input: FiscalPeriodReportInput,
  preparedOn: Date,
): string {
  const { fiscalPeriod } = input;
  const heading = buildPrintHeading({
    fiscalPeriodName: fiscalPeriod.name,
    startDate: fiscalPeriod.startDate,
    endDate: fiscalPeriod.endDate,
    preparedOn,
    provisional: isProvisionalReport(fiscalPeriod.phase),
  });
  const entries = entriesOfReport(input);
  const openingBalanceLines = fiscalPeriod.opening.balanceLines;
  switch (kind) {
    case "journal":
      return buildJournalDocument(entries, heading);
    case "generalLedger":
      return buildGeneralLedgerDocument(
        entries,
        openingBalanceLines,
        balanceSheetLayoutOf(fiscalPeriod.masterSetId),
        profitAndLossLayoutOf(fiscalPeriod.masterSetId),
        heading,
      );
    case "financialStatements":
      return buildFinancialStatementsDocument(
        aggregateOfEntries(input, entries),
        heading,
      );
    case "statementDetails":
      return buildStatementDetailsDocument(
        statementDetailsOfEntries(input, entries),
        heading,
      );
  }
}

export function fiscalPeriodFsAggregate(
  input: FiscalPeriodReportInput,
): FsAggregate {
  return aggregateOfEntries(input, entriesOfReport(input));
}

export function entriesOfReport(input: FiscalPeriodReportInput): EntryRecord[] {
  const { fiscalPeriod } = input;
  return withClosingVirtualEntries({
    fiscalPeriodId: fiscalPeriod.id,
    masterSetId: fiscalPeriod.masterSetId,
    phase: fiscalPeriod.phase,
    periodStartDate: fiscalPeriod.startDate,
    periodEndDate: fiscalPeriod.endDate,
    entries: input.entries,
    assets: input.assets,
    carryovers: input.carryovers,
  });
}

export function fiscalPeriodStatementDetails(
  input: FiscalPeriodReportInput,
): StatementDetails {
  return statementDetailsOfEntries(input, entriesOfReport(input));
}

function statementDetailsOfEntries(
  input: FiscalPeriodReportInput,
  entries: EntryRecord[],
): StatementDetails {
  const { fiscalPeriod } = input;
  return computeStatementDetails({
    entries,
    assets: input.assets,
    periodStartDate: fiscalPeriod.startDate,
    periodEndDate: fiscalPeriod.endDate,
    profitAndLoss: profitAndLossLayoutOf(fiscalPeriod.masterSetId),
    incomeBeforeTheBlueReturnDeduction:
      aggregateOfEntries(input, entries).amounts[
        PROFIT_AND_LOSS_ROWS.incomeBeforeTheBlueReturnDeduction
      ] ?? 0,
  });
}

function aggregateOfEntries(
  input: FiscalPeriodReportInput,
  entries: EntryRecord[],
): FsAggregate {
  const { fiscalPeriod } = input;
  return computeFsAggregate({
    entries,
    openingBalanceLines: fiscalPeriod.opening.balanceLines,
    balanceSheet: balanceSheetLayoutOf(fiscalPeriod.masterSetId),
    profitAndLoss: profitAndLossLayoutOf(fiscalPeriod.masterSetId),
  });
}

export function buildFinalClosingEntries(
  input: FiscalPeriodReportInput,
): EntryRecord[] {
  return buildClosingVirtualEntries({
    fiscalPeriodId: input.fiscalPeriod.id,
    masterSetId: input.fiscalPeriod.masterSetId,
    periodStartDate: input.fiscalPeriod.startDate,
    periodEndDate: input.fiscalPeriod.endDate,
    entries: input.entries.filter(
      (entry) => !isMaterializedVirtualEntry(entry),
    ),
    assets: input.assets,
    carryovers: input.carryovers,
  });
}
