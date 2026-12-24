import {
  balanceAccountLabel,
  buildNextFiscalPeriodSuggestion,
  type BalanceSheetLayout,
  balanceSheetLayoutOf,
  balanceSheetRowLabel,
  buildOpeningAssetLabels,
  buildOpeningLiabilityLabels,
  buildOpeningRowAmounts,
  customCategoryLabel,
  fixedAssetsReplacedByCarryover,
  formatAmount,
  formatOpeningRowAmount,
  hiddenOpeningLines,
  isOpeningCapitalRow,
  LEGACY_PURGED_PERIOD_MESSAGE,
  loadFiscalPeriodArchivePayload,
  loadJournalMaster,
  NEGATIVE_AMOUNT_SIGNS,
  openingAmountsAreValid,
  openingAssetRowKey,
  openingLiabilityRowKey,
  openingLinesToSave,
  openingRowDisplayLabel,
  openingSideTotals,
  startsWithNegativeAmountSign,
  sumOpeningBookValuesByAccount,
  TOO_LARGE_AMOUNT_MESSAGE,
} from "@rubydogjp/openkk-driver";
import type {
  FiscalPeriodApiRecord,
  OpenkkBackendPort,
} from "@rubydogjp/openkk-driver";

import { CliUsageError, cliRefusal } from "../cli-output.js";
import {
  openExistingBook,
  requireFiscalPeriod,
  type CliCommandContext,
} from "../command-context.js";
import {
  chooseReversals,
  loadReversalCandidates,
  openingCarryCommand,
  tellReversalCandidates,
  ALL_REVERSALS,
  CARRY_ITEM_REVERSALS,
  NO_REVERSALS,
  parseReversalsOption,
  shellWord,
} from "./records.js";

const ASSET_SIDE_LABEL = "資産";
const LIABILITY_AND_EQUITY_SIDE_LABEL = "負債・純資産";
const ROW_AMOUNT_SEPARATOR = "=";
const SIDE_SEPARATOR = ":";
const AMOUNT_ARGUMENT = new RegExp(
  `^[${NEGATIVE_AMOUNT_SIGNS}]?(?:[1-9]\\d*|[1-9]\\d{0,2}(?:,\\d{3})+)$`,
);
export const CARRY_ITEM_BALANCES = "bs";
const CARRY_ITEM_FIXED_ASSETS = "fixed-assets";
const CARRY_ITEMS = new Set([
  CARRY_ITEM_BALANCES,
  CARRY_ITEM_REVERSALS,
  CARRY_ITEM_FIXED_ASSETS,
]);

type CarryItems = {
  balances: boolean;
  reversals: boolean;
  fixedAssets: boolean;
};

