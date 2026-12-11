import {
  assetOutsideTheLedgerNotice,
  canRecordDisposal,
  depreciableFixedAssetAccountsOf,
  FIXED_ASSET_STATUS_LABELS,
  fixedAssetDisposalDraft,
  fixedAssetDisposalPreviewEntries,
  fixedAssetDraftDepreciationSnapshot,
  fixedAssetDraftToCreateInput,
  fixedAssetDraftToPatch,
  fixedAssetPurchaseEntryLabel,
  fixedAssetStatusRequiresDisposal,
  fixedAssetToDraft,
  formatAmount,
  isDepreciatedByTheLedger,
  loadFiscalPeriodReportInput,
  newFixedAssetDraft,
  parseAmount,
  PURCHASE_ENTRY_LOOKALIKE_NOTICE,
  purchaseEntryLookalikeLines,
  purchaseEntryLookalikes,
  revertFixedAssetDisposalDraft,
  straightLineDepreciationRate,
  validateFixedAssetDisposalWhen,
  validateFixedAssetDraft,
  type EntryRecord,
  type FiscalPeriodApiRecord,
  type FixedAsset,
  type FixedAssetAcquisitionPaidFrom,
  type FixedAssetDisposalAnswers,
  type FixedAssetDisposalProceedsTo,
  type FixedAssetDraft,
} from "@rubydogjp/openkk-driver";

import { CliRefusal, CliUsageError, cliRefusal } from "../cli-output.js";
import {
  requireFiscalPeriod,
  type CliCommandContext,
  type CliOptions,
} from "../command-context.js";
import { parseBusinessRatePercent } from "./entries.js";

const NO_PURCHASE_ENTRY = "none";
const PAID_FROM_VALUES: ReadonlyMap<
  string,
  FixedAssetAcquisitionPaidFrom | null
> = new Map([
  ["bank", "bank"],
  ["cash", "cash"],
  ["payable", "payable"],
  ["owner", "owner"],
  [NO_PURCHASE_ENTRY, null],
]);
const PROCEEDS_TO_VALUES: ReadonlyMap<string, FixedAssetDisposalProceedsTo> =
  new Map([
    ["bank", "bank"],
    ["cash", "cash"],
    ["owner", "owner"],
    ["receivable", "receivable"],
  ]);
