import type { FiscalPeriodArchiveStatus } from "../shared/models.js";
import {
  formatIsoLocalDate,
  parseIsoLocalDate,
} from "../shared/parse-utils.js";

export type FiscalPeriodDateValidationResult =
  { ok: true } | { ok: false; message: string };

export function isFiscalPeriodUnfinished(
  endDate: string,
  today: Date,
): boolean {
  return formatIsoLocalDate(today) <= endDate;
}

export function countDatedOutside(
  dated: ReadonlyArray<{ date: string }>,
  dates: { startDate: string; endDate: string },
): number {
  return dated.filter(
    (item) => item.date < dates.startDate || item.date > dates.endDate,
  ).length;
}

export const START_DATE_HELD_BY_OPENING_NOTICE =
  "期首の残高や、期首より前に取得した固定資産があるため、開始日は変えられません (どれも今の開始日の時点の値です)。終了日は変えられます。別の開始日にするときは、この期間を削除して作り直してください。";

export function holdsTheOpeningOfItsStart(
  opening: { balanceLines: ReadonlyArray<{ amount: number }> },
  fixedAssets: ReadonlyArray<{ openingBookValue: number | null }>,
): boolean {
  return (
    opening.balanceLines.some((line) => line.amount !== 0) ||
    fixedAssets.some((asset) => asset.openingBookValue !== null)
  );
}

const DECEMBER_31 = "12-31";
const USUAL_PRE_CLOSING_OF_A_CALENDAR_YEAR = "翌2月ごろ";
const USUAL_PRE_CLOSING_OF_OTHER_PERIODS = "期間が終わったあと";

function endsOnDecember31(endDate: string): boolean {
  return endDate.slice(5) === DECEMBER_31;
}

export function usualPreClosingTimeOf(endDate: string): string {
  return endsOnDecember31(endDate)
    ? USUAL_PRE_CLOSING_OF_A_CALENDAR_YEAR
    : USUAL_PRE_CLOSING_OF_OTHER_PERIODS;
}

export function unfinishedPeriodNotice(endDate: string): string {
  return `この期間はまだ終わっていません (ふつうは${usualPreClosingTimeOf(endDate)}に行います)。`;
}

export function lastDayWithinAYearOf(startDate: string): string | null {
  const start = parseIsoLocalDate(startDate);
  if (start == null) return null;
  const sameDayNextYear = new Date(
    Date.UTC(start.getFullYear() + 1, start.getMonth(), start.getDate()),
  );
  sameDayNextYear.setUTCDate(sameDayNextYear.getUTCDate() - 1);
  return sameDayNextYear.toISOString().slice(0, 10);
}

export function validateFiscalPeriodDates(
  startDate: string,
  endDate: string,
  stored: { startDate: string; endDate: string } | null,
): FiscalPeriodDateValidationResult {
  const start = parseIsoLocalDate(startDate);
  const end = parseIsoLocalDate(endDate);
  if (start == null || end == null) {
    return { ok: false, message: "期間の日付を正しく入力してください" };
  }
  if (start.getTime() > end.getTime()) {
    return {
      ok: false,
      message: "期間の開始日は終了日以前にしてください",
    };
  }
  const unchanged =
    stored != null &&
    stored.startDate === startDate &&
    stored.endDate === endDate;
  const lastDay = lastDayWithinAYearOf(startDate);
  if (!unchanged && lastDay != null && endDate > lastDay) {
    return { ok: false, message: "期間は 1 年以内にしてください" };
  }
  return { ok: true };
}

export function hasActiveFiscalPeriodOverlap(
  input: { startDate: string; endDate: string },
  periods: ReadonlyArray<{
    id: string;
    startDate: string;
    endDate: string;
    archiveStatus: FiscalPeriodArchiveStatus;
  }>,
  excludedPeriodId: string | null,
): boolean {
  return periods.some(
    (period) =>
      period.id !== excludedPeriodId &&
      period.archiveStatus === "active" &&
      input.startDate <= period.endDate &&
      input.endDate >= period.startDate,
  );
}
