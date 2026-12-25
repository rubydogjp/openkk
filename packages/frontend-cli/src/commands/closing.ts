import {
  buildFinalClosingPayload,
  cashShortageMessage,
  firstCashShortage,
  fiscalPeriodPhaseLabel,
  fixedAssetPurchaseMismatches,
  fixedAssetPurchaseMismatchMessage,
  isFiscalPeriodUnfinished,
  loadFiscalPeriodReportInput,
  loadJournalMaster,
  unfinishedPeriodNotice,
} from "@rubydogjp/openkk-driver";

import { CliUsageError, cliRefusal } from "../cli-output.js";
import {
  requireFiscalPeriod,
  type CliCommandContext,
} from "../command-context.js";

const CLOSING_SUBCOMMANDS = new Set(["pre", "cancel", "final"]);
const FIXED_ASSETS_COMMAND = "fixed-assets";

export async function runClosingCommand(
  context: CliCommandContext,
): Promise<void> {
  const [subcommand, periodId] = context.args;
  const { backend, output, options } = context;
  if (subcommand == null || !CLOSING_SUBCOMMANDS.has(subcommand)) {
    throw new CliUsageError(
      subcommand == null
        ? "closing のあとに pre / cancel / final を指定してください"
        : `closing ${subcommand} というコマンドはありません`,
    );
  }
  const period = await requireFiscalPeriod(backend, periodId ?? null);
  const report = (label: string, phase: typeof period.phase) =>
    output.line(`${label}: ${period.name} (${fiscalPeriodPhaseLabel(phase)})`);
  switch (subcommand) {
    case "pre": {
      if (
        !options.yes &&
        isFiscalPeriodUnfinished(period.endDate, context.today())
      ) {
        throw cliRefusal(
          `${unfinishedPeriodNotice(period.endDate)}このまま仮締めするときは --yes を付けてください。`,
        );
      }
      const input = await loadFiscalPeriodReportInput(
        backend,
        period,
        context.today(),
      );
      const updated = await backend.preClosings.run(period.id);
      report("仮締めしました", updated.phase);
      const mismatches = fixedAssetPurchaseMismatchMessage(
        fixedAssetPurchaseMismatches({
          assets: input.assets,
          entries: input.entries,
          periodStartDate: period.startDate,
        }),
        FIXED_ASSETS_COMMAND,
      );
      for (const line of mismatches) output.line(line);
      const cashShortage = firstCashShortage(input);
      if (cashShortage != null) output.line(cashShortageMessage(cashShortage));
      return;
    }
    case "cancel": {
      const updated = await backend.preClosings.cancel(period.id);
      report("仮締めを取り消しました", updated.phase);
      return;
    }
    case "final": {
      if (!options.yes) {
        throw cliRefusal(
          "本締めは取り消せません。report で仮の帳票を確かめたうえで、--yes を付けて実行してください。",
        );
      }
      const [input, master] = await Promise.all([
        loadFiscalPeriodReportInput(backend, period, context.today()),
        loadJournalMaster(backend, period.masterSetId),
      ]);
      const updated = await backend.closings.run(
        period.id,
        buildFinalClosingPayload(input, master),
      );
      report("本締めしました", updated.phase);
      return;
    }
  }
}