export async function runOpeningCommand(
  context: CliCommandContext,
): Promise<void> {
  const [subcommand, periodId, ...balances] = context.args;
  const { backend, output, options } = context;
  switch (subcommand) {
    case "show": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      if (period.archiveStatus === "purged") {
        throw cliRefusal(LEGACY_PURGED_PERIOD_MESSAGE);
      }
      if (options.json) {
        output.json(period.opening.balanceLines);
        return;
      }
      const rows = await openingRowsOf(backend, period);
      if (period.opening.balanceLines.length === 0) {
        output.line(
          period.openingBalancesCompleted
            ? "期首のBSは空で保存されています"
            : "期首のBSはまだ入力されていません",
        );
        const namesOf = (labels: readonly string[]) =>
          labels
            .map((label) => openingRowDisplayLabel(rows.balanceSheet, label))
            .join("・");
        output.lines([
          "入れられる行 (opening set <期間id> 行=金額 ...):",
          `  ${ASSET_SIDE_LABEL}: ${namesOf(rows.assetLabels)}`,
          `  ${LIABILITY_AND_EQUITY_SIDE_LABEL}: ${namesOf(rows.liabilityLabels)}`,
        ]);
        return;
      }
      const amounts = buildOpeningRowAmounts(
        rows.balanceSheet,
        period.opening.balanceLines,
      );
      for (const row of shownRows(rows)) {
        const amount = amounts[row.key];
        if (amount == null) continue;
        output.line(
          `${row.sideLabel}  ${openingRowDisplayLabel(rows.balanceSheet, row.label)}  ${formatOpeningRowAmount(row.key, amount)}`,
        );
      }
      for (const line of hiddenLinesOf(rows, period)) {
        output.line(
          `${line.accountId === openingAssetRowKey(line.name) ? ASSET_SIDE_LABEL : LIABILITY_AND_EQUITY_SIDE_LABEL}  ${balanceAccountLabel(rows.balanceSheet, line.name)}  ${formatAmount(line.amount)}`,
        );
      }
      return;
    }
    case "set": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      const rows = await openingRowsOf(backend, period);
      const amounts = rowAmountsOf(balances, rows);
      const lines = openingLinesToSave(
        rows.balanceSheet,
        rows.assetLabels,
        rows.liabilityLabels,
        amounts,
        period.opening.balanceLines,
      );
      const totals = openingSideTotals(lines);
      if (
        !Number.isSafeInteger(totals.assets) ||
        !Number.isSafeInteger(totals.liabilitiesAndEquity)
      ) {
        throw cliRefusal(TOO_LARGE_AMOUNT_MESSAGE);
      }
      if (totals.assets !== totals.liabilitiesAndEquity) {
        throw cliRefusal(
          `資産合計 (${formatAmount(totals.assets)}) と負債・純資産合計 (${formatAmount(totals.liabilitiesAndEquity)}) を一致させてください`,
        );
      }
      const replacedRowCount =
        Object.keys(
          buildOpeningRowAmounts(
            rows.balanceSheet,
            period.opening.balanceLines,
          ),
        ).length + hiddenLinesOf(rows, period).length;
      if (replacedRowCount > 0 && !options.yes) {
        throw cliRefusal(
          `今の期首のBS (${replacedRowCount} 行) を、${balances.length === 0 ? "空の期首のBS" : `指定した ${balances.length} 行`}で置き換えます。置き換えるときは --yes を付けてください。`,
        );
      }
      const updated = await backend.fiscalPeriods.patch(period.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: lines,
      });
      if (options.json) {
        output.json(updated.opening.balanceLines);
        return;
      }
      output.line(
        lines.length === 0
          ? "期首のBSを空で保存しました"
          : `期首のBSを保存しました (資産合計 ${formatAmount(totals.assets)})`,
      );
      return;
    }
    case "carry": {
      const chosenItems = parseCarryItems(options.items, options.reversals);
      const target = await requireFiscalPeriod(backend, periodId ?? null);
      const fixedAssetsBeforeTarget = fixedAssetsReplacedByCarryover(
        await backend.fixedAssets.getAll(target.id),
        target,
      ).length;
      const items =
        chosenItems ??
        defaultCarryItems(fixedAssetsBeforeTarget, options.reversals != null);
      const sourceBook =
        options.from == null
          ? null
          : await openExistingBook(
              context,
              context.files.resolve(options.from),
            );
      try {
        const sourceBackend = sourceBook?.backend ?? backend;
        const source =
          sourceBook == null
            ? await requirePeriodJustBefore(backend, target, options.fromPeriod)
            : await requireCarryoverSource(sourceBackend, options.fromPeriod);
        const candidates = await loadReversalCandidates(sourceBackend, source);
        const chosen = items.reversals
          ? (chooseReversals(candidates, options.reversals) ?? [])
          : null;
        const replaced = describeReplacedItems(
          target,
          items,
          fixedAssetsBeforeTarget,
        );
        if (replaced.length > 0 && !options.yes) {
          throw cliRefusal(
            `引き継ぐと今の${replaced.join("と")}を消して、引き継ぎ元の内容に入れ替えます。入れ替えるときは --yes を付けてください。`,
          );
        }
        const updated =
          sourceBook == null
            ? await backend.fiscalPeriods.applyCarryover(target.id, {
                sourceFiscalPeriodId: source.id,
                carryBalances: items.balances,
                reversalEntryIds: chosen,
                carryFixedAssets: items.fixedAssets,
              })
            : await backend.fiscalPeriods.applyCarryoverFromArchive(target.id, {
                archive: await loadFiscalPeriodArchivePayload(
                  sourceBook.backend,
                  source,
                  context.today(),
                ),
                carryBalances: items.balances,
                reversalEntryIds: chosen,
                carryFixedAssets: items.fixedAssets,
              });
        const leftFixedAssetsInPlace =
          options.items == null && !items.fixedAssets;
        if (options.json) {
          output.json({
            fiscalPeriod: updated,
            carriedBalances: items.balances,
            carriedReversals: items.reversals,
            carriedFixedAssets: items.fixedAssets,
            fixedAssetsLeftInPlace: leftFixedAssetsInPlace
              ? fixedAssetsBeforeTarget
              : 0,
            reversalCandidates: candidates.length,
          });
          return;
        }
        output.line(
          `引き継ぎました: ${source.name} → ${updated.name} (${carriedItemLabels(items).join("・")})`,
        );
        tellReversalCandidates(
          output,
          candidates,
          chosen,
          target.opening.journals.length,
          openingCarryCommand(
            context,
            { bookPath: context.bookPath, periodId: target.id },
            options.from == null
              ? null
              : {
                  bookPath: context.files.resolve(options.from),
                  periodId: source.id,
                },
          ),
        );
        if (leftFixedAssetsInPlace) {
          output.line(
            `固定資産は引き継いでいません。この期間より前に買った固定資産が ${fixedAssetsBeforeTarget} 件あり、引き継ぐとそれを消して入れ替えるためです。入れ替えるときは ${
              options.reversals == null
                ? `--items ${CARRY_ITEM_BALANCES},${CARRY_ITEM_FIXED_ASSETS}`
                : `--items ${CARRY_ITEM_BALANCES},${CARRY_ITEM_REVERSALS},${CARRY_ITEM_FIXED_ASSETS} --reversals ${shellWord(options.reversals)}`
            } を付けてください。`,
          );
        }
      } finally {
        sourceBook?.close();
      }
      return;
    }
    default:
      throw new CliUsageError(
        subcommand == null
          ? "opening のあとに show / set / carry を指定してください"
          : `opening ${subcommand} というコマンドはありません`,
      );
  }
}

