import {
  balanceAccountLabel,
  balanceSheetRowLabel,
  balanceSheetSlots,
  CAPITAL_ACCOUNT_NAME,
  formatSignedAmountText,
  isNegativeCapitalLine,
  NEGATIVE_CAPITAL_ACCOUNT_ID,
  OPENING_EQUITY_LABELS,
  type BalanceSheetLayout,
  type BalanceSheetSide,
} from "../shared/balance-sheet-layout.js";
import {
  formatAmount,
  isWholeAmountText,
  startsWithNegativeAmountSign,
} from "../shared/parse-utils.js";
import type { BookAccountType } from "../entries/book-account.js";
import { openingBalancesByRow } from "../print/fs-data.js";

type OpeningLine = { accountId: string; amount: number };

export const openingAssetRowKey = (label: string) => `a:${label}`;
export const openingLiabilityRowKey = (label: string) => `l:${label}`;
export const openingLiabilityRowAccountType = (
  label: string,
): BookAccountType =>
  OPENING_EQUITY_LABELS.has(label) ? "equity" : "liability";

export function parseOpeningAmount(value: string | number): number | null {
  if (typeof value === "string" && !isWholeAmountText(value)) return null;
  const parsed =
    typeof value === "number" ? value : Number(value.replace(/[^0-9]/g, ""));
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

const CAPITAL_ROW_KEY = `l:${CAPITAL_ACCOUNT_NAME}`;

function parseCapitalAmount(value: string): number | null {
  const text = value.trim();
  const negative = startsWithNegativeAmountSign(text);
  const amount = parseOpeningAmount(negative ? text.slice(1) : text);
  if (amount == null) return null;
  return negative ? -amount : amount;
}

function parseRowAmount(key: string, value: string): number | null {
  return key === CAPITAL_ROW_KEY
    ? parseCapitalAmount(value)
    : parseOpeningAmount(value);
}

export function openingAmountsAreWhole(
  amounts: Record<string, string>,
): boolean {
  return Object.entries(amounts).every(([key, value]) => {
    const text = value.trim();
    return isWholeAmountText(
      key === CAPITAL_ROW_KEY && startsWithNegativeAmountSign(text)
        ? text.slice(1)
        : text,
    );
  });
}

export function openingAmountsAreValid(
  amounts: Record<string, string>,
): boolean {
  return Object.entries(amounts).every(
    ([key, value]) => parseRowAmount(key, value) != null,
  );
}

export function formatOpeningRowAmount(key: string, value: string): string {
  if (value.trim() === "") return "";
  const amount = parseRowAmount(key, value);
  if (amount == null) return value;
  return key === CAPITAL_ROW_KEY
    ? formatSignedAmountText(amount)
    : formatAmount(amount);
}

export function isOpeningCapitalRow(key: string): boolean {
  return key === CAPITAL_ROW_KEY;
}

export function sumOpeningSection(
  side: BalanceSheetSide,
  labels: string[],
  amounts: Record<string, string>,
  preservedLines: OpeningLine[],
): number | null {
  const key = side === "asset" ? openingAssetRowKey : openingLiabilityRowKey;
  let total = 0;
  for (const label of labels) {
    if (label === "") continue;
    const amount = parseRowAmount(key(label), amounts[key(label)] ?? "");
    if (amount == null) return null;
    total += amount;
  }
  for (const line of preservedLines) {
    const account = splitAccountId(line.accountId);
    if (account.side !== side) continue;
    total += account.sign * line.amount;
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function buildOpeningAssetLabels(
  balanceSheet: BalanceSheetLayout,
  openingBalanceLines: OpeningLine[],
  fixedAssetAccountNames: ReadonlyArray<string>,
): string[] {
  return buildRowLabels(
    balanceSheet,
    "asset",
    openingBalanceLines,
    fixedAssetAccountNames,
  );
}

export function buildOpeningLiabilityLabels(
  balanceSheet: BalanceSheetLayout,
  openingBalanceLines: OpeningLine[],
): string[] {
  return buildRowLabels(balanceSheet, "liability", openingBalanceLines, []);
}

export function openingRowDisplayLabel(
  balanceSheet: BalanceSheetLayout,
  label: string,
): string {
  return label === "" ? "" : balanceAccountLabel(balanceSheet, label);
}

export type FixedAssetOpeningGap = { label: string; bookValue: number };

export function fixedAssetOpeningGaps(
  balanceSheet: BalanceSheetLayout,
  openingBookValuesByAccount: ReadonlyMap<string, number>,
  accountNamesOutsideTheLedger: ReadonlySet<string>,
  assetLabels: string[],
  amounts: Record<string, string>,
  hiddenLines: OpeningLine[],
): FixedAssetOpeningGap[] {
  const rowLabelOfAccount = (accountName: string) =>
    balanceSheetRowLabel(balanceSheet, "asset", accountName) ?? accountName;
  const rowsOutsideTheLedger = new Set(
    [...accountNamesOutsideTheLedger].map(rowLabelOfAccount),
  );
  const bookValueByLabel = new Map<string, number>();
  for (const [accountName, bookValue] of openingBookValuesByAccount) {
    const label = rowLabelOfAccount(accountName);
    if (rowsOutsideTheLedger.has(label)) continue;
    bookValueByLabel.set(label, (bookValueByLabel.get(label) ?? 0) + bookValue);
  }
  return [...bookValueByLabel].flatMap(([label, bookValue]) => {
    const entered = assetLabels.includes(label)
      ? parseOpeningAmount(amounts[openingAssetRowKey(label)] ?? "")
      : hiddenLines
          .filter((line) => line.accountId === openingAssetRowKey(label))
          .reduce((sum, line) => sum + line.amount, 0);
    return entered === bookValue ? [] : [{ label, bookValue }];
  });
}

function comparableOpeningAmount(value: string): string {
  const compact = value.replace(/[,，\s]/g, "");
  return compact === "0" ? "" : compact;
}

export function openingAmountsDiffer(
  typed: Record<string, string>,
  saved: Record<string, string>,
): boolean {
  return [...new Set([...Object.keys(typed), ...Object.keys(saved)])].some(
    (key) =>
      comparableOpeningAmount(typed[key] ?? "") !==
      comparableOpeningAmount(saved[key] ?? ""),
  );
}

export function buildOpeningRowAmounts(
  balanceSheet: BalanceSheetLayout,
  openingBalanceLines: OpeningLine[],
): Record<string, string> {
  const amounts = new Map<string, number>();
  const add = (key: string, amount: number) =>
    amounts.set(key, (amounts.get(key) ?? 0) + amount);
  const byRow = openingBalancesByRow(balanceSheet, openingBalanceLines);
  for (const [name, amount] of byRow.assets) {
    add(openingAssetRowKey(rowLabelOf(balanceSheet, "asset", name)), amount);
  }
  for (const [name, amount] of byRow.liabilities) {
    add(
      openingLiabilityRowKey(rowLabelOf(balanceSheet, "liability", name)),
      amount,
    );
  }
  for (const [name, amount] of byRow.equity) {
    add(openingLiabilityRowKey(name), amount);
  }
  return Object.fromEntries(
    [...amounts]
      .filter(([, amount]) => amount !== 0)
      .map(([key, amount]) => [key, String(amount)]),
  );
}

type SavedOpeningLine = { id: string; accountId: string; amount: number };

type RowGroup = {
  label: string;
  ownKey: (name: string) => string;
  otherKey: (name: string) => string;
  otherSideShowsIt: boolean;
  members: OpeningLine[];
  storedNet: number;
};

function rowGroups(
  balanceSheet: BalanceSheetLayout,
  storedLines: OpeningLine[],
  assetLabels: string[],
  liabilityLabels: string[],
): RowGroup[] {
  return (["asset", "liability"] as const).flatMap((side) =>
    balanceSheetSlots(balanceSheet, side).flatMap((slot) => {
      if (slot.kind !== "account" || slot.accountNames.length < 2) return [];
      const ownKey =
        side === "asset" ? openingAssetRowKey : openingLiabilityRowKey;
      const otherKey =
        side === "asset" ? openingLiabilityRowKey : openingAssetRowKey;
      const ownIds = new Set(slot.accountNames.map(ownKey));
      const otherIds = new Set(slot.accountNames.map(otherKey));
      const members = storedLines.filter(
        (line) =>
          line.amount > 0 &&
          (ownIds.has(line.accountId) || otherIds.has(line.accountId)),
      );
      return [
        {
          label: slot.label,
          ownKey,
          otherKey,
          otherSideShowsIt: (side === "asset"
            ? liabilityLabels
            : assetLabels
          ).includes(slot.label),
          members,
          storedNet: members.reduce(
            (net, line) =>
              net + (ownIds.has(line.accountId) ? line.amount : -line.amount),
            0,
          ),
        },
      ];
    }),
  );
}

export function hiddenOpeningLines(
  balanceSheet: BalanceSheetLayout,
  openingBalanceLines: OpeningLine[],
  assetLabels: string[],
  liabilityLabels: string[],
): OpeningLine[] {
  const groups = rowGroups(
    balanceSheet,
    openingBalanceLines,
    assetLabels,
    liabilityLabels,
  );
  const inGroup = new Set(
    groups.flatMap((group) => group.members.map((line) => line.accountId)),
  );
  return [
    ...groups.flatMap((group) =>
      group.storedNet < 0 && !group.otherSideShowsIt
        ? [
            {
              accountId: group.otherKey(group.label),
              amount: -group.storedNet,
            },
          ]
        : [],
    ),
    ...openingBalanceLines.filter((line) => {
      if (line.amount <= 0 || inGroup.has(line.accountId)) return false;
      const { side, name } = splitAccountId(line.accountId);
      const labels = side === "asset" ? assetLabels : liabilityLabels;
      return (
        balanceSheetRowLabel(balanceSheet, side, name) == null &&
        !labels.includes(name)
      );
    }),
  ];
}

export function openingLinesToSave(
  balanceSheet: BalanceSheetLayout,
  assetLabels: string[],
  liabilityLabels: string[],
  amounts: Record<string, string>,
  storedLines: OpeningLine[],
): SavedOpeningLine[] {
  const entered = (key: string) => parseOpeningAmount(amounts[key] ?? "") ?? 0;
  const groups = rowGroups(
    balanceSheet,
    storedLines,
    assetLabels,
    liabilityLabels,
  );
  const groupKeys = new Set(
    groups.flatMap((group) => [
      group.ownKey(group.label),
      group.otherKey(group.label),
    ]),
  );
  const inGroup = new Set(
    groups.flatMap((group) => group.members.map((line) => line.accountId)),
  );
  const lines: OpeningLine[] = groups.flatMap((group) =>
    linesOfRowShowing(
      balanceSheet,
      group,
      entered(group.ownKey(group.label)) -
        (group.otherSideShowsIt
          ? entered(group.otherKey(group.label))
          : Math.max(0, -group.storedNet)),
    ),
  );
  for (const [labels, key] of [
    [assetLabels, openingAssetRowKey],
    [liabilityLabels, openingLiabilityRowKey],
  ] as const) {
    for (const label of labels) {
      if (label === "" || groupKeys.has(key(label))) continue;
      if (isOpeningCapitalRow(key(label))) {
        const capital = parseCapitalAmount(amounts[key(label)] ?? "") ?? 0;
        if (capital !== 0) {
          lines.push({
            accountId:
              capital < 0 ? NEGATIVE_CAPITAL_ACCOUNT_ID : CAPITAL_ROW_KEY,
            amount: Math.abs(capital),
          });
        }
        continue;
      }
      const amount = entered(key(label));
      if (amount > 0) lines.push({ accountId: key(label), amount });
    }
  }
  const shown = new Set([
    ...assetLabels.map(openingAssetRowKey),
    ...liabilityLabels.map(openingLiabilityRowKey),
    NEGATIVE_CAPITAL_ACCOUNT_ID,
  ]);
  lines.push(
    ...storedLines.filter(
      (line) =>
        line.amount > 0 &&
        !inGroup.has(line.accountId) &&
        !shown.has(line.accountId),
    ),
  );
  return lines.map((line) => ({
    id: line.accountId,
    accountId: line.accountId,
    amount: line.amount,
  }));
}

function linesOfRowShowing(
  balanceSheet: BalanceSheetLayout,
  group: RowGroup,
  net: number,
): OpeningLine[] {
  if (net === group.storedNet) return group.members;
  if (net === 0) return [];
  const lineOf = (name: string, amount: number): OpeningLine => ({
    accountId: amount > 0 ? group.ownKey(name) : group.otherKey(name),
    amount: Math.abs(amount),
  });
  const keptByName = group.members.filter((line) => {
    const { name } = splitAccountId(line.accountId);
    return (
      name !== group.label &&
      balanceSheet.namesCarriedUnderTheirOwnName.has(name)
    );
  });
  const keptNet = keptByName.reduce((sum, line) => {
    const { name } = splitAccountId(line.accountId);
    return (
      sum + (line.accountId === group.ownKey(name) ? line.amount : -line.amount)
    );
  }, 0);
  const coversTheKeptLines =
    keptNet !== 0 &&
    Math.sign(net) === Math.sign(keptNet) &&
    Math.abs(net) >= Math.abs(keptNet);
  if (coversTheKeptLines) {
    const rest = net - keptNet;
    return rest === 0 ? keptByName : [...keptByName, lineOf(group.label, rest)];
  }
  const [onlyKept] = keptByName;
  if (
    keptByName.length === 1 &&
    onlyKept != null &&
    Math.sign(net) === Math.sign(keptNet)
  ) {
    return [lineOf(splitAccountId(onlyKept.accountId).name, net)];
  }
  return [lineOf(group.label, net)];
}

function rowLabelOf(
  balanceSheet: BalanceSheetLayout,
  side: BalanceSheetSide,
  name: string,
): string {
  return balanceSheetRowLabel(balanceSheet, side, name) ?? name;
}

function buildRowLabels(
  balanceSheet: BalanceSheetLayout,
  side: BalanceSheetSide,
  openingBalanceLines: OpeningLine[],
  moreAccountNames: ReadonlyArray<string>,
): string[] {
  const byRow = openingBalancesByRow(balanceSheet, openingBalanceLines);
  const names = (
    side === "asset"
      ? [...byRow.assets]
      : [...byRow.liabilities, ...byRow.equity]
  ).flatMap(([name, amount]) => (amount === 0 ? [] : [name]));
  const extraLabels = [
    ...new Set(
      [...names, ...moreAccountNames].filter(
        (name) =>
          name !== "" && balanceSheetRowLabel(balanceSheet, side, name) == null,
      ),
    ),
  ];
  const slots = balanceSheetSlots(balanceSheet, side);
  const labels = slots.map((slot) =>
    slot.kind === "account"
      ? slot.label
      : slot.kind === "extra"
        ? (extraLabels.shift() ?? "")
        : "",
  );
  const lastBlankRow = slots.map((slot) => slot.kind).lastIndexOf("extra");
  labels.splice(
    lastBlankRow === -1 ? labels.length : lastBlankRow + 1,
    0,
    ...extraLabels,
  );
  return labels;
}

export function padOpeningRowLabels(
  labels: string[],
  rowCount: number,
): string[] {
  return [
    ...labels,
    ...Array.from({ length: Math.max(0, rowCount - labels.length) }, () => ""),
  ];
}

function splitAccountId(accountId: string): {
  side: BalanceSheetSide;
  name: string;
  sign: 1 | -1;
} {
  if (isNegativeCapitalLine({ accountId })) {
    return { side: "liability", name: CAPITAL_ACCOUNT_NAME, sign: -1 };
  }
  return {
    side: accountId.startsWith("a:") ? "asset" : "liability",
    name: accountId.slice(2),
    sign: 1,
  };
}
