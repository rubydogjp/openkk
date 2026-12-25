import type { EntryLine, EntryRecord } from "../entries/entry-record.js";
import { carryoverAccountsOf } from "../entries/master-set-lookup.js";
import { isMaterializedVirtualEntry } from "../entries/virtual-entries.js";
import type { FiscalPeriodArchiveStatus } from "../shared/models.js";
import {
  formatIsoLocalDate,
  parseAmount,
  parseIsoLocalDate,
} from "../shared/parse-utils.js";
import {
  hasActiveFiscalPeriodOverlap,
  lastDayWithinAYearOf,
} from "./period-check.js";

export function isCarriedUnderItsOwnName(
  masterSetId: string,
  accountName: string,
): boolean {
  return carryoverAccountsOf(masterSetId).namesReversedAtOpening.has(
    accountName,
  );
}

const PROFIT_LOSS_TYPES = new Set(["revenue", "expense", "cost_of_sales"]);

const CARRYOVER_SOURCE_PHASE = "post_closing";

export type NextFiscalPeriodSuggestion = {
  name: string;
  startDate: string;
  endDate: string;
};

export function fiscalPeriodNameForEndDate(endDate: string): string | null {
  const year = endDate.slice(0, 4);
  return /^\d{4}$/.test(year) ? `${year}年分` : null;
}

export function buildNextFiscalPeriodSuggestion(
  previousEndDate: string,
): NextFiscalPeriodSuggestion {
  const startDate = addDaysToIsoDate(previousEndDate, 1) ?? previousEndDate;
  const endDate = lastDayWithinAYearOf(startDate) ?? previousEndDate;
  return {
    name: fiscalPeriodNameForEndDate(endDate) ?? "",
    startDate,
    endDate,
  };
}

const LAST_DAY_TO_FILE_FOR_THE_YEAR_BEFORE = "03-15";

function isFilingForTheYearBefore(today: Date): boolean {
  return (
    formatIsoLocalDate(today).slice(5) <= LAST_DAY_TO_FILE_FOR_THE_YEAR_BEFORE
  );
}

function calendarYearDates(year: number): {
  startDate: string;
  endDate: string;
} {
  const digits = String(year).padStart(4, "0");
  return { startDate: `${digits}-01-01`, endDate: `${digits}-12-31` };
}

export function suggestNewFiscalPeriodDates(
  today: Date,
  periods: ReadonlyArray<{
    id: string;
    startDate: string;
    endDate: string;
    archiveStatus: FiscalPeriodArchiveStatus;
  }>,
): { startDate: string; endDate: string } {
  const thisYear = calendarYearDates(today.getFullYear());
  const yearsToBook = isFilingForTheYearBefore(today)
    ? [calendarYearDates(today.getFullYear() - 1), thisYear]
    : [thisYear];
  const withoutAPeriod = yearsToBook.find(
    (dates) => !hasActiveFiscalPeriodOverlap(dates, periods, null),
  );
  if (withoutAPeriod != null) return withoutAPeriod;
  const latestEndDate = periods
    .filter((period) => period.archiveStatus === "active")
    .map((period) => period.endDate)
    .sort()
    .at(-1);
  if (latestEndDate == null) return thisYear;
  const { startDate, endDate } = buildNextFiscalPeriodSuggestion(latestEndDate);
  return { startDate, endDate };
}

export function findCreatedNextFiscalPeriod<
  Period extends {
    id: string;
    startDate: string;
    endDate: string;
    archiveStatus: FiscalPeriodArchiveStatus;
  },
>(
  current: { id: string; endDate: string },
  periods: ReadonlyArray<Period>,
): Period | null {
  const nextStartDate = addDaysToIsoDate(current.endDate, 1);
  return (
    periods.find(
      (period) =>
        period.id !== current.id &&
        period.archiveStatus !== "purged" &&
        period.startDate === nextStartDate,
    ) ?? null
  );
}

function addDaysToIsoDate(value: string, days: number): string | null {
  const date = parseIsoLocalDate(value);
  if (date == null) return null;
  date.setDate(date.getDate() + days);
  return formatIsoLocalDate(date);
}

export function isReadyForCarryover(period: {
  phase: string;
  documentsReceivedCompleted: boolean;
}): boolean {
  return (
    period.phase === CARRYOVER_SOURCE_PHASE && period.documentsReceivedCompleted
  );
}

export function isReversibleAtOpening(
  entry: EntryRecord,
  masterSetId: string,
): boolean {
  return reversibleBalanceLinesOf(entry, masterSetId).length > 0;
}

export function isOpeningCarryoverCandidate(
  entry: EntryRecord,
  source: { masterSetId: string; endDate: string },
): boolean {
  const reversible = reversibleBalanceLinesOf(entry, source.masterSetId);
  if (reversible.length === 0) return false;
  if (entry.date === source.endDate) return true;
  const accruals = carryoverAccountsOf(
    source.masterSetId,
  ).accrualNamesReversedAtOpening;
  return reversible.some((line) => accruals.has(line.accountName));
}

function reversibleBalanceLinesOf(
  entry: EntryRecord,
  masterSetId: string,
): EntryLine[] {
  if (
    isMaterializedVirtualEntry(entry) ||
    !areEntryLinesBalanced(entry.lines)
  ) {
    return [];
  }
  const reversedAtOpening =
    carryoverAccountsOf(masterSetId).namesReversedAtOpening;
  return entry.lines.filter(
    (balance) =>
      (balance.accountType === "asset" ||
        balance.accountType === "liability") &&
      reversedAtOpening.has(balance.accountName) &&
      parseAmount(balance.amount) > 0 &&
      entry.lines.some(
        (line) =>
          PROFIT_LOSS_TYPES.has(line.accountType) &&
          parseAmount(line.amount) > 0 &&
          line.side !== balance.side,
      ),
  );
}

function areEntryLinesBalanced(lines: EntryLine[]): boolean {
  let debitTotal = 0;
  let creditTotal = 0;
  for (const line of lines) {
    const amount = parseAmount(line.amount);
    if (!Number.isSafeInteger(amount) || amount < 0) return false;
    if (line.side === "debit") debitTotal += amount;
    else creditTotal += amount;
    if (
      !Number.isSafeInteger(debitTotal) ||
      !Number.isSafeInteger(creditTotal)
    ) {
      return false;
    }
  }
  return debitTotal > 0 && debitTotal === creditTotal;
}