function defaultCarryItems(
  fixedAssetsBeforeTarget: number,
  reversals: boolean,
): CarryItems {
  return {
    balances: true,
    reversals,
    fixedAssets: fixedAssetsBeforeTarget === 0,
  };
}

export function parseCarryItems(
  input: string | null,
  reversals: string | null,
): CarryItems | null {
  if (reversals != null) parseReversalsOption(reversals);
  if (input == null) return null;
  const names = input.split(",").map((name) => name.trim());
  const unknown = names.filter((name) => !CARRY_ITEMS.has(name));
  if (names.length === 0 || unknown.length > 0) {
    throw new CliUsageError(
      `--items には ${[...CARRY_ITEMS].join(" / ")} をカンマ区切りで指定してください: ${input}`,
    );
  }
  const items = {
    balances: names.includes(CARRY_ITEM_BALANCES),
    reversals: names.includes(CARRY_ITEM_REVERSALS),
    fixedAssets: names.includes(CARRY_ITEM_FIXED_ASSETS),
  };
  if (items.reversals && reversals == null) {
    throw new CliUsageError(
      `--items に ${CARRY_ITEM_REVERSALS} を入れるときは、--reversals で仕訳番号を指定してください (全部なら ${ALL_REVERSALS}、消すなら ${NO_REVERSALS})`,
    );
  }
  if (!items.reversals && reversals != null) {
    throw new CliUsageError(
      `--reversals を付けるときは --items に ${CARRY_ITEM_REVERSALS} も入れてください`,
    );
  }
  return items;
}

function carriedItemLabels(items: CarryItems): string[] {
  return [
    ...(items.balances ? ["期首のBS"] : []),
    ...(items.reversals ? ["再振替"] : []),
    ...(items.fixedAssets ? ["固定資産"] : []),
  ];
}

function describeReplacedItems(
  target: FiscalPeriodApiRecord,
  items: CarryItems,
  fixedAssetsBeforeTarget: number,
): string[] {
  const balanceLineCount = target.opening.balanceLines.length;
  const reversalCount = items.reversals ? target.opening.journals.length : 0;
  const fixedAssetCount = items.fixedAssets ? fixedAssetsBeforeTarget : 0;
  return [
    ...(items.balances && balanceLineCount > 0
      ? [`期首のBS ${balanceLineCount} 行`]
      : []),
    ...(reversalCount > 0 ? [`再振替 ${reversalCount} 件`] : []),
    ...(fixedAssetCount > 0 ? [`固定資産 ${fixedAssetCount} 件`] : []),
  ];
}

