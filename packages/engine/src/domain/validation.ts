import { engineValidationError } from "./app-error.js";
import type { EntrySide } from "./models.js";

export const MAX_ENTRY_IMPORT_ITEMS = 10_000;
export const MAX_ENTRY_IMPORT_LINES = 100_000;
export const MAX_ENTRY_LINES = 1_000;
export const MAX_FIXED_ASSET_USEFUL_LIFE_YEARS = 100;
export const MAX_TEXT_FIELD_LENGTH = 400;
export const MAX_ENTRY_NUMBER_LENGTH = 100;

type EntryLineBalance = { side: EntrySide; amount: number };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function requireObject(
  value: unknown,
  label: string,
): Record<string, unknown> {
  const record = asRecord(value);
  if (record == null) {
    throw engineValidationError(`${label} must be an object`, null);
  }
  return record;
}

export function assertEntryCollectionItemLimit(
  items: ReadonlyArray<unknown>,
  label: string,
  messageForUser: string | null,
): void {
  if (items.length > MAX_ENTRY_IMPORT_ITEMS) {
    throw engineValidationError(
      `${label} exceed the ${MAX_ENTRY_IMPORT_ITEMS.toLocaleString("en-US")} item limit`,
      messageForUser,
    );
  }
}

export function assertEntryCollectionLineLimit(
  items: ReadonlyArray<unknown>,
  label: string,
  messageForUser: string | null,
): void {
  let totalLineCount = 0;
  for (const item of items) {
    const lines = asRecord(item)?.lines;
    if (!Array.isArray(lines)) continue;
    totalLineCount += lines.length;
    if (
      !Number.isSafeInteger(totalLineCount) ||
      totalLineCount > MAX_ENTRY_IMPORT_LINES
    ) {
      throw engineValidationError(
        `${label} exceed the ${MAX_ENTRY_IMPORT_LINES.toLocaleString("en-US")} line limit`,
        messageForUser,
      );
    }
  }
}

export function assertUniqueIds(
  items: ReadonlyArray<unknown>,
  label: string,
  messageForUser: string | null,
): void {
  const ids = new Set<string>();
  for (const item of items) {
    const id = requireObject(item, label).id;
    if (!isNonBlankString(id)) {
      throw engineValidationError(`${label} id is required`, messageForUser);
    }
    if (ids.has(id)) {
      throw engineValidationError(
        `${label} has a duplicate id: ${id}`,
        messageForUser,
      );
    }
    ids.add(id);
  }
}

export function assertUniqueStrings(
  values: ReadonlyArray<unknown>,
  label: string,
  messageForUser: string | null,
): void {
  const seen = new Set<string>();
  for (const value of values) {
    assertNonBlankString(value, label);
    if (seen.has(value)) {
      throw engineValidationError(
        `${label} has a duplicate value: ${value}`,
        messageForUser,
      );
    }
    seen.add(value);
  }
}

const NUL_CHARACTER = "\u0000";

export function refusingNulCharacters<Namespace extends object>(
  label: string,
  namespace: Namespace,
): Namespace {
  return Object.fromEntries(
    Object.entries(namespace).map(([name, member]) => [
      name,
      typeof member === "function"
        ? async (...args: unknown[]) => {
            assertNoNulCharacter(args, `${label}.${name} input`);
            return (
              member as (...callArgs: unknown[]) => Promise<unknown>
            ).apply(namespace, args);
          }
        : member,
    ]),
  ) as Namespace;
}

export function assertNoNulCharacter(input: unknown, label: string): void {
  const pending: unknown[] = [input];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (value.includes(NUL_CHARACTER)) {
        throw engineValidationError(
          `${label} contains U+0000`,
          "使えない文字が含まれています",
        );
      }
      continue;
    }
    if (typeof value !== "object" || value === null) continue;
    for (const [key, member] of Object.entries(value)) {
      pending.push(key, member);
    }
  }
}

export function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function assertNonBlankString(
  value: unknown,
  label: string,
): asserts value is string {
  if (!isNonBlankString(value)) {
    throw engineValidationError(`${label} is required`, null);
  }
}

