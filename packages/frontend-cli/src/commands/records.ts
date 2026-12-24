import {
  buildBookAccountLabels,
  formatAmount,
  isOpeningCarryoverCandidate,
  journalEntryNumber,
  loadEntryRecords,
  loadJournalMaster,
  parseAmount,
  type EntryRecord,
  type FiscalPeriodApiRecord,
  type OpenkkBackendPort,
} from "@rubydogjp/openkk-driver";

import { CliUsageError, cliRefusal, type CliOutput } from "../cli-output.js";
import type { CliCommandContext } from "../command-context.js";

const PLAIN_SHELL_WORD = /^[A-Za-z0-9_,.:@%+=/-]+$/;

export const ALL_REVERSALS = "all";
export const NO_REVERSALS = "none";
export const CARRY_ITEM_REVERSALS = "reversals";

export function requireAccountByExactName<
  T extends Parameters<typeof buildBookAccountLabels>[0][number],
>(accountName: string, accounts: ReadonlyArray<T>): T {
  const name = accountName.trim();
  const labels = buildBookAccountLabels(accounts);
  const labelled = accounts.find((account) => labels.get(account.id) === name);
  if (labelled != null) return labelled;
  const sameName = accounts.filter((account) => account.name === name);
  if (sameName.length === 1) return sameName[0]!;
  if (sameName.length > 1) {
    throw cliRefusal(
      `勘定科目「${name}」は同じ名前が ${sameName.length} つあります。${sameName
        .map((account) => `「${labels.get(account.id)}」`)
        .join("・")} のどれかで指定してください`,
    );
  }
  throw cliRefusal(`勘定科目「${accountName}」が見つかりません`);
}

export async function loadReversalCandidates(
  backend: OpenkkBackendPort,
  period: FiscalPeriodApiRecord,
): Promise<EntryRecord[]> {
  const master = await loadJournalMaster(backend, period.masterSetId);
  const entries = await loadEntryRecords(backend, period.id, master);
  return entries.filter((entry) => isOpeningCarryoverCandidate(entry, period));
}

export function shellWord(value: string): string {
  return PLAIN_SHELL_WORD.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;
}

export function openingCarryCommand(
  context: CliCommandContext,
  target: { bookPath: string; periodId: string },
  source: { bookPath: string; periodId: string } | null,
): string {
  return [
    "openkk",
    "--file",
    target.bookPath,
    ...(context.userOption == null ? [] : ["--user", context.userOption]),
    "opening",
    "carry",
    target.periodId,
    ...(source == null
      ? []
      : ["--from", source.bookPath, "--from-period", source.periodId]),
  ]
    .map(shellWord)
    .join(" ");
}

export function parseReversalsOption(input: string): string[] | null {
  if (input === ALL_REVERSALS) return null;
  if (input === NO_REVERSALS) return [];
  const numbers = input.split(",").map((number) => number.trim());
  if (numbers.some((number) => number === "")) {
    throw new CliUsageError(
      `--reversals には仕訳番号をカンマ区切りで (全部なら ${ALL_REVERSALS}、作らないなら ${NO_REVERSALS}) 指定してください: ${input}`,
    );
  }
  return numbers;
}

export function chooseReversals(
  candidates: ReadonlyArray<EntryRecord>,
  input: string | null,
): string[] | null {
  if (input == null) return null;
  const numbers = parseReversalsOption(input);
  if (numbers == null) return candidates.map((candidate) => candidate.id);
  return numbers.map((number) => {
    const candidate = candidates.find(
      (entry) => journalEntryNumber(entry) === number,
    );
    if (candidate == null) {
      throw cliRefusal(
        candidates.length === 0
          ? `仕訳番号「${number}」は再振替の候補にありません。引き継ぎ元に再振替の候補の仕訳はありません。`
          : `仕訳番号「${number}」は再振替の候補にありません。候補は ${candidates.map((entry) => journalEntryNumber(entry)).join("・")} です。`,
      );
    }
    return candidate.id;
  });
}

export function tellReversalCandidates(
  output: CliOutput,
  candidates: ReadonlyArray<EntryRecord>,
  chosen: ReadonlyArray<string> | null,
  replacedReversalCount: number,
  carryCommand: string,
): void {
  if (chosen != null) {
    output.line(
      chosen.length > 0
        ? `再振替を ${chosen.length} 件作りました`
        : replacedReversalCount > 0
          ? `再振替を消しました (${replacedReversalCount} 件)`
          : "再振替は作っていません",
    );
    return;
  }
  if (candidates.length === 0) return;
  output.line(`再振替の候補の仕訳が ${candidates.length} 件あります:`);
  for (const candidate of candidates) {
    output.line(`  ${formatReversalCandidate(candidate)}`);
  }
  output.line(
    `再振替を作るときは、次のコマンドの最後に仕訳番号をカンマ区切りで (全部なら ${ALL_REVERSALS}) 付けて実行してください:`,
  );
  output.line(`  ${carryCommand} --items ${CARRY_ITEM_REVERSALS} --reversals`);
}

function formatReversalCandidate(entry: EntryRecord): string {
  const lines = entry.lines
    .map(
      (line) =>
        `${line.side === "debit" ? "借" : "貸"} ${line.accountName} ${formatAmount(parseAmount(line.amount))}`,
    )
    .join(" / ");
  return [journalEntryNumber(entry), entry.date, lines, entry.description].join(
    "  ",
  );
}
