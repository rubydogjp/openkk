import type { EntryRecord } from "../../domain/index.js";

export function replaceFiscalPeriodEntryRecords(
  current: EntryRecord[],
  fiscalPeriodId: string,
  nextRecords: EntryRecord[],
): EntryRecord[] {
  return [
    ...current.filter((record) => record.fiscalPeriodId !== fiscalPeriodId),
    ...nextRecords,
  ];
}

export function removeEntryRecord(
  current: EntryRecord[],
  entryId: string,
): EntryRecord[] {
  return current.filter((record) => record.id !== entryId);
}

export function upsertEntryRecord(
  current: EntryRecord[],
  next: EntryRecord,
): EntryRecord[] {
  return current.some((record) => record.id === next.id)
    ? current.map((record) => (record.id === next.id ? next : record))
    : [...current, next];
}
