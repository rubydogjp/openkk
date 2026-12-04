import {
  AppError,
  buildFiscalPeriodJournalFilename,
  buildJournalTableRows,
  entryLineValueDifferences,
  formatJournalTableCsv,
  journalEntryNumber,
  MAX_ENTRY_NUMBER_LENGTH,
  storedEntryToRecord,
} from "../../../domain/index.js";
import type { OpenkkBackendPort } from "../../../ports/index.js";
import {
  loadEntryRecords,
  loadJournalMaster,
} from "../../records/load-records.js";
import type { OpenkkLegacySetAsideFiscalPeriod } from "../book-files.js";

const SET_ASIDE_ENTRY_NUMBER_PREFIX = "前の版-";
const SET_ASIDE_ENTRY_ID_PREFIX = "legacy-set-aside-";
const HTTP_NOT_FOUND = 404;

export type OpenkkLegacySetAsideJournal = {
  fileName: string;
  text: string;
  entriesWithLineValuesCombined: number;
};

export async function legacySetAsideJournal(
  backend: OpenkkBackendPort,
  setAside: OpenkkLegacySetAsideFiscalPeriod,
): Promise<OpenkkLegacySetAsideJournal> {
  const period =
    (await backend.fiscalPeriods.getAll()).find(
      (candidate) => candidate.id === setAside.fiscalPeriodId,
    ) ?? null;
  if (period == null) {
    throw new AppError({
      messageForDeveloper: `legacy: the fiscal period of the set-aside entries is gone: ${setAside.fiscalPeriodId}`,
      messageForUser: `「${setAside.name}」はもうありません`,
      originalMessage: null,
      statusCode: HTTP_NOT_FOUND,
      code: null,
    });
  }
  const master = await loadJournalMaster(backend, period.masterSetId);
  const current = await loadEntryRecords(backend, period.id, master);
  const taken = new Set(
    current.map((entry) => journalEntryNumber(entry).trim()),
  );
  const unusedNumber = (localId: string | null): string => {
    const stored = localId?.trim() ?? "";
    if (
      stored !== "" &&
      stored.length <= MAX_ENTRY_NUMBER_LENGTH &&
      !taken.has(stored)
    ) {
      taken.add(stored);
      return stored;
    }
    let count = 1;
    while (taken.has(`${SET_ASIDE_ENTRY_NUMBER_PREFIX}${count}`)) count += 1;
    const entryNumber = `${SET_ASIDE_ENTRY_NUMBER_PREFIX}${count}`;
    taken.add(entryNumber);
    return entryNumber;
  };
  const setAsideRecords = setAside.entries.map((entry, index) => {
    const record = storedEntryToRecord(
      {
        id: `${SET_ASIDE_ENTRY_ID_PREFIX}${index + 1}`,
        date: entry.date,
        description: entry.description,
        localId: unusedNumber(entry.localId),
        businessRate: entry.businessRate,
        lines: entry.lines,
      },
      period.id,
      master,
    );
    return {
      ...record,
      lines: record.lines.map((line, at) => ({
        ...line,
        amount: String(entry.lines[at]?.amount ?? line.amount),
      })),
    };
  });
  return {
    fileName: buildFiscalPeriodJournalFilename(period, "csv"),
    text: formatJournalTableCsv([
      ...buildJournalTableRows(setAsideRecords, master),
      ...buildJournalTableRows(current, master),
    ]),
    entriesWithLineValuesCombined: setAsideRecords.filter(
      (record) => entryLineValueDifferences(record).length > 0,
    ).length,
  };
}
