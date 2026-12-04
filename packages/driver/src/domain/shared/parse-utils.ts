export function parseAmount(value: string | number): number {
  if (typeof value === "number")
    return Number.isFinite(value) ? Math.round(value) : 0;
  const parsed = Number(value.replaceAll(",", ""));
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

const FULL_WIDTH_DIGIT = /[０-９]/g;
const FULL_WIDTH_DIGIT_OFFSET = "０".charCodeAt(0) - "0".charCodeAt(0);
const DIGIT_GROUP_SEPARATOR = /[,，、]/g;
const WHOLE_AMOUNT_TEXT = /^\d*$/;

const FULL_WIDTH_COMMA = /，/g;
const FULL_WIDTH_PERIOD = /[．。]/g;
const PERCENT_SIGN_AT_END = /[%％]$/;

export function halfWidthDigits(text: string): string {
  return text
    .replace(FULL_WIDTH_DIGIT, (digit) =>
      String.fromCharCode(digit.charCodeAt(0) - FULL_WIDTH_DIGIT_OFFSET),
    )
    .replace(FULL_WIDTH_COMMA, ",");
}

export function normalizeAmountInput(raw: string): string {
  return raw
    .replace(FULL_WIDTH_DIGIT, (digit) =>
      String.fromCharCode(digit.charCodeAt(0) - FULL_WIDTH_DIGIT_OFFSET),
    )
    .replace(DIGIT_GROUP_SEPARATOR, "");
}

export const NEGATIVE_AMOUNT_SIGNS = "-−－ー‐–—―△▲";
const NEGATIVE_AMOUNT_SIGN_AT_START = new RegExp(`^[${NEGATIVE_AMOUNT_SIGNS}]`);

export function startsWithNegativeAmountSign(text: string): boolean {
  return NEGATIVE_AMOUNT_SIGN_AT_START.test(text);
}

export const TOO_LARGE_AMOUNT_MESSAGE =
  "金額や合計が大きすぎます。9,000 兆円未満にしてください。";

export function isWholeAmountText(value: string): boolean {
  return WHOLE_AMOUNT_TEXT.test(value.replaceAll(",", "").trim());
}

export function formatAmount(value: number): string {
  return new Intl.NumberFormat("ja-JP").format(value);
}

export function normalizeBusinessRateInput(raw: string): string {
  return halfWidthDigits(raw)
    .replace(FULL_WIDTH_PERIOD, ".")
    .trim()
    .replace(PERCENT_SIGN_AT_END, "")
    .trim();
}

const BUSINESS_RATE_PERCENT_TEXT = /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/;
const MIN_NONZERO_BUSINESS_RATE_PERCENT = 1;
const MAX_BUSINESS_RATE_PERCENT = 100;
export const BUSINESS_RATE_INPUT_MESSAGE =
  "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください";

export function isBusinessRatePercentText(value: string): boolean {
  const text = normalizeBusinessRateInput(value);
  if (!BUSINESS_RATE_PERCENT_TEXT.test(text)) return false;
  const percent = Number(text);
  return (
    Number.isFinite(percent) &&
    (percent === 0 ||
      (percent >= MIN_NONZERO_BUSINESS_RATE_PERCENT &&
        percent <= MAX_BUSINESS_RATE_PERCENT))
  );
}

export function parseBusinessRate(value: string): number {
  const text = normalizeBusinessRateInput(value);
  if (text === "") return 1;
  const percent = Number(text);
  if (!Number.isFinite(percent)) return 1;
  return Math.max(0, Math.min(100, percent)) / 100;
}

export function draftBusinessRate(draft: {
  businessRateInput: string;
  businessRate: number | null;
}): number {
  return draft.businessRate ?? parseBusinessRate(draft.businessRateInput);
}

export const BUSINESS_RATE_UNITS_PER_ONE = 1_000_000;
const PERCENT_PER_ONE = 100;

export function businessRateOnTheUnit(rate: number): number {
  return (
    Math.round(rate * BUSINESS_RATE_UNITS_PER_ONE) / BUSINESS_RATE_UNITS_PER_ONE
  );
}

export function formatBusinessRatePercent(value: number): string {
  if (!Number.isFinite(value)) return String(PERCENT_PER_ONE);
  const units = Math.round(
    Math.max(0, Math.min(1, value)) * BUSINESS_RATE_UNITS_PER_ONE,
  );
  return String(units / (BUSINESS_RATE_UNITS_PER_ONE / PERCENT_PER_ONE));
}

export function parseIsoLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match == null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  )
    return null;
  return date;
}

export function formatIsoLocalDate(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

const WEEKDAY_LABELS_JA = ["日", "月", "火", "水", "木", "金", "土"];

export function weekdayJa(dateText: string): string {
  const date = parseIsoLocalDate(dateText);
  if (date == null) return "";
  return WEEKDAY_LABELS_JA[date.getDay()] ?? "";
}
