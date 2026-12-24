import {
  buildFiscalPeriodBookFilename,
  buildNextFiscalPeriodSuggestion,
  fiscalPeriodPhaseLabel,
  isReadyForCarryover,
  LEGACY_PURGED_PERIOD_LABEL,
  carryOverFromBackend,
  countDatedOutside,
  holdsTheOpeningOfItsStart,
  START_DATE_HELD_BY_OPENING_NOTICE,
  validateFiscalPeriodDates,
} from "@rubydogjp/openkk-driver";
import type { FiscalPeriodApiRecord } from "@rubydogjp/openkk-driver";

import { CliUsageError, cliRefusal } from "../cli-output.js";
import {
  chooseReversals,
  loadReversalCandidates,
  openingCarryCommand,
  shellWord,
  tellReversalCandidates,
} from "./records.js";
import {
  writeCopiedBook,
  writeNewBook,
  requireFiscalPeriod,
  type CliCommandContext,
} from "../command-context.js";

export async function runPeriodsCommand(
  input: CliCommandContext,
): Promise<void> {
  const [subcommand, ...rest] = input.args;
  const { backend, output, options } = input;
  switch (subcommand) {
    case "list": {
      const periods = await backend.fiscalPeriods.getAll();
      if (options.json) {
        output.json(periods);
        return;
      }
      if (periods.length === 0) {
        output.line("会計期間はまだありません");
        return;
      }
      for (const period of periods) output.line(formatPeriodRow(period));
      return;
    }
    case "show": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      if (options.json) {
        output.json(period);
        return;
      }
      output.lines(formatPeriodDetail(period));
      return;
    }
    case "create": {
      if (
        options.name == null ||
        options.start == null ||
        options.end == null
      ) {
        throw new CliUsageError(
          "periods create には --name と --start と --end が要ります",
        );
      }
      assertFiscalPeriodInput(options.name, options.start, options.end, null);
      const created = await backend.fiscalPeriods.create({
        name: options.name,
        startDate: options.start,
        endDate: options.end,
      });
      if (options.json) {
        output.json(created);
        return;
      }
      output.line(`作成しました: ${formatPeriodRow(created)}`);
      return;
    }
    case "update": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      if (
        options.name == null &&
        options.start == null &&
        options.end == null
      ) {
        throw new CliUsageError(
          "periods update には --name・--start・--end のどれかが要ります",
        );
      }
      if (period.phase !== "pre_opening") {
        throw cliRefusal(
          "名前と日付を直せるのは、開始する前の会計期間だけです",
        );
      }
      const name = options.name ?? period.name;
      const startDate = options.start ?? period.startDate;
      const endDate = options.end ?? period.endDate;
      assertFiscalPeriodInput(name, startDate, endDate, period);
      if (startDate !== period.startDate) {
        const fixedAssets = await backend.fixedAssets.getAll(period.id);
        if (holdsTheOpeningOfItsStart(period.opening, fixedAssets)) {
          throw cliRefusal(
            fixedAssets.some((asset) => asset.openingBookValue !== null)
              ? START_DATE_HELD_BY_OPENING_NOTICE
              : `期首の残高があるため、開始日は変えられません (今の開始日の時点の値です)。終了日は変えられます。別の開始日にするときは、opening set ${period.id} --yes で期首のBSを空にしてから開始日を変え、新しい開始日の時点の残高を入れ直してください。`,
          );
        }
      }
      const reversalsOutside = countDatedOutside(period.opening.journals, {
        startDate,
        endDate,
      });
      if (reversalsOutside > 0 && !options.yes) {
        throw cliRefusal(
          `期間外のデータ (再振替 ${reversalsOutside} 件) はこの日付にすると破棄されます。引き継いだデータに注意し、直すときは --yes を付けてください。`,
        );
      }
      const updated = await backend.fiscalPeriods.patch(period.id, {
        name,
        startDate,
        endDate,
      });
      if (options.json) {
        output.json(updated);
        return;
      }
      output.line(`直しました: ${formatPeriodRow(updated)}`);
      return;
    }
    case "delete": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      if (!options.yes) {
        throw cliRefusal(
          `「${period.name}」のデータを消します (戻せません)。消すときは --yes を付けてください。`,
        );
      }
      await backend.fiscalPeriods.remove(period.id);
      if (options.json) {
        output.json({ deletedFiscalPeriodId: period.id });
        return;
      }
      output.line(`消しました: ${formatPeriodRow(period)}`);
      return;
    }
    case "start": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      const started = await backend.fiscalPeriods.start(period.id);
      if (options.json) {
        output.json(started);
        return;
      }
      output.line(`開始しました: ${formatPeriodRow(started)}`);
      return;
    }
    case "receive": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      if (period.phase !== "post_closing") {
        throw cliRefusal(
          "書類の受け取りは本締めのあとに記録できます。closing final で本締めしてから実行してください。",
        );
      }
      const updated = await backend.fiscalPeriods.patch(period.id, {
        documentsReceivedCompleted: true,
      });
      if (options.json) {
        output.json(updated);
        return;
      }
      output.line(`書類を受け取りました: ${formatPeriodRow(updated)}`);
      return;
    }
    case "next": {
      const source = await requireFiscalPeriod(backend, rest[0] ?? null);
      const suggestion = buildNextFiscalPeriodSuggestion(source.endDate);
      const name = options.name ?? suggestion.name;
      const startDate = options.start ?? suggestion.startDate;
      const endDate = options.end ?? suggestion.endDate;
      assertFiscalPeriodInput(name, startDate, endDate, null);
      const candidates = await loadReversalCandidates(backend, source);
      const chosen = chooseReversals(candidates, options.reversals);
      const reversalCandidates = candidates.length;
      if (options.out != null) {
        const bookPath = input.files.resolve(options.out);
        const carriedOver = isReadyForCarryover(source);
        const period = await writeNewBook(input, bookPath, async (book) => {
          const created = await book.backend.fiscalPeriods.create({
            name,
            startDate,
            endDate,
          });
          return carriedOver
            ? await carryOverFromBackend(
                backend,
                source,
                book.backend,
                created.id,
                input.today(),
                chosen ?? [],
              )
            : created;
        });
        if (options.json) {
          output.json({
            file: bookPath,
            fiscalPeriod: period,
            carriedOver,
            reversalCandidates,
          });
          return;
        }
        output.line(
          `次の期間のファイルを作りました: ${bookPath}  ${formatPeriodRow(period)}`,
        );
        const carryCommand = openingCarryCommand(
          input,
          { bookPath, periodId: period.id },
          { bookPath: input.bookPath, periodId: source.id },
        );
        if (!carriedOver) {
          output.line(
            `${source.name} はまだ本締めと書類の受け取りを終えていないので、引き継いでいません。終えたら ${carryCommand}${options.reversals == null ? "" : ` --reversals ${shellWord(options.reversals)}`} で引き継げます。`,
          );
          return;
        }
        output.line("期首のBSと固定資産を引き継ぎました");
        tellReversalCandidates(output, candidates, chosen, 0, carryCommand);
        return;
      }
      const created = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: source.id,
        name,
        startDate,
        endDate,
        carryBalances: true,
        reversalEntryIds: chosen ?? [],
        carryFixedAssets: true,
      });
      if (options.json) {
        output.json({
          file: null,
          fiscalPeriod: created,
          carriedOver: true,
          reversalCandidates,
        });
        return;
      }
      output.line(`次の期間を作成しました: ${formatPeriodRow(created)}`);
      tellReversalCandidates(
        output,
        candidates,
        chosen,
        0,
        openingCarryCommand(
          input,
          { bookPath: input.bookPath, periodId: created.id },
          null,
        ),
      );
      return;
    }
    case "export": {
      const period = await requireFiscalPeriod(backend, rest[0] ?? null);
      const bookPath = input.files.resolve(
        options.out ?? buildFiscalPeriodBookFilename(period),
      );
      await writeCopiedBook(input, bookPath, (workingPath) =>
        input.copyFiscalPeriodInto(period.id, workingPath),
      );
      if (options.json) {
        output.json({ file: bookPath, fiscalPeriod: period });
        return;
      }
      output.line(
        `バックアップしました: ${bookPath}  ${formatPeriodRow(period)}`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        subcommand == null
          ? "periods のあとに list / show / create / update / delete / start / receive / next / export を指定してください"
          : `periods ${subcommand} というコマンドはありません`,
      );
  }
}

