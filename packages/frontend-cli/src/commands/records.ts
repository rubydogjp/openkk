import {
  buildBookAccountLabels,
  isOpeningCarryoverCandidate,
  loadEntryRecords,
  loadJournalMaster,
  type FiscalPeriodApiRecord,
  type OpenkkBackendPort,
} from "@rubydogjp/openkk-driver";

import { cliRefusal, type CliOutput } from "../cli-output.js";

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

export async function countReversalCandidates(
  backend: OpenkkBackendPort,
  period: FiscalPeriodApiRecord,
): Promise<number> {
  const master = await loadJournalMaster(backend, period.masterSetId);
  const entries = await loadEntryRecords(backend, period.id, master);
  return entries.filter((entry) => isOpeningCarryoverCandidate(entry, period))
    .length;
}

export function tellReversalCandidates(output: CliOutput, count: number): void {
  if (count === 0) return;
  output.line(
    `再振替の候補の仕訳が ${count} 件あります。コマンドは再振替を作らないので、要るものは仕訳で入れてください。`,
  );
}
