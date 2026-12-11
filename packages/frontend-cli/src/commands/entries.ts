import {
  assertEntryImportSize,
  parseIsoLocalDate,
  countEntriesLikeStoredOnes,
  entriesToTakeIn,
  unknownCategoryValues,
  applyJournalTableChanges,
  formatJournalExport,
  hasJournalTableChanges,
  importEntryRecords,
  isMaterializedVirtualEntry,
  OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  OUT_OF_SCOPE_TAX_CATEGORY_ID,
  JOURNAL_FILE_KINDS,
  loadEntryRecords,
  loadJournalMaster,
  planJournalImport,
  storedEntryToRecord,
  TOO_LARGE_AMOUNT_MESSAGE,
  type EntryLineMaster,
  type EntryRecord,
  type FiscalPeriodApiRecord,
  type JournalFileKind,
  type JournalTableChanges,
  type JournalTableMaster,
  type JournalTableProblem,
} from "@rubydogjp/openkk-driver";

import {
  CliRefusal,
  CliUsageError,
  cliRefusal,
  type CliOutput,
} from "../cli-output.js";
import {
  requireFiscalPeriod,
  writeNewTextFile,
  type CliCommandContext,
  type CliOptions,
} from "../command-context.js";
import { requireAccountByExactName } from "./records.js";

const FULL_BUSINESS_RATE_PERCENT = 100;
const AMOUNT_PATTERN = /^(?:[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/;
const BUSINESS_RATE_PATTERN = /^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/;
const BUSINESS_RATE_SCALE = 10000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NO_AUTH_CHECK = () => {};

export async function runEntriesCommand(
  context: CliCommandContext,
): Promise<void> {
  const [subcommand, periodId, ...rest] = context.args;
  const { backend, output, options } = context;
  switch (subcommand) {
    case "list": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      const records = await loadEntryRecords(
        backend,
        period.id,
        await loadJournalMaster(backend, period.masterSetId),
      );
      if (options.json) {
        output.json(records);
        return;
      }
      if (records.length === 0) {
        output.line("仕訳はまだありません");
        return;
      }
      for (const record of records) output.line(formatEntryRow(record));
      return;
    }
    case "add": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      const master = await loadJournalMaster(backend, period.masterSetId);
      const created = await backend.entries.create(
        period.id,
        buildSinglePairInput(options, master),
      );
      const record = storedEntryToRecord(created, period.id, master);
      if (options.json) {
        output.json(record);
        return;
      }
      output.line(`追加しました: ${formatEntryRow(record)}`);
      return;
    }
    case "import": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      const file = rest[0];
      if (file == null) {
        throw new CliUsageError("取り込むファイルを指定してください");
      }
      const filePath = context.files.resolve(file);
      const fileKind = requireJournalFileKind(
        options.format ?? fileExtension(filePath),
      );
      if (period.phase === "pre_closing" || period.phase === "post_closing") {
        throw cliRefusal(
          "仮締めか本締めが済んだ期間には、仕訳を取り込めません",
        );
      }
      assertEntryImportSize(context.files.size(filePath));
      const master = await loadJournalMaster(backend, period.masterSetId);
      const currentEntries = await loadEntryRecords(backend, period.id, master);
      const plan = planJournalImport({
        fileKind,
        bytes: context.files.readBytes(filePath),
        fiscalPeriod: period,
        currentEntries,
        master,
      });
      if (plan.kind === "problems") {
        throw unreadableRowsError(plan.problems, plan.problemCount);
      }
      if (plan.kind === "replace") {
        await replaceEntries(
          context,
          period,
          plan.changes,
          currentEntries,
          master,
        );
        return;
      }
      if (!options.yes) {
        const toTakeIn = entriesToTakeIn(plan.entries, currentEntries);
        const possibleDuplicates = countEntriesLikeStoredOnes(
          plan.entries,
          currentEntries,
        );
        const unknown = unknownCategoryValues(toTakeIn, currentEntries, master);
        const needsConfirmation =
          plan.kind === "add"
            ? toTakeIn.length > 0
            : possibleDuplicates > 0 ||
              unknown.tax.length > 0 ||
              unknown.business.length > 0;
        if (needsConfirmation) {
          if (options.json) {
            output.json({
              applied: false,
              needsYes: true,
              added: toTakeIn.length,
              possibleDuplicates,
              unknownTaxCategories: unknown.tax,
              unknownBusinessCategories: unknown.business,
            });
            return;
          }
          output.line(
            [
              `まだ追加していません。${toTakeIn.length} 件を追加します (今ある仕訳はそのまま残ります)。`,
              possibleDuplicates === 0
                ? ""
                : `重複の可能性があります (${possibleDuplicates} 件)。`,
              unknownCategorySentences(unknown),
              "追加するときは --yes を付けてください。",
            ].join(""),
          );
          return;
        }
      }
      const result = await importEntryRecords(
        backend,
        period.id,
        plan.entries,
        master,
      );
      if (options.json) {
        output.json({
          applied: result.imported > 0,
          needsYes: false,
          added: result.imported,
          skipped: result.skipped,
        });
        return;
      }
      output.line(
        `${plan.kind === "append" && plan.fromLegacyCsv ? "以前の形式の CSV なので、追加だけで" : plan.kind === "add" ? "仕訳番号の列がないので、追加だけで" : ""}取り込みました (${result.imported} 件${result.skipped === 0 ? "" : `。同じ仕訳 ${result.skipped} 件は飛ばしました`})`,
      );
      return;
    }
    case "export": {
      const period = await requireFiscalPeriod(backend, periodId ?? null);
      const fileKind = requireJournalFileKind(options.format ?? "csv");
      const master = await loadJournalMaster(backend, period.masterSetId);
      const entries = await loadEntryRecords(backend, period.id, master);
      const exported = formatJournalExport(fileKind, entries, master);
      const data = fileKind === "json" ? `${exported}\n` : exported;
      if (options.out == null) {
        output.raw(data);
        return;
      }
      const outPath = context.files.resolve(options.out);
      writeNewTextFile(context, outPath, data);
      const exportedCount = entries.filter(
        (entry) => !isMaterializedVirtualEntry(entry),
      ).length;
      output.line(`書き出しました: ${outPath} (${exportedCount} 件)`);
      return;
    }
    default:
      throw new CliUsageError(
        subcommand == null
          ? "entries のあとに list / add / import / export を指定してください"
          : `entries ${subcommand} というコマンドはありません`,
      );
  }
}

