import { BookFileFormatError } from "./book-file-checks.js";
import {
  assertEntryChangesInput,
  assertEntryCollectionItemLimit,
  assertEntryCollectionLineLimit,
  assertEntryMatchesRules,
  assertEntryNumberNotReservedForClosing,
  engineConflictError,
  engineNotFoundError,
  engineValidationError,
  entryChangesAllowedPhases,
} from "@rubydogjp/openkk-engine";

import type {
  EntriesDb,
  EntryDbRecord,
  EntryDbUpsertInput,
  EntryLineDbInput,
  EntryLineDbRecord,
} from "@rubydogjp/openkk-engine";
import type { FiscalPeriodDbData } from "./table-types.js";
import {
  assertDbFiscalPeriodAllows,
  assertDbOwnedFiscalPeriodAllows,
} from "./fiscal-period-guard.js";
import {
  isoToMs,
  msToIso,
  parseFiscalPeriodDbData,
} from "./persistence-codec.js";
import { assertDbStoredEntryRecord } from "./record-validation.js";
import { newId, nowMs } from "./runtime.js";
import type { SqlDb } from "./sql-db.js";
import { runInTransaction } from "./transaction.js";

export function storedEntryLine(
  line: EntryLineDbInput,
  id: string,
): EntryLineDbRecord {
  return {
    id,
    side: line.side,
    bookAccountId: line.bookAccountId,
    amount: line.amount,
    partnerName: line.partnerName,
    taxCategoryId: line.taxCategoryId,
    businessCategoryId: line.businessCategoryId,
  };
}

