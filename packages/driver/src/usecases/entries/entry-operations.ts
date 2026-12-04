import {
  AppError,
  entryRecordToImportPayload,
  isMaterializedVirtualEntry,
  isTakenInByItsNumber,
  journalTableOperations,
  storedEntryToRecord,
  unresolvedAccountNameOf,
  type EntryLineMaster,
  type EntryRecord,
  type JournalTableChanges,
  type JournalTableMaster,
} from "../../domain/index.js";
import type { OpenkkBackendPort } from "../../ports/index.js";

export type AfterBackendCall = () => void;

export async function applyJournalTableChanges(
  backend: OpenkkBackendPort,
  fiscalPeriodId: string,
  changes: JournalTableChanges,
  master: EntryLineMaster,
  afterBackendCall: AfterBackendCall,
): Promise<void> {
  const storedEntries = await backend.entries.getAll(fiscalPeriodId);
  afterBackendCall();
  assertChangesMatchStoredEntries(changes, storedEntries);
  const operations = journalTableOperations(changes, master);
  await backend.entries.applyChanges(fiscalPeriodId, {
    updates: operations.updates,
    creates: operations.creates,
    removeIds: operations.removeIds,
  });
  afterBackendCall();
}

function assertChangesMatchStoredEntries(
  changes: JournalTableChanges,
  storedEntries: ReadonlyArray<{ id: string; localId: string | null }>,
): void {
  const storedIds = new Set(
    storedEntries
      .filter((entry) => !isMaterializedVirtualEntry(entry))
      .map((entry) => entry.id),
  );
  const comparedIds = [
    ...changes.changed.map(({ current }) => current.id),
    ...changes.removed.map((entry) => entry.id),
  ];
  const comparedCount = comparedIds.length + changes.unchangedCount;
  if (
    comparedCount === storedIds.size &&
    comparedIds.every((id) => storedIds.has(id))
  ) {
    return;
  }
  throw new AppError({
    messageForDeveloper:
      "entries: stored entries differ from the ones the journal table changes were compared with",
    messageForUser:
      "確かめたあとに仕訳が変わったため、何も変えていません。もう一度ファイルを取り込んでください。",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}

export type ImportedEntryRecords = {
  records: EntryRecord[];
  imported: number;
  skipped: number;
};

export async function importEntryRecords(
  backend: OpenkkBackendPort,
  fiscalPeriodId: string,
  entries: ReadonlyArray<EntryRecord>,
  master: JournalTableMaster,
): Promise<ImportedEntryRecords> {
  const storedNumbers = new Set(
    (await backend.entries.getAll(fiscalPeriodId)).map(
      (entry) => entry.localId ?? entry.id,
    ),
  );
  entries.forEach((entry, index) => {
    if (isMaterializedVirtualEntry(entry)) return;
    if (isTakenInByItsNumber(entry, storedNumbers)) return;
    const unresolved = unresolvedAccountNameOf(entry, master);
    if (unresolved == null) return;
    throw new AppError({
      messageForDeveloper: `entries.import: entry ${index + 1} has an unknown account ${unresolved}`,
      messageForUser: `${index + 1} 件目の仕訳の勘定科目「${unresolved}」が見つからないため取り込めませんでした`,
      originalMessage: null,
      statusCode: null,
      code: null,
    });
  });
  const manualEntries = entries.filter(
    (entry) => !isMaterializedVirtualEntry(entry),
  );
  const incoming = manualEntries.filter(
    (entry) => !isTakenInByItsNumber(entry, storedNumbers),
  );
  const response =
    incoming.length === 0
      ? { importedCount: 0, entries: [] }
      : await backend.entries.importMany(
          fiscalPeriodId,
          incoming.map((entry) => entryRecordToImportPayload(entry, master)),
        );
  return {
    records: response.entries.map((entry) =>
      storedEntryToRecord(entry, fiscalPeriodId, master),
    ),
    imported: response.importedCount,
    skipped: manualEntries.length - response.importedCount,
  };
}