type OpeningRows = {
  balanceSheet: BalanceSheetLayout;
  assetLabels: string[];
  liabilityLabels: string[];
};

type OpeningRow = { label: string; key: string; sideLabel: string };

async function openingRowsOf(
  backend: OpenkkBackendPort,
  period: FiscalPeriodApiRecord,
): Promise<OpeningRows> {
  const balanceSheet = balanceSheetLayoutOf(period.masterSetId);
  const [{ accounts }, fixedAssets] = await Promise.all([
    loadJournalMaster(backend, period.masterSetId),
    backend.fixedAssets.getAll(period.id),
  ]);
  const accountNameById = new Map(
    accounts.map((account) => [account.id, account.name]),
  );
  const fixedAssetAccountNames = [
    ...sumOpeningBookValuesByAccount(
      fixedAssets.map((asset) => ({
        accountName:
          accountNameById.get(asset.bookAccountId) ??
          customCategoryLabel(asset.bookAccountId),
        openingBookValue: asset.openingBookValue,
      })),
    ).keys(),
  ];
  const lines = period.opening.balanceLines;
  return {
    balanceSheet,
    assetLabels: buildOpeningAssetLabels(
      balanceSheet,
      lines,
      fixedAssetAccountNames,
    ).filter((label) => label !== ""),
    liabilityLabels: buildOpeningLiabilityLabels(balanceSheet, lines).filter(
      (label) => label !== "",
    ),
  };
}

function shownRows(rows: OpeningRows): OpeningRow[] {
  return [
    ...rows.assetLabels.map((label) => ({
      label,
      key: openingAssetRowKey(label),
      sideLabel: ASSET_SIDE_LABEL,
    })),
    ...rows.liabilityLabels.map((label) => ({
      label,
      key: openingLiabilityRowKey(label),
      sideLabel: LIABILITY_AND_EQUITY_SIDE_LABEL,
    })),
  ];
}

function hiddenLinesOf(
  rows: OpeningRows,
  period: FiscalPeriodApiRecord,
): Array<{ accountId: string; name: string; amount: number }> {
  return hiddenOpeningLines(
    rows.balanceSheet,
    period.opening.balanceLines,
    rows.assetLabels,
    rows.liabilityLabels,
  ).map((line) => ({ ...line, name: line.accountId.slice(2) }));
}

function rowAmountsOf(
  balances: readonly string[],
  rows: OpeningRows,
): Record<string, string> {
  const amounts: Record<string, string> = {};
  for (const argument of balances) {
    const separator = argument.lastIndexOf(ROW_AMOUNT_SEPARATOR);
    const name = argument.slice(0, Math.max(0, separator)).trim();
    const amount = argument.slice(separator + 1).trim();
    if (separator < 0 || name === "" || amount === "") {
      throw new CliUsageError(
        `期首の残高は 行=金額 の形で指定してください: ${argument}`,
      );
    }
    if (!AMOUNT_ARGUMENT.test(amount)) {
      throw new CliUsageError(
        `期首の残高は 行=金額 の形で、金額は 1 以上の整数 (元入金はマイナスも書けます) で指定してください: ${argument}`,
      );
    }
    const row = requireOpeningRow(name, rows);
    if (Object.hasOwn(amounts, row.key)) {
      throw new CliUsageError(
        `同じ行が 2 回指定されています: ${openingRowDisplayLabel(rows.balanceSheet, row.label)}`,
      );
    }
    if (startsWithNegativeAmountSign(amount) && !isOpeningCapitalRow(row.key)) {
      throw new CliUsageError(
        `マイナスの金額を書けるのは元入金だけです: ${argument}`,
      );
    }
    if (!openingAmountsAreValid({ [row.key]: amount })) {
      throw cliRefusal(TOO_LARGE_AMOUNT_MESSAGE);
    }
    amounts[row.key] = amount;
  }
  return amounts;
}