export function assertTextFieldLength(value: string, label: string): void {
  if (value.length > MAX_TEXT_FIELD_LENGTH) {
    throw engineValidationError(
      `${label} exceeds the ${MAX_TEXT_FIELD_LENGTH.toLocaleString("en-US")} character limit`,
      `入力できる文字数は${MAX_TEXT_FIELD_LENGTH.toLocaleString("ja-JP")}文字までです`,
    );
  }
}

export function assertEntryNumberLength(
  localId: string | null,
  label: string,
): void {
  if (localId != null && localId.length > MAX_ENTRY_NUMBER_LENGTH) {
    throw engineValidationError(
      `${label} exceeds the ${MAX_ENTRY_NUMBER_LENGTH} character limit`,
      `仕訳番号は${MAX_ENTRY_NUMBER_LENGTH}文字までです`,
    );
  }
}

export function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match == null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function assertIsoDate(
  value: unknown,
  label: string,
): asserts value is string {
  if (parseIsoDate(value) == null) {
    throw engineValidationError(`${label} is invalid`, null);
  }
}

export function assertDateRange(
  startDate: unknown,
  endDate: unknown,
  label: string,
): void {
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);
  if (start == null || end == null) {
    throw engineValidationError(`${label} dates are invalid`, null);
  }
  if (start.getTime() > end.getTime()) {
    throw engineValidationError(
      `${label} start date must be on or before end date`,
      null,
    );
  }
}

export function assertNonNegativeSafeInteger(
  value: unknown,
  label: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw engineValidationError(
      `${label} must be a non-negative safe integer`,
      null,
    );
  }
}

export function assertPositiveInteger(
  value: unknown,
  label: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw engineValidationError(`${label} must be a positive integer`, null);
  }
}

export const BUSINESS_RATE_UNITS_PER_ONE = 1_000_000;

export function businessRateOnTheUnit(rate: number): number {
  return (
    Math.round(rate * BUSINESS_RATE_UNITS_PER_ONE) / BUSINESS_RATE_UNITS_PER_ONE
  );
}

export function assertUnitRate(
  value: unknown,
  label: string,
): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw engineValidationError(`${label} must be between 0 and 1`, null);
  }
}

export function assertEntryLinesBalanced(
  lines: unknown,
  label: string,
  options: { allowZero: boolean },
): asserts lines is ReadonlyArray<EntryLineBalance> {
  if (!Array.isArray(lines)) {
    throw engineValidationError(`${label} lines must be an array`, null);
  }
  if (lines.length > MAX_ENTRY_LINES) {
    throw engineValidationError(
      `${label} exceeds the ${MAX_ENTRY_LINES.toLocaleString("en-US")} line limit`,
      `1件の仕訳に登録できる明細は${MAX_ENTRY_LINES.toLocaleString("ja-JP")}件までです`,
    );
  }
  let debitTotal = 0;
  let creditTotal = 0;
  let hasDebit = false;
  let hasCredit = false;
  for (const value of lines) {
    const line = requireObject(value, `${label} line`);
    assertNonNegativeSafeInteger(line.amount, `${label} line amount`);
    if (line.side === "debit") {
      hasDebit = true;
      debitTotal += line.amount;
    } else if (line.side === "credit") {
      hasCredit = true;
      creditTotal += line.amount;
    } else {
      throw engineValidationError(`${label} line side is invalid`, null);
    }
    if (
      !Number.isSafeInteger(debitTotal) ||
      !Number.isSafeInteger(creditTotal)
    ) {
      throw engineValidationError(
        `${label} totals exceed the safe integer range`,
        "仕訳金額の合計が大きすぎます",
      );
    }
  }
  if (
    !hasDebit ||
    !hasCredit ||
    (!options.allowZero && (debitTotal <= 0 || creditTotal <= 0))
  ) {
    throw engineValidationError(
      `${label} must have positive debit and credit lines`,
      "借方と貸方に1件以上の正の金額を入力してください",
    );
  }
  if (debitTotal !== creditTotal) {
    throw engineValidationError(
      `${label} debit total (${debitTotal}) must equal credit total (${creditTotal})`,
      "借方と貸方の合計を一致させてください",
    );
  }
}

