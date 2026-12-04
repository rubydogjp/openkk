import { engineValidationError } from "./app-error.js";
import { VIRTUAL_ENTRY_LOCAL_ID_PREFIX } from "./closing-entries.js";
import { getDefaultBookAccount } from "./master-data.js";
import type { Entry, EntryLine } from "./models.js";
import {
  assertEntryLinesBalanced,
  assertIsoDate,
  assertUnitRate,
  isNonBlankString,
  requireObject,
} from "./validation.js";

export function assertEntryMatchesRules(
  entry: unknown,
  period: { startDate: string; endDate: string },
  label: string,
): asserts entry is Entry {
  const value = requireObject(entry, label);
  if (!isNonBlankString(value.description)) {
    throw engineValidationError(`${label} description is required`, null);
  }
  assertIsoDate(value.date, `${label} date`);
  if (value.date < period.startDate || value.date > period.endDate) {
    throw engineValidationError(
      `${label} date ${value.date} must be within fiscal period ${period.startDate} to ${period.endDate}`,
      "仕訳日付を会計期間内にしてください",
    );
  }
  if (value.localId !== null && !isNonBlankString(value.localId)) {
    throw engineValidationError(
      `${label} localId must be a non-blank string or null`,
      null,
    );
  }
  assertUnitRate(value.businessRate, `${label} business rate`);
  if (!Array.isArray(value.lines)) {
    throw engineValidationError(`${label} lines must be an array`, null);
  }
  for (const line of value.lines) {
    assertEntryLineMatchesRules(line, label);
  }
  assertEntryLinesBalanced(value.lines, label, { allowZero: false });
}

export function assertEntryLineMatchesRules(
  line: unknown,
  label: string,
): asserts line is EntryLine {
  const value = requireObject(line, `${label} line`);
  if (!isNonBlankString(value.bookAccountId)) {
    throw engineValidationError(`${label} line book account is required`, null);
  }
  if (getDefaultBookAccount(value.bookAccountId) == null) {
    throw engineValidationError(
      `${label} line references unknown book account: ${value.bookAccountId}`,
      "存在しない勘定科目が指定されています",
    );
  }
  assertLineText(value.partnerName, `${label} line partner`);
  assertLineText(value.taxCategoryId, `${label} line tax category`);
  assertLineText(value.businessCategoryId, `${label} line business category`);
}

function assertLineText(value: unknown, label: string): void {
  if (typeof value !== "string") {
    throw engineValidationError(`${label} must be a string`, null);
  }
}

export function assertEntryNumberNotReservedForClosing(
  localId: string | null,
  label: string,
): void {
  if (localId?.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX)) {
    throw engineValidationError(
      `${label} localId prefix ${VIRTUAL_ENTRY_LOCAL_ID_PREFIX} is reserved`,
      "この仕訳識別子は本締め用に予約されています",
    );
  }
}