const COST_PATTERN = /^(?:[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/;
const ZERO_OR_MORE_PATTERN = /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/;
const LIFE_PATTERN = /^[1-9]\d*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EDITABLE_OPTIONS: ReadonlyArray<keyof CliOptions> = [
  "name",
  "account",
  "date",
  "cost",
  "life",
  "openingBookValue",
  "businessRate",
  "paidFrom",
];

export async function runFixedAssetsCommand(
  context: CliCommandContext,
): Promise<void> {
  const [subcommand, periodId, assetId] = context.args;
  const { backend, output, options } = context;
  const period = await requireFiscalPeriod(backend, periodId ?? null);
  if (subcommand !== "list") {
    assertFixedAssetsChangeable(period, subcommand === "add");
  }
  const { assets, entries } = await loadFiscalPeriodReportInput(
    backend,
    period,
    context.today(),
  );
  const requireAsset = () => {
    const asset = assets.find((candidate) => candidate.id === assetId);
    if (asset == null) {
      throw cliRefusal(`固定資産が見つかりません: ${assetId ?? ""}`);
    }
    return asset;
  };
  const report = (label: string, saved: { id: string; name: string }) =>
    output.line(`${label}: ${saved.id}  ${saved.name}`);
  switch (subcommand) {
    case "list": {
      if (options.json) {
        output.json(await backend.fixedAssets.getAll(period.id));
        return;
      }
      if (assets.length === 0) {
        output.line("固定資産はまだありません");
        return;
      }
      for (const asset of assets) output.line(formatAssetRow(asset, period));
      return;
    }
    case "add": {
      const draft = editedDraft(
        newFixedAssetDraft(
          period,
          depreciableFixedAssetAccountsOf(period.masterSetId),
        ),
        options,
        period,
        null,
      );
      assertDraftFits(draft, period, null, options);
      assertNoLookalike(draft, period, entries, options.yes);
      const created = await backend.fixedAssets.create(
        period.id,
        fixedAssetDraftToCreateInput(
          draft,
          requireBookAccountId(draft),
          period.startDate,
        ),
      );
      if (options.json) {
        output.json(created);
        return;
      }
      report("追加しました", created);
      return;
    }
    case "update": {
      const asset = requireAssetInTheLedger(requireAsset());
      if (EDITABLE_OPTIONS.every((option) => options[option] == null)) {
        throw new CliUsageError(
          "直す項目を --name・--account・--date・--cost・--life・--opening-book-value・--business-rate・--paid-from で指定してください",
        );
      }
      const before = fixedAssetToDraft(asset);
      const draft = editedDraft(before, options, period, before);
      assertDraftFits(draft, period, asset.usefulLife, options);
      if (before.acquisitionPaidFrom == null) {
        assertNoLookalike(draft, period, entries, options.yes);
      }
      const patched = await backend.fixedAssets.patch(
        period.id,
        asset.id,
        fixedAssetDraftToPatch(
          draft,
          requireBookAccountId(draft),
          period.startDate,
        ),
      );
      if (options.json) {
        output.json(patched);
        return;
      }
      report("直しました", patched);
      return;
    }
    case "sell":
    case "scrap": {
      const asset = requireAssetInTheLedger(requireAsset());
      if (!canRecordDisposal(asset.status)) {
        throw cliRefusal(
          `「${asset.name}」はもう${FIXED_ASSET_STATUS_LABELS[asset.status]}です。記録を取り消すときは fixed-assets cancel-disposal を使ってください。`,
        );
      }
      const answers = disposalAnswers(subcommand, options);
      const problem = validateFixedAssetDisposalWhen({
        asset,
        answers,
        periodStartDate: period.startDate,
        periodEndDate: period.endDate,
      });
      if (problem != null) throw cliRefusal(problem);
      const patched = await backend.fixedAssets.patch(
        period.id,
        asset.id,
        fixedAssetDraftToPatch(
          fixedAssetDisposalDraft(asset, answers),
          asset.bookAccountId,
          period.startDate,
        ),
      );
      if (options.json) {
        output.json(patched);
        return;
      }
      report(
        subcommand === "sell" ? "売却を記録しました" : "廃棄を記録しました",
        patched,
      );
      output.line("本締めで入る仕訳:");
      for (const entry of fixedAssetDisposalPreviewEntries({
        asset,
        answers,
        periodStartDate: period.startDate,
        masterSetId: period.masterSetId,
      })) {
        output.line(`  ${formatEntryRow(entry)}`);
      }
      return;
    }
    case "cancel-disposal": {
      const asset = requireAssetInTheLedger(requireAsset());
      if (!fixedAssetStatusRequiresDisposal(asset.status)) {
        throw cliRefusal(`「${asset.name}」には売却・廃棄の記録がありません`);
      }
      const reverted = revertFixedAssetDisposalDraft(
        fixedAssetToDraft(asset),
        period,
      );
      const patched = await backend.fixedAssets.patch(
        period.id,
        asset.id,
        fixedAssetDraftToPatch(reverted, asset.bookAccountId, period.startDate),
      );
      if (options.json) {
        output.json(patched);
        return;
      }
      report(
        `売却・廃棄を取り消しました (${FIXED_ASSET_STATUS_LABELS[reverted.status]})`,
        patched,
      );
      return;
    }
    case "delete": {
      const asset = requireAsset();
      if (!options.yes) {
        throw cliRefusal(
          isDepreciatedByTheLedger(asset) &&
            asset.acquisitionDate < period.startDate &&
            !fixedAssetStatusRequiresDisposal(asset.status)
            ? `「${asset.name}」は前の年からの資産です。売った・捨てたときは、消さずに fixed-assets sell か scrap で記録してください。消すときは --yes を付けてください。`
            : `「${asset.name}」を消すと戻せません。消すときは --yes を付けてください。`,
        );
      }
      await backend.fixedAssets.remove(period.id, asset.id);
      if (options.json) {
        output.json({ deletedFixedAssetId: asset.id });
        return;
      }
      report("消しました", asset);
      return;
    }
  }
}

function assertFixedAssetsChangeable(
  period: FiscalPeriodApiRecord,
  adding: boolean,
): void {
  if (period.phase === "pre_opening" && !adding) {
    throw cliRefusal(
      "始める前の期間では、固定資産は足すことだけができます。直す・消す・売却や廃棄の記録は、periods start で始めてからにしてください。",
    );
  }
  if (period.phase === "pre_closing") {
    throw cliRefusal(
      "仮締めした期間の固定資産は変えられません。直すときは closing cancel で仮締めを取り消してください。",
    );
  }
  if (period.phase === "post_closing") {
    throw cliRefusal("本締めした期間の固定資産は変えられません。");
  }
}

function requireAssetInTheLedger(asset: FixedAsset): FixedAsset {
  if (!isDepreciatedByTheLedger(asset)) {
    throw cliRefusal(assetOutsideTheLedgerNotice(asset));
  }
  return asset;
}

function editedDraft(
  base: FixedAssetDraft,
  options: CliOptions,
  period: FiscalPeriodApiRecord,
  stored: FixedAssetDraft | null,
): FixedAssetDraft {
  const life = options.life == null ? base.usefulLife : parseLife(options.life);
  const businessRateInput = options.businessRate ?? base.businessRateInput;
  return {
    ...base,
    name: options.name ?? base.name,
    bookAccountId:
      options.account == null
        ? base.bookAccountId
        : requireFixedAssetAccount(options.account, period).id,
    acquisitionDate: options.date ?? base.acquisitionDate,
    acquisitionCost: options.cost ?? base.acquisitionCost,
    usefulLife: life,
    depreciationRate:
      stored != null && life === stored.usefulLife
        ? stored.depreciationRate
        : straightLineDepreciationRate(period.masterSetId, life),
    openingBookValue: options.openingBookValue ?? base.openingBookValue,
    businessRateInput,
    businessRate:
      businessRateInput === base.businessRateInput ? base.businessRate : null,
    acquisitionPaidFrom:
      options.paidFrom == null
        ? base.acquisitionPaidFrom
        : parsePaidFrom(options.paidFrom),
  };
}

function assertDraftFits(
  draft: FixedAssetDraft,
  period: FiscalPeriodApiRecord,
  storedUsefulLife: number | null,
  options: CliOptions,
): void {
  const boughtBefore = draft.acquisitionDate < period.startDate;
  if (!boughtBefore && options.openingBookValue != null) {
    throw cliRefusal(
      "--opening-book-value (期首の未償却残高) は期首より前に取得した資産だけに付けてください",
    );
  }
  if (boughtBefore && draft.openingBookValue.trim() === "") {
    throw cliRefusal(
      "期首より前に取得した資産は --opening-book-value で期首の未償却残高を指定してください",
    );
  }
  if (
    draft.acquisitionPaidFrom != null &&
    draft.acquisitionDate < period.startDate
  ) {
    throw cliRefusal(
      "期首より前に取得した資産には購入の仕訳を作れません。--paid-from を外してください (直すときは --paid-from none)。",
    );
  }
  const problem = validateFixedAssetDraft({
    draft,
    periodStartDate: period.startDate,
    periodEndDate: period.endDate,
    storedUsefulLife,
    currentBookValue:
      fixedAssetDraftDepreciationSnapshot({
        draft,
        periodStartDate: period.startDate,
        asOf: period.endDate,
      })?.bookValue ?? parseAmount(draft.acquisitionCost),
  });
  if (problem != null) throw cliRefusal(problem);
}

function assertNoLookalike(
  draft: FixedAssetDraft,
  period: FiscalPeriodApiRecord,
  entries: ReadonlyArray<EntryRecord>,
  yes: boolean,
): void {
  if (yes) return;
  const lookalikes = purchaseEntryLookalikes({
    draft,
    periodStartDate: period.startDate,
    entries,
  });
  if (lookalikes.length === 0) return;
  throw new CliRefusal(
    `${PURCHASE_ENTRY_LOOKALIKE_NOTICE}このまま保存するときは --yes を付けてください。`,
    purchaseEntryLookalikeLines(lookalikes),
  );
}

function requireBookAccountId(draft: FixedAssetDraft): string {
  if (draft.bookAccountId == null) {
    throw new CliUsageError("--account で勘定科目を指定してください");
  }
  return draft.bookAccountId;
}

function requireFixedAssetAccount(
  accountName: string,
  period: FiscalPeriodApiRecord,
): { id: string; name: string } {
  const accounts = depreciableFixedAssetAccountsOf(period.masterSetId);
  const account = accounts.find(
    (candidate) => candidate.name === accountName.trim(),
  );
  if (account == null) {
    throw cliRefusal(
      `「${accountName}」は減価償却する固定資産の科目ではありません。${accounts.map((candidate) => candidate.name).join("・")} のどれかを指定してください。`,
    );
  }
  return account;
}

export function assertFixedAssetOptions(
  subcommand: string,
  options: CliOptions,
): void {
  if (subcommand === "add") {
    if (
      options.name == null ||
      options.account == null ||
      options.date == null ||
      options.cost == null ||
      options.life == null
    ) {
      throw new CliUsageError(
        "fixed-assets add には --name と --account と --date と --cost と --life が要ります",
      );
    }
  }
  if (options.date != null) requireDate(options.date);
  if (options.cost != null && !COST_PATTERN.test(options.cost)) {
    throw new CliUsageError("--cost は 1 以上の整数で指定してください");
  }
  if (
    options.openingBookValue != null &&
    !ZERO_OR_MORE_PATTERN.test(options.openingBookValue)
  ) {
    throw new CliUsageError(
      "--opening-book-value は 0 以上の整数で指定してください",
    );
  }
  if (options.life != null) parseLife(options.life);
  if (options.businessRate != null) {
    parseBusinessRatePercent(options.businessRate);
  }
  if (options.paidFrom != null) parsePaidFrom(options.paidFrom);
  if (subcommand === "add" && options.paidFrom === NO_PURCHASE_ENTRY) {
    throw new CliUsageError(
      "購入の仕訳を作らないときは --paid-from を付けずに追加してください",
    );
  }
  if (subcommand === "sell" || subcommand === "scrap") {
    disposalAnswers(subcommand, options);
  }
}

function disposalAnswers(
  subcommand: "sell" | "scrap",
  options: CliOptions,
): FixedAssetDisposalAnswers {
  if (options.date == null) {
    throw new CliUsageError(
      subcommand === "sell"
        ? "fixed-assets sell には --date (売った日) と --price (売った金額) が要ります"
        : "fixed-assets scrap には --date (捨てた日) が要ります",
    );
  }
  requireDate(options.date);
  if (subcommand === "scrap") {
    return {
      kind: "disposed",
      disposalDate: options.date,
      disposalPrice: "",
      disposalProceedsTo: null,
    };
  }
  if (options.price == null || !ZERO_OR_MORE_PATTERN.test(options.price)) {
    throw new CliUsageError(
      "--price (売った金額) は 0 以上の整数で指定してください",
    );
  }
  const soldForMoney = parseAmount(options.price) > 0;
  if (soldForMoney && options.proceedsTo == null) {
    throw new CliUsageError(
      "--proceeds-to で代金の入った先 (bank / cash / owner / receivable) を指定してください",
    );
  }
  if (!soldForMoney && options.proceedsTo != null) {
    throw new CliUsageError(
      "売った金額が 0 円のときは --proceeds-to を付けないでください",
    );
  }
  const proceedsTo =
    options.proceedsTo == null
      ? null
      : (PROCEEDS_TO_VALUES.get(options.proceedsTo) ?? null);
  if (soldForMoney && proceedsTo == null) {
    throw new CliUsageError(
      "--proceeds-to は bank / cash / owner / receivable のどれかで指定してください",
    );
  }
  return {
    kind: "sold",
    disposalDate: options.date,
    disposalPrice: options.price,
    disposalProceedsTo: proceedsTo,
  };
}

function requireDate(date: string): void {
  if (!DATE_PATTERN.test(date)) {
    throw new CliUsageError("--date は YYYY-MM-DD で指定してください");
  }
}

function parseLife(life: string): number {
  if (!LIFE_PATTERN.test(life)) {
    throw new CliUsageError(
      "--life は耐用年数 (1 以上の整数) で指定してください",
    );
  }
  return Number(life);
}

function parsePaidFrom(paidFrom: string): FixedAssetAcquisitionPaidFrom | null {
  if (!PAID_FROM_VALUES.has(paidFrom)) {
    throw new CliUsageError(
      "--paid-from は bank / cash / payable / owner (直すときは none も) のどれかで指定してください",
    );
  }
  return PAID_FROM_VALUES.get(paidFrom) ?? null;
}

function formatAssetRow(
  asset: FixedAsset,
  period: FiscalPeriodApiRecord,
): string {
  const purchase =
    asset.acquisitionDate < period.startDate
      ? []
      : [
          `購入の仕訳 ${fixedAssetPurchaseEntryLabel(asset.acquisitionPaidFrom)}`,
        ];
  return [
    asset.id,
    asset.name,
    asset.accountName,
    `取得 ${asset.acquisitionDate}`,
    `${formatAmount(asset.acquisitionCost)} 円`,
    FIXED_ASSET_STATUS_LABELS[asset.status],
    `帳簿価額 ${formatAmount(asset.currentBookValue)} 円`,
    ...purchase,
  ].join("  ");
}

function formatEntryRow(record: EntryRecord): string {
  const lines = record.lines
    .map(
      (line) =>
        `${line.side === "debit" ? "借" : "貸"} ${line.accountName} ${line.amount}`,
    )
    .join(" / ");
  return [record.date, lines, record.description].join("  ");
}