export type EntryChangesShape = {
  updates: Array<{ id: string; input: unknown }>;
  creates: unknown[];
  removeIds: string[];
};

export function assertEntryChangesInput(
  value: unknown,
  tooManyAdditionsMessage: string | null,
): asserts value is EntryChangesShape {
  const changes = requireObject(value, "Entry changes");
  const { updates, creates, removeIds } = changes;
  if (
    !Array.isArray(updates) ||
    !Array.isArray(creates) ||
    !Array.isArray(removeIds)
  ) {
    throw engineValidationError(
      "Entry changes must have updates, creates and removeIds arrays",
      null,
    );
  }
  const updatedIds = updates.map((update) => {
    const record = requireObject(update, "Entry change update");
    requireObject(record.input, "Entry change update input");
    return record.id;
  });
  assertUniqueStrings([...updatedIds, ...removeIds], "Entry change ids", null);
  assertEntryCollectionItemLimit(
    creates,
    "Added entries",
    tooManyAdditionsMessage,
  );
  assertEntryCollectionLineLimit(
    creates,
    "Added entries",
    tooManyAdditionsMessage,
  );
}

export function entryChangesAllowedPhases(
  changes: EntryChangesShape,
): ("pre_opening" | "journalizing")[] {
  return changes.updates.length === 0 && changes.removeIds.length === 0
    ? ["pre_opening", "journalizing"]
    : ["journalizing"];
}

export const MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS = 2;

export function assertNewFixedAssetUsefulLife(value: unknown): void {
  if (
    typeof value === "number" &&
    value < MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS
  ) {
    throw engineValidationError(
      `Fixed asset useful life must be at least ${MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS} years`,
      `耐用年数は ${MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS} 年以上にしてください`,
    );
  }
}

export function lastDayWithinAYearOf(startDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  if (match == null) return null;
  const [, year, month, day] = match;
  const sameDayNextYear = new Date(
    Date.UTC(Number(year) + 1, Number(month) - 1, Number(day)),
  );
  sameDayNextYear.setUTCDate(sameDayNextYear.getUTCDate() - 1);
  return sameDayNextYear.toISOString().slice(0, 10);
}

export function assertFiscalPeriodWithinAYear(
  startDate: unknown,
  endDate: unknown,
): void {
  if (typeof startDate !== "string" || typeof endDate !== "string") return;
  const lastDay = lastDayWithinAYearOf(startDate);
  if (lastDay != null && endDate > lastDay) {
    throw engineValidationError(
      `Fiscal period must not be longer than a year: ${startDate} to ${endDate}`,
      "期間は 1 年以内にしてください",
    );
  }
}

const LINE_VALUES_SHARED_BY_AN_ENTRY = [
  "partnerName",
  "taxCategoryId",
  "businessCategoryId",
] as const;

export function assertEntryLinesShareValues(
  lines: ReadonlyArray<
    Record<(typeof LINE_VALUES_SHARED_BY_AN_ENTRY)[number], unknown>
  >,
): void {
  const [first, ...others] = lines;
  if (first == null) return;
  const differs = others.some((line) =>
    LINE_VALUES_SHARED_BY_AN_ENTRY.some(
      (field) => line[field] !== first[field],
    ),
  );
  if (differs) {
    throw engineValidationError(
      "Entry lines must share one partner, tax category and business category",
      "取引先・税区分・事業区分は、1 つの仕訳で同じにしてください。違うときは別の仕訳に分けてください。",
    );
  }
}

export function assertUniqueReversalEntryIds(
  ids: ReadonlyArray<unknown>,
): void {
  assertUniqueStrings(
    ids,
    "Reversal entry id",
    "同じ仕訳が再振替に重複して指定されています",
  );
}