export function createEntriesDb(db: SqlDb): EntriesDb {
  return {
    async getAll(fiscalPeriodId) {
      return loadEntries(db, ENTRIES_OF_A_PERIOD_IN_ORDER, [fiscalPeriodId]);
    },
    async getById(id) {
      return (
        (
          await loadEntries(db, `WHERE e.id = ? ORDER BY l.position ASC`, [id])
        )[0] ?? null
      );
    },
    async create(userId, fiscalPeriodId, input) {
      const id = newId("entry");
      const now = nowMs();
      const timestamp = msToIso(now);
      const record: EntryDbRecord = {
        id,
        userId,
        fiscalPeriodId,
        date: input.date,
        description: input.description,
        localId: input.localId,
        businessRate: input.businessRate,
        lines: input.lines.map((line) => storedEntryLine(line, newId("eline"))),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await runInTransaction(db, async () => {
        const period = await assertDbOwnedFiscalPeriodAllows(
          db,
          userId,
          fiscalPeriodId,
          ["journalizing"],
          "create entry",
        );
        assertEntryMatchesRules(input, period, "Entry");
        assertEntryNumberNotReservedForClosing(input.localId, "Entry");
        await assertLocalIdAvailable(db, fiscalPeriodId, input.localId, null);
        await insertEntry(db, record);
      });
      return record;
    },
    async update(id, input) {
      return runInTransaction(db, () => updateEntryRow(db, id, input, null));
    },
    async remove(id) {
      await runInTransaction(db, async () => {
        await removeEntryRow(db, id, null);
      });
    },
    async importMany(userId, fiscalPeriodId, inputs) {
      if (!Array.isArray(inputs)) {
        throw engineValidationError(
          "Entry import input must be an array",
          null,
        );
      }
      assertEntryCollectionItemLimit(inputs, "Imported entries", null);
      assertEntryCollectionLineLimit(inputs, "Imported entries", null);
      const now = nowMs();
      const timestamp = msToIso(now);
      return runInTransaction(db, async () => {
        const period = await assertDbOwnedFiscalPeriodAllows(
          db,
          userId,
          fiscalPeriodId,
          ["pre_opening", "journalizing"],
          "import entries",
        );
        for (const input of inputs) {
          assertEntryMatchesRules(input, period, "Entry");
          assertEntryNumberNotReservedForClosing(input.localId, "Entry");
        }
        const seenLocalIds = new Set<string>();
        const candidates: EntryDbRecord[] = inputs
          .filter((input) => {
            if (input.localId == null) return true;
            if (seenLocalIds.has(input.localId)) return false;
            seenLocalIds.add(input.localId);
            return true;
          })
          .map((input) => ({
            id: newId("entry"),
            userId,
            fiscalPeriodId,
            date: input.date,
            description: input.description,
            localId: input.localId,
            businessRate: input.businessRate,
            lines: input.lines.map((line) =>
              storedEntryLine(line, newId("eline")),
            ),
            createdAt: timestamp,
            updatedAt: timestamp,
          }));
        const insertedIds = await insertImportedEntries(db, candidates, now);
        for (const entry of candidates) {
          if (insertedIds.has(entry.id)) await insertEntryLines(db, entry);
        }
        return candidates.filter((record) => insertedIds.has(record.id));
      });
    },
    async applyChanges(userId, fiscalPeriodId, changes) {
      assertEntryChangesInput(changes, null);
      await runInTransaction(db, async () => {
        const period = await assertDbOwnedFiscalPeriodAllows(
          db,
          userId,
          fiscalPeriodId,
          entryChangesAllowedPhases(changes),
          "apply entry changes",
        );
        for (const id of changes.removeIds) {
          if (!(await removeEntryRow(db, id, fiscalPeriodId))) {
            throw engineNotFoundError(`entry not found: ${id}`);
          }
        }
        for (const update of changes.updates) {
          await updateEntryRow(db, update.id, update.input, fiscalPeriodId);
        }
        const now = nowMs();
        const timestamp = msToIso(now);
        for (const input of changes.creates) {
          assertEntryMatchesRules(input, period, "Entry");
          assertEntryNumberNotReservedForClosing(input.localId, "Entry");
          await assertLocalIdAvailable(db, fiscalPeriodId, input.localId, null);
          await insertEntry(db, {
            id: newId("entry"),
            userId,
            fiscalPeriodId,
            date: input.date,
            description: input.description,
            localId: input.localId,
            businessRate: input.businessRate,
            lines: input.lines.map((line) =>
              storedEntryLine(line, newId("eline")),
            ),
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
      });
    },
  };
}

async function updateEntryRow(
  db: SqlDb,
  id: string,
  input: EntryDbUpsertInput,
  expectedFiscalPeriodId: string | null,
): Promise<EntryDbRecord> {
  const existing =
    (
      await loadEntries(db, `WHERE e.id = ? ORDER BY l.position ASC`, [id])
    )[0] ?? null;
  if (
    existing == null ||
    (expectedFiscalPeriodId != null &&
      existing.fiscalPeriodId !== expectedFiscalPeriodId)
  ) {
    throw engineNotFoundError(`entry not found: ${id}`);
  }
  const period = await assertDbFiscalPeriodAllows(
    db,
    existing.fiscalPeriodId,
    ["journalizing"],
    "update entry",
  );
  assertEntryMatchesRules(input, period, "Entry");
  assertEntryNumberNotReservedForClosing(input.localId, "Entry");
  await assertLocalIdAvailable(db, existing.fiscalPeriodId, input.localId, id);
  const now = nowMs();
  const updated: EntryDbRecord = {
    ...existing,
    date: input.date,
    description: input.description,
    localId: input.localId,
    businessRate: input.businessRate,
    lines: input.lines.map((line) => storedEntryLine(line, newId("eline"))),
    updatedAt: msToIso(now),
  };
  await db.exec({
    sql: `UPDATE entries SET date = ?, local_id = ?, description = ?, business_rate = ?, updated_at = ? WHERE id = ?`,
    bind: [
      updated.date,
      updated.localId,
      updated.description,
      updated.businessRate,
      now,
      id,
    ],
  });
  await db.exec({
    sql: `DELETE FROM entry_lines WHERE entry_id = ?`,
    bind: [id],
  });
  await insertEntryLines(db, updated);
  return updated;
}

async function removeEntryRow(
  db: SqlDb,
  id: string,
  expectedFiscalPeriodId: string | null,
): Promise<boolean> {
  const rows = (await db.exec({
    sql: `SELECT fiscal_period_id FROM entries WHERE id = ?`,
    bind: [id],
    returnValue: "resultRows",
    rowMode: "array",
  })) as Array<[string]>;
  const fiscalPeriodId = rows[0]?.[0] ?? null;
  if (
    fiscalPeriodId == null ||
    (expectedFiscalPeriodId != null &&
      fiscalPeriodId !== expectedFiscalPeriodId)
  ) {
    return false;
  }
  await assertDbFiscalPeriodAllows(
    db,
    fiscalPeriodId,
    ["journalizing"],
    "delete entry",
  );
  await db.exec({ sql: `DELETE FROM entries WHERE id = ?`, bind: [id] });
  return true;
}

type EntryRow = {
  id: string;
  user_id: string;
  fiscal_period_id: string;
  date: string;
  description: string;
  local_id: string | null;
  business_rate: number;
  created_at: number;
  updated_at: number;
  line_id: string | null;
  side: string | null;
  book_account_id: string | null;
  amount: number | null;
  partner_name: string | null;
  tax_category_id: string | null;
  business_category_id: string | null;
  fiscal_period_data: string;
};

const ENTRIES_OF_A_PERIOD_IN_ORDER = `WHERE e.fiscal_period_id = ? ORDER BY e.date ASC, e.created_at ASC, e.rowid ASC, l.position ASC`;

export type StoredEntryWithItsPeriod = {
  record: EntryDbRecord;
  period: FiscalPeriodDbData;
};

export async function readStoredEntriesOfPeriod(
  db: SqlDb,
  fiscalPeriodId: string,
): Promise<StoredEntryWithItsPeriod[]> {
  return readStoredEntries(db, ENTRIES_OF_A_PERIOD_IN_ORDER, [fiscalPeriodId]);
}

async function loadEntries(
  db: SqlDb,
  whereAndOrder: string,
  bind: unknown[],
): Promise<EntryDbRecord[]> {
  const stored = await readStoredEntries(db, whereAndOrder, bind);
  for (const { record, period } of stored) {
    assertDbStoredEntryRecord(record, period);
  }
  return stored.map(({ record }) => record);
}

async function readStoredEntries(
  db: SqlDb,
  whereAndOrder: string,
  bind: unknown[],
): Promise<StoredEntryWithItsPeriod[]> {
  const rows = (await db.exec({
    sql: `SELECT
      e.id, fp.user_id, e.fiscal_period_id, e.date, e.description, e.local_id,
      e.business_rate, e.created_at, e.updated_at,
      l.id AS line_id, l.side, l.book_account_id, l.amount, l.partner_name,
      l.tax_category_id, l.business_category_id,
      fp.data AS fiscal_period_data
    FROM entries e
    JOIN fiscal_periods fp ON fp.id = e.fiscal_period_id
    LEFT JOIN entry_lines l ON l.entry_id = e.id
    ${whereAndOrder}`,
    bind,
    returnValue: "resultRows",
    rowMode: "object",
  })) as EntryRow[];
  const records = new Map<string, EntryDbRecord>();
  const periods = new Map<string, FiscalPeriodDbData>();
  for (const row of rows) {
    let record = records.get(row.id);
    if (record == null) {
      record = {
        id: row.id,
        userId: row.user_id,
        fiscalPeriodId: row.fiscal_period_id,
        date: row.date,
        description: row.description,
        localId: row.local_id,
        businessRate: row.business_rate,
        createdAt: msToIso(row.created_at),
        updatedAt: msToIso(row.updated_at),
        lines: [],
      };
      records.set(record.id, record);
    }
    if (!periods.has(row.fiscal_period_id)) {
      periods.set(
        row.fiscal_period_id,
        parseFiscalPeriodDbData(row.fiscal_period_data),
      );
    }
    if (row.side == null) continue;
    if (
      row.line_id == null ||
      (row.side !== "debit" && row.side !== "credit") ||
      row.book_account_id == null ||
      row.amount == null ||
      row.partner_name == null ||
      row.tax_category_id == null ||
      row.business_category_id == null
    ) {
      throw new BookFileFormatError(
        "invalid_content",
        `invalid stored entry line: ${record.id}`,
      );
    }
    record.lines.push({
      id: row.line_id,
      side: row.side,
      bookAccountId: row.book_account_id,
      amount: row.amount,
      partnerName: row.partner_name,
      taxCategoryId: row.tax_category_id,
      businessCategoryId: row.business_category_id,
    });
  }
  return [...records.values()].map((record) => {
    const period = periods.get(record.fiscalPeriodId);
    if (period == null) {
      throw new BookFileFormatError(
        "invalid_content",
        `fiscal period not found for stored entry: ${record.id}`,
      );
    }
    return { record, period };
  });
}

async function assertLocalIdAvailable(
  db: SqlDb,
  fiscalPeriodId: string,
  localId: string | null,
  ownEntryId: string | null,
): Promise<void> {
  if (localId == null) return;
  const rows = (await db.exec({
    sql: `SELECT 1 FROM entries WHERE fiscal_period_id = ? AND local_id = ? AND id IS NOT ?`,
    bind: [fiscalPeriodId, localId, ownEntryId],
    returnValue: "resultRows",
    rowMode: "array",
  })) as Array<[number]>;
  if (rows[0] != null) {
    throw engineConflictError(
      `Entry localId ${localId} already exists in fiscal period ${fiscalPeriodId}`,
      "同じ識別子の仕訳がすでに登録されています",
    );
  }
}

export async function insertEntry(
  db: SqlDb,
  entry: EntryDbRecord,
): Promise<void> {
  await db.exec({
    sql: `INSERT INTO entries(id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
    bind: [
      entry.id,
      entry.fiscalPeriodId,
      entry.date,
      entry.localId,
      entry.description,
      entry.businessRate,
      isoToMs(entry.createdAt, "Entry createdAt"),
      isoToMs(entry.updatedAt, "Entry updatedAt"),
    ],
  });
  await insertEntryLines(db, entry);
}

export async function insertEntryLines(
  db: SqlDb,
  entry: EntryDbRecord,
): Promise<void> {
  for (const [position, line] of entry.lines.entries()) {
    await db.exec({
      sql: `INSERT INTO entry_lines(
        entry_id, id, side, book_account_id, amount, partner_name,
        tax_category_id, business_category_id, position
      ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        entry.id,
        line.id,
        line.side,
        line.bookAccountId,
        line.amount,
        line.partnerName,
        line.taxCategoryId,
        line.businessCategoryId,
        position,
      ],
    });
  }
}

const ENTRY_IMPORT_CHUNK_SIZE = 250;

export async function insertImportedEntries(
  db: SqlDb,
  entries: EntryDbRecord[],
  now: number,
): Promise<Set<string>> {
  const insertedIds = new Set<string>();
  for (
    let offset = 0;
    offset < entries.length;
    offset += ENTRY_IMPORT_CHUNK_SIZE
  ) {
    const chunk = entries.slice(offset, offset + ENTRY_IMPORT_CHUNK_SIZE);
    const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const bind = chunk.flatMap((entry) => [
      entry.id,
      entry.fiscalPeriodId,
      entry.date,
      entry.localId,
      entry.description,
      entry.businessRate,
      now,
      now,
    ]);
    const rows = (await db.exec({
      sql: `INSERT INTO entries(id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at)
        VALUES ${placeholders}
        ON CONFLICT(fiscal_period_id, local_id) WHERE local_id IS NOT NULL DO NOTHING
        RETURNING id`,
      bind,
      returnValue: "resultRows",
      rowMode: "array",
    })) as Array<[string]>;
    rows.forEach(([id]) => insertedIds.add(id));
  }
  return insertedIds;
}
