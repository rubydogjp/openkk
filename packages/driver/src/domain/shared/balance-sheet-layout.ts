import {
  customCategoryLabel,
  isCustomCategoryLabel,
} from "../entries/category-resolution.js";
import type {
  MasterBalanceSheetSlot,
  MasterSet,
} from "../entries/generated-master-data.js";
import {
  carryoverAccountsOf,
  memoizedPerMasterSet,
} from "../entries/master-set-lookup.js";

export type BalanceSheetSide = "asset" | "liability";

export type BalanceSheetSlot =
  | {
      kind: "account";
      label: string;
      accountNames: string[];
    }
  | { kind: "extra" }
  | { kind: "profit" };

export type BalanceSheetRow = {
  asset: BalanceSheetSlot;
  liability: BalanceSheetSlot;
};

export type BalanceSheetLayout = {
  rows: ReadonlyArray<BalanceSheetRow>;
  balanceAccountNames: ReadonlySet<string>;
  namesCarriedUnderTheirOwnName: ReadonlySet<string>;
};

export const ALLOWANCE_FOR_DOUBTFUL_ACCOUNTS = "貸倒引当金";

export const OPENING_EQUITY_LABELS = new Set<string>(["事業主借", "元入金"]);

const BALANCE_ACCOUNT_TYPES: ReadonlySet<string> = new Set([
  "asset",
  "liability",
  "equity",
]);

const layoutOfMasterSet = memoizedPerMasterSet(buildLayout);

export function balanceSheetLayoutOf(masterSetId: string): BalanceSheetLayout {
  return layoutOfMasterSet(masterSetId);
}

function buildLayout(masterSet: MasterSet): BalanceSheetLayout {
  const nameById = new Map(
    masterSet.bookAccounts.map((account) => [account.id, account.name]),
  );
  const toSlot = (slot: MasterBalanceSheetSlot): BalanceSheetSlot => {
    if (slot.kind === "blank") return { kind: "extra" };
    if (slot.kind === "profit") return { kind: "profit" };
    return {
      kind: "account",
      label: slot.label,
      accountNames: [
        ...new Set([
          slot.label,
          ...slot.accountIds.flatMap((id) => nameById.get(id) ?? []),
        ]),
      ],
    };
  };
  return {
    rows: masterSet.balanceSheetRows.map((row) => ({
      asset: toSlot(row.asset),
      liability: toSlot(row.liability),
    })),
    balanceAccountNames: new Set(
      masterSet.bookAccounts
        .filter((account) => BALANCE_ACCOUNT_TYPES.has(account.accountType))
        .map((account) => account.name),
    ),
    namesCarriedUnderTheirOwnName: carryoverAccountsOf(masterSet.id)
      .namesReversedAtOpening,
  };
}

export function balanceSheetSlots(
  layout: BalanceSheetLayout,
  side: BalanceSheetSide,
): ReadonlyArray<BalanceSheetSlot> {
  return layout.rows.map((row) => row[side]);
}

export function balanceSheetRowLabel(
  layout: BalanceSheetLayout,
  side: BalanceSheetSide,
  accountName: string,
): string | null {
  for (const slot of balanceSheetSlots(layout, side)) {
    if (slot.kind === "account" && slot.accountNames.includes(accountName)) {
      return slot.label;
    }
  }
  return null;
}

export function balanceSheetExtraSlotCount(
  layout: BalanceSheetLayout,
  side: BalanceSheetSide,
): number {
  return balanceSheetSlots(layout, side).filter((slot) => slot.kind === "extra")
    .length;
}

export function balanceAccountLabel(
  layout: BalanceSheetLayout,
  accountName: string,
): string {
  return layout.balanceAccountNames.has(accountName) ||
    isCustomCategoryLabel(accountName)
    ? accountName
    : customCategoryLabel(accountName);
}

export const CAPITAL_ACCOUNT_NAME = "元入金";
export const NEGATIVE_CAPITAL_ACCOUNT_ID = `a:${CAPITAL_ACCOUNT_NAME}`;

export function isNegativeCapitalLine(line: { accountId: string }): boolean {
  return line.accountId === NEGATIVE_CAPITAL_ACCOUNT_ID;
}

export function openingSideTotals(
  lines: ReadonlyArray<{ accountId: string; amount: number }>,
): { assets: number; liabilitiesAndEquity: number } {
  let assets = 0;
  let liabilitiesAndEquity = 0;
  for (const line of lines) {
    if (isNegativeCapitalLine(line)) liabilitiesAndEquity -= line.amount;
    else if (line.accountId.startsWith("a:")) assets += line.amount;
    else liabilitiesAndEquity += line.amount;
  }
  return { assets, liabilitiesAndEquity };
}

export function formatSignedAmountText(amount: number): string {
  const grouped = new Intl.NumberFormat("ja-JP").format(Math.abs(amount));
  return amount < 0 ? `△${grouped}` : grouped;
}
