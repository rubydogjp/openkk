const CAPITAL_ACCOUNT_ID = "l:元入金";
const NEGATIVE_CAPITAL_ACCOUNT_ID = "a:元入金";
const ASSET_ACCOUNT_ID_PREFIX = "a:";

type AmountLine = { accountId: string; amount: number };

function isAmountLine(value: unknown): value is AmountLine {
  if (typeof value !== "object" || value === null) return false;
  const line = value as Record<string, unknown>;
  return (
    typeof line.accountId === "string" &&
    typeof line.amount === "number" &&
    Number.isSafeInteger(line.amount)
  );
}

function isCapitalLine(line: AmountLine): boolean {
  return (
    line.accountId === CAPITAL_ACCOUNT_ID ||
    line.accountId === NEGATIVE_CAPITAL_ACCOUNT_ID
  );
}

function assetSideTotal(lines: ReadonlyArray<AmountLine>): number {
  return lines.reduce(
    (sum, line) =>
      line.accountId.startsWith(ASSET_ACCOUNT_ID_PREFIX)
        ? sum + line.amount
        : sum - line.amount,
    0,
  );
}

export function withLegacyBalancingCapital(
  balanceLines: unknown,
  completed: boolean,
): unknown {
  if (!completed || !Array.isArray(balanceLines)) return balanceLines;
  if (!balanceLines.every(isAmountLine)) return balanceLines;
  if (assetSideTotal(balanceLines) === 0) return balanceLines;
  const withoutCapital = balanceLines.filter((line) => !isCapitalLine(line));
  const capital = assetSideTotal(withoutCapital);
  if (capital === 0) return withoutCapital;
  const accountId =
    capital > 0 ? CAPITAL_ACCOUNT_ID : NEGATIVE_CAPITAL_ACCOUNT_ID;
  return [
    ...withoutCapital,
    { id: accountId, accountId, amount: Math.abs(capital) },
  ];
}
