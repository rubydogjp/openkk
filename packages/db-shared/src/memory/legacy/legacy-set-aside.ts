import {
  withoutClosingGeneratedEntriesBeforeClosing,
  type EntryDbRecord,
  type FiscalPeriodDbRecord,
  type FiscalPeriodPhase,
  type OpeningJournalDbRecord,
} from "@rubydogjp/openkk-engine";

import { readStoredEntriesOfPeriod } from "../../sql/entry-store.js";
import { readStoredFiscalPeriodRecord } from "../../sql/fiscal-period-record.js";
import {
  fixedAssetOfStoredRow,
  readStoredFixedAssetRowsOfPeriod,
  type StoredFixedAssetRow,
} from "../../sql/fixed-asset-store.js";
import {
  assertDbOpeningForPeriod,
  assertDbStoredEntryRecord,
} from "../../sql/record-validation.js";
import type { SqlDb } from "../../sql/sql-db.js";
import { isBookContentError } from "../book-database.js";
import type { BookPeriodRecords } from "../memory-book.js";

export type LegacySetAside = {
  entries: EntryDbRecord[];
  fixedAssetCount: number;
};

export type LegacyPeriodRecordsSettingAside = {
  records: BookPeriodRecords;
  setAside: LegacySetAside;
};

const PHASES_THAT_TAKE_ENTRIES_BACK: ReadonlySet<FiscalPeriodPhase> = new Set([
  "pre_opening",
  "journalizing",
  "pre_closing",
]);

export async function readLegacyPeriodSettingAside(
  db: SqlDb,
  fiscalPeriodId: string,
): Promise<LegacyPeriodRecordsSettingAside | null> {
  const stored = await readStoredFiscalPeriodRecord(db, fiscalPeriodId);
  if (stored == null || !PHASES_THAT_TAKE_ENTRIES_BACK.has(stored.phase)) {
    return null;
  }
  const { fiscalPeriod, setAsideReversals } =
    withReversalsThatBreakTheRulesSetAside(stored);
  const entries: EntryDbRecord[] = [];
  const setAsideEntries: EntryDbRecord[] = [];
  for (const { record, period } of await readStoredEntriesOfPeriod(
    db,
    fiscalPeriodId,
  )) {
    if (breaksTheRules(() => assertDbStoredEntryRecord(record, period))) {
      setAsideEntries.push(record);
    } else {
      entries.push(record);
    }
  }
  const fixedAssets = [];
  let fixedAssetCount = 0;
  for (const row of await readStoredFixedAssetRowsOfPeriod(
    db,
    fiscalPeriodId,
  )) {
    const whole = withAcquisitionCostInWholeYen(row);
    try {
      fixedAssets.push(fixedAssetOfStoredRow(whole));
    } catch (error) {
      if (!isBookContentError(error)) throw error;
      fixedAssetCount += 1;
    }
  }
  return {
    records: { fiscalPeriod, entries, fixedAssets },
    setAside: {
      entries: withoutClosingGeneratedEntriesBeforeClosing(fiscalPeriod.phase, [
        ...setAsideReversals,
        ...setAsideEntries,
      ]),
      fixedAssetCount,
    },
  };
}

function withReversalsThatBreakTheRulesSetAside(stored: FiscalPeriodDbRecord): {
  fiscalPeriod: FiscalPeriodDbRecord;
  setAsideReversals: EntryDbRecord[];
} {
  const { opening } = stored;
  assertDbOpeningForPeriod({ ...opening, journals: [] }, stored);
  const kept: OpeningJournalDbRecord[] = [];
  const setAside: OpeningJournalDbRecord[] = [];
  for (const journal of opening.journals) {
    if (
      breaksTheRules(() =>
        assertDbOpeningForPeriod({ ...opening, journals: [journal] }, stored),
      )
    ) {
      setAside.push(journal);
    } else {
      kept.push(journal);
    }
  }
  const fiscalPeriod = { ...stored, opening: { ...opening, journals: kept } };
  assertDbOpeningForPeriod(fiscalPeriod.opening, fiscalPeriod);
  return {
    fiscalPeriod,
    setAsideReversals: setAside.map((journal) => ({
      id: journal.id,
      userId: stored.userId,
      fiscalPeriodId: stored.id,
      date: journal.date,
      description: journal.description,
      localId: null,
      businessRate: journal.businessRate,
      lines: journal.lines,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
    })),
  };
}

function breaksTheRules(check: () => void): boolean {
  try {
    check();
    return false;
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    return true;
  }
}

function withAcquisitionCostInWholeYen(
  row: StoredFixedAssetRow,
): StoredFixedAssetRow {
  let data: unknown;
  try {
    data = JSON.parse(row.data);
  } catch {
    return row;
  }
  if (typeof data !== "object" || data === null) return row;
  const cost = (data as Record<string, unknown>).acquisitionCost;
  if (typeof cost !== "number" || !Number.isFinite(cost)) return row;
  if (Number.isInteger(cost)) return row;
  return {
    ...row,
    data: JSON.stringify({ ...data, acquisitionCost: Math.floor(cost) }),
  };
}
