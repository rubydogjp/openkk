import {
  BUSINESS_RATE_INPUT_MESSAGE,
  isBusinessRatePercentText,
  isWholeAmountText,
  MAX_ENTRY_LINES,
  normalizeBusinessRateInput,
  parseAmount,
  parseIsoLocalDate,
} from "@rubydogjp/openkk-driver";

export function validateEntryDate(
  date: string,
  minDate: string | null,
  maxDate: string | null,
): string | null {
  if (parseIsoLocalDate(date) == null) {
    return "正しい日付を選択してください";
  }
  if (minDate != null && date < minDate) {
    return `日付は会計期間 (${formatDate(minDate)}〜${formatDate(maxDate ?? minDate)}) の範囲内で選択してください`;
  }
  if (maxDate != null && date > maxDate) {
    return `日付は会計期間 (${formatDate(minDate ?? maxDate)}〜${formatDate(maxDate)}) の範囲内で選択してください`;
  }
  return null;
}

function formatDate(value: string): string {
  return value.replaceAll("-", "/");
}

export function validateEntryAmounts(
  debitAmounts: Iterable<string>,
  creditAmounts: Iterable<string>,
): string | null {
  const debits = [...debitAmounts];
  const credits = [...creditAmounts];
  if (![...debits, ...credits].every(isWholeAmountText)) {
    return WHOLE_AMOUNT_MESSAGE;
  }
  return hasSafeTotal(debits) && hasSafeTotal(credits)
    ? null
    : unsafeAmountMessage;
}

export type EntryRowProblems = {
  debitAccount: boolean;
  creditAccount: boolean;
  debitAmount: boolean;
  creditAmount: boolean;
};

export function entryRowProblems(
  rows: {
    debitAccountName: string;
    creditAccountName: string;
    debitAmount: string;
    creditAmount: string;
  }[],
): EntryRowProblems[] {
  const debitsUnusable = unusableAmounts(rows.map((row) => row.debitAmount));
  const creditsUnusable = unusableAmounts(rows.map((row) => row.creditAmount));
  return rows.map((row, index) => {
    const hasDebit = parseAmount(row.debitAmount) > 0;
    const hasCredit = parseAmount(row.creditAmount) > 0;
    const hasNoAmount = !hasDebit && !hasCredit;
    return {
      debitAccount:
        (hasDebit || hasNoAmount) && row.debitAccountName.trim() === "",
      creditAccount:
        (hasCredit || hasNoAmount) && row.creditAccountName.trim() === "",
      debitAmount: hasNoAmount || debitsUnusable[index] === true,
      creditAmount: hasNoAmount || creditsUnusable[index] === true,
    };
  });
}

function unusableAmounts(amounts: string[]): boolean[] {
  const eachUnusable = amounts.map(
    (raw) => !isWholeAmountText(raw) || !Number.isSafeInteger(parseAmount(raw)),
  );
  if (eachUnusable.some(Boolean) || hasSafeTotal(amounts)) return eachUnusable;
  return amounts.map((raw) => parseAmount(raw) > 0);
}

function hasSafeTotal(amounts: Iterable<string>): boolean {
  let total = 0;
  for (const raw of amounts) {
    const amount = parseAmount(raw);
    total += amount;
    if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(total)) {
      return false;
    }
  }
  return true;
}

export function validateBusinessRate(
  value: string,
  storedValue: string | null,
): string | null {
  const trimmed = normalizeBusinessRateInput(value);
  if (trimmed === "" || trimmed === storedValue?.trim()) return null;
  return isBusinessRatePercentText(trimmed)
    ? null
    : BUSINESS_RATE_INPUT_MESSAGE;
}

export function validateEntryLineCount(count: number): string | null {
  if (!Number.isSafeInteger(count) || count < 0) {
    return "仕訳明細の件数を確認できませんでした";
  }
  if (count > MAX_ENTRY_LINES) {
    return `1件の仕訳に登録できる明細は${MAX_ENTRY_LINES.toLocaleString("ja-JP")}件までです`;
  }
  return null;
}

export const WHOLE_AMOUNT_MESSAGE = "金額は 1 以上の整数で入力してください";

const unsafeAmountMessage =
  "仕訳の金額や合計が大きすぎます。9,007 兆円以下にしてください。";
