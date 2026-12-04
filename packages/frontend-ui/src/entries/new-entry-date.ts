import {
  formatIsoLocalDate,
  formatYearMonthKey,
  type YearMonth,
} from "@rubydogjp/openkk-driver";

const FIRST_DAY_OF_MONTH = "01";

function laterOf(left: string, right: string): string {
  return left < right ? right : left;
}

function earlierOf(left: string, right: string): string {
  return left < right ? left : right;
}

export function newEntryDefaultDate(input: {
  today: Date;
  displayedMonth: YearMonth;
  periodStartDate: string | null;
  periodEndDate: string | null;
}): string {
  const todayText = formatIsoLocalDate(input.today);
  const displayedMonthKey = formatYearMonthKey(input.displayedMonth);
  const firstDayShown = `${displayedMonthKey}-${FIRST_DAY_OF_MONTH}`;
  const { periodStartDate, periodEndDate } = input;
  if (periodStartDate == null || periodEndDate == null) {
    return firstDayShown;
  }
  const todayIsShown = todayText.startsWith(`${displayedMonthKey}-`);
  const todayIsInPeriod =
    periodStartDate <= todayText && todayText <= periodEndDate;
  if (todayIsShown && todayIsInPeriod) return todayText;
  return earlierOf(laterOf(firstDayShown, periodStartDate), periodEndDate);
}