function buildSinglePairInput(
  options: CliOptions,
  master: EntryLineMaster & Pick<JournalTableMaster, "accounts">,
) {
  const { date, debit, credit, amount, description } = options;
  if (
    date == null ||
    debit == null ||
    credit == null ||
    amount == null ||
    description == null ||
    description.trim() === ""
  ) {
    throw new CliUsageError(
      "entries add には --date と --debit と --credit と --amount と --description が要ります",
    );
  }
  if (!DATE_PATTERN.test(date) || parseIsoLocalDate(date) == null) {
    throw new CliUsageError("--date は YYYY-MM-DD で指定してください");
  }
  if (!AMOUNT_PATTERN.test(amount)) {
    throw new CliUsageError("--amount は 1 以上の整数で指定してください");
  }
  const value = Number(amount.replaceAll(",", ""));
  if (!Number.isSafeInteger(value)) {
    throw cliRefusal(TOO_LARGE_AMOUNT_MESSAGE);
  }
  const line = (side: "debit" | "credit", accountName: string) => ({
    side,
    bookAccountId: requireAccountByExactName(accountName, master.accounts).id,
    amount: value,
    partnerName: "",
    taxCategoryId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
    businessCategoryId: OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  });
  return {
    date,
    description,
    localId: null,
    businessRate: parseBusinessRatePercent(options.businessRate),
    lines: [line("debit", debit), line("credit", credit)],
  };
}