export function assertFiscalPeriodInput(
  name: string,
  startDate: string,
  endDate: string,
  stored: FiscalPeriodApiRecord | null,
): void {
  if (name.trim() === "") {
    throw new CliUsageError("--name に会計期間の名称を入れてください");
  }
  const dates = validateFiscalPeriodDates(startDate, endDate, stored);
  if (!dates.ok) throw new CliUsageError(dates.message);
}

function formatPeriodRow(period: FiscalPeriodApiRecord): string {
  return [
    period.id,
    `${period.startDate}..${period.endDate}`,
    periodStatusLabel(period),
    period.name,
  ].join("  ");
}

function formatPeriodDetail(period: FiscalPeriodApiRecord): string[] {
  const heading = [
    `ID: ${period.id}`,
    `名称: ${period.name}`,
    `期間: ${period.startDate}..${period.endDate}`,
    `状態: ${periodStatusLabel(period)}`,
  ];
  if (period.archiveStatus === "purged") return heading;
  return [
    ...heading,
    `期首のBS: ${period.openingBalancesCompleted ? "入力済み" : "未入力"}`,
    `書類の受け取り: ${period.documentsReceivedCompleted ? "済み" : "まだ"}`,
  ];
}

function periodStatusLabel(period: FiscalPeriodApiRecord): string {
  return period.archiveStatus === "purged"
    ? LEGACY_PURGED_PERIOD_LABEL
    : fiscalPeriodPhaseLabel(period.phase);
}