function requireOpeningRow(
  argumentName: string,
  rows: OpeningRows,
): OpeningRow {
  const all = shownRows(rows);
  const sideSeparator = argumentName.indexOf(SIDE_SEPARATOR);
  const sideLabel =
    sideSeparator < 0 ? null : argumentName.slice(0, sideSeparator).trim();
  const sided =
    sideLabel === ASSET_SIDE_LABEL ||
    sideLabel === LIABILITY_AND_EQUITY_SIDE_LABEL;
  const name = sided
    ? argumentName.slice(sideSeparator + 1).trim()
    : argumentName;
  const matching = all.filter(
    (row) =>
      (!sided || row.sideLabel === sideLabel) &&
      (row.label === name ||
        openingRowDisplayLabel(rows.balanceSheet, row.label) === name),
  );
  const [onlyRow] = matching;
  if (onlyRow != null && matching.length === 1) return onlyRow;
  if (matching.length > 1) {
    throw cliRefusal(
      `「${name}」は資産と負債・純資産の両方の行にあります。${ASSET_SIDE_LABEL}${SIDE_SEPARATOR}${name}=金額 か ${LIABILITY_AND_EQUITY_SIDE_LABEL}${SIDE_SEPARATOR}${name}=金額 と、側を付けて指定してください。`,
    );
  }
  const onTheOtherSide = sided
    ? (all.find(
        (row) =>
          row.sideLabel !== sideLabel &&
          (row.label === name ||
            openingRowDisplayLabel(rows.balanceSheet, row.label) === name),
      ) ?? null)
    : null;
  if (onTheOtherSide != null) {
    throw cliRefusal(
      `${sideLabel}の側に「${name}」の行はありません。${onTheOtherSide.sideLabel}${SIDE_SEPARATOR}${name}=金額 と書いてください。`,
    );
  }
  const rowHoldingIt =
    balanceSheetRowLabel(rows.balanceSheet, "asset", name) ??
    balanceSheetRowLabel(rows.balanceSheet, "liability", name);
  if (rowHoldingIt != null) {
    throw cliRefusal(
      `「${name}」は「${rowHoldingIt}」の行に入ります。行の名前で指定してください。`,
    );
  }
  throw cliRefusal(
    `期首のBSに「${name}」の行はありません。行は ${all.map((row) => openingRowDisplayLabel(rows.balanceSheet, row.label)).join("・")} です。`,
  );
}

async function requirePeriodJustBefore(
  backend: OpenkkBackendPort,
  target: FiscalPeriodApiRecord,
  periodId: string | null,
): Promise<FiscalPeriodApiRecord> {
  if (periodId != null) {
    const source = await requireFiscalPeriod(backend, periodId);
    if (!endsTheDayBefore(source, target)) {
      throw cliRefusal(
        `${source.name} は ${target.name} のすぐ前の期間ではありません。同じ帳簿からは、終了日の翌日から ${target.name} が始まる期間だけ引き継げます。`,
      );
    }
    return source;
  }
  const source = (await backend.fiscalPeriods.getAll()).find((period) =>
    endsTheDayBefore(period, target),
  );
  if (source == null) {
    throw cliRefusal(
      `この帳簿に ${target.name} のすぐ前の期間 (${target.startDate} の前の日に終わる期間) がありません。別の帳簿ファイルから引き継ぐときは --from を付けてください。`,
    );
  }
  return source;
}

function endsTheDayBefore(
  source: FiscalPeriodApiRecord,
  target: FiscalPeriodApiRecord,
): boolean {
  return (
    source.id !== target.id &&
    buildNextFiscalPeriodSuggestion(source.endDate).startDate ===
      target.startDate
  );
}

async function requireCarryoverSource(
  backend: OpenkkBackendPort,
  periodId: string | null,
): Promise<FiscalPeriodApiRecord> {
  if (periodId != null) return requireFiscalPeriod(backend, periodId);
  const periods = await backend.fiscalPeriods.getAll();
  const [onlyPeriod] = periods;
  if (onlyPeriod == null) {
    throw cliRefusal("引き継ぎ元の帳簿に会計期間がありません");
  }
  if (periods.length > 1) {
    throw new CliUsageError(
      `引き継ぎ元の帳簿に会計期間が ${periods.length} つあります。--from-period で選んでください。`,
    );
  }
  return onlyPeriod;
}