export function parseBusinessRatePercent(input: string | null): number {
  if (input == null) return 1;
  if (!BUSINESS_RATE_PATTERN.test(input)) {
    throw new CliUsageError(
      "--business-rate は 0〜100 (小数は 2 桁まで) で指定してください",
    );
  }
  const scaledPercent = Math.round(
    (Number(input) * BUSINESS_RATE_SCALE) / FULL_BUSINESS_RATE_PERCENT,
  );
  return scaledPercent / BUSINESS_RATE_SCALE;
}

export function requireJournalFileKind(format: string): JournalFileKind {
  const normalized = format.toLowerCase();
  const fileKind = JOURNAL_FILE_KINDS.find((kind) => kind === normalized);
  if (fileKind == null) {
    throw new CliUsageError(
      "ファイル形式は csv か json です (--format で指定できます)",
    );
  }
  return fileKind;
}

function fileExtension(filePath: string): string {
  const fileName = filePath.slice(
    Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\")) + 1,
  );
  const dot = fileName.lastIndexOf(".");
  return dot <= 0 ? "" : fileName.slice(dot + 1);
}

function unreadableRowsError(
  problems: ReadonlyArray<JournalTableProblem>,
  problemCount: number,
): CliRefusal {
  return new CliRefusal(
    "取り込めない行があります。CSV を直してから、もう一度取り込んでください。",
    [
      ...problems.map(
        (problem) => `${problem.rowNumber} 行目: ${problem.message}`,
      ),
      ...(problemCount > problems.length
        ? [`ほか ${problemCount - problems.length} 件`]
        : []),
    ],
  );
}

function unknownCategorySentences(unknown: {
  tax: readonly string[];
  business: readonly string[];
}): string {
  return [
    unknown.tax.length === 0
      ? ""
      : `未知の税区分があります。カスタム値(${unknown.tax.join("・")})として取り込みます。`,
    unknown.business.length === 0
      ? ""
      : `未知の事業区分があります。カスタム値(${unknown.business.join("・")})として取り込みます。`,
  ].join("");
}

async function replaceEntries(
  context: CliCommandContext,
  period: FiscalPeriodApiRecord,
  changes: JournalTableChanges,
  currentEntries: Parameters<typeof unknownCategoryValues>[1],
  master: EntryLineMaster,
): Promise<void> {
  const { backend, output, options } = context;
  const hasChanges = hasJournalTableChanges(changes);
  if (hasChanges && !options.yes) {
    const unknown = unknownCategoryValues(
      [...changes.added, ...changes.changed.map((change) => change.next)],
      currentEntries,
      master,
    );
    if (options.json) {
      output.json({
        applied: false,
        needsYes: true,
        ...countChanges(changes),
        unknownTaxCategories: unknown.tax,
        unknownBusinessCategories: unknown.business,
      });
      return;
    }
    output.line(
      `まだ上書きしていません。CSV で上書きすると、${describeChanges(changes)} になり、ファイルにない仕訳は消えます。${unknownCategorySentences(unknown)}上書きするときは --yes を付けてください。`,
    );
    return;
  }
  if (hasChanges) {
    await applyJournalTableChanges(
      backend,
      period.id,
      changes,
      master,
      NO_AUTH_CHECK,
    );
  }
  if (options.json) {
    output.json({
      applied: hasChanges,
      needsYes: false,
      ...countChanges(changes),
    });
    return;
  }
  reportChanges(output, hasChanges, changes);
}

function countChanges(changes: JournalTableChanges) {
  return {
    added: changes.added.length,
    changed: changes.changed.length,
    removed: changes.removed.length,
    unchanged: changes.unchangedCount,
  };
}

function reportChanges(
  output: CliOutput,
  hasChanges: boolean,
  changes: JournalTableChanges,
): void {
  output.line(
    hasChanges
      ? `上書きしました。${describeChanges(changes)}`
      : "CSV は今の仕訳と同じです",
  );
}

function describeChanges(changes: JournalTableChanges): string {
  return `追加 ${changes.added.length} 件・変更 ${changes.changed.length} 件・削除 ${changes.removed.length} 件 (そのまま ${changes.unchangedCount} 件)`;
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
