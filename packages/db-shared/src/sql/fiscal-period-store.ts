import {
  computeFixedAssetPeriodDepreciation,
  assertKnownMasterSetId,
  assertFixedAssetsReplaceableByCarryover,
  keepsFixedAssetOnCarryover,
  masterSetForStartDate,
  applyPatch,
  assertEntryMatchesRules,
  assertFiscalPeriodCanCarryOver,
  assertFiscalPeriodHoldsItsRecords,
  assertFiscalPeriodStartKeepsItsOpening,
  assertFixedAssetMatchesRules,
  assertNoOverlappingActiveFiscalPeriod,
  buildCarryoverOpeningBalances,
  buildCarryoverOpeningJournals,
  CARRIED_FIXED_ASSET_STATUSES,
  isDepreciatedByTheLedger,
  FISCAL_PERIOD_PATCH_KEYS,
  engineNotFoundError,
  engineValidationError,
  openingJournalsWithinDates,
} from "@rubydogjp/openkk-engine";

import type {
  EntryDbRecord,
  FiscalPeriodArchiveDbImportInput,
  FiscalPeriodDbRecord,
  FiscalPeriodDbCreateInput,
  FiscalPeriodsDb,
  FixedAssetDbImportInput,
  FixedAssetDbRecord,
  OpeningBalanceLineDbRecord,
  OpeningJournalDbRecord,
} from "@rubydogjp/openkk-engine";
import {
  createEntriesDb,
  insertEntry,
  storedEntryLine,
} from "./entry-store.js";
import { createFixedAssetsDb, insertFixedAsset } from "./fixed-asset-store.js";
import {
  findFiscalPeriodRecord,
  requireFiscalPeriodRecord,
} from "./fiscal-period-record.js";
import { transitionFiscalPeriod } from "./fiscal-period-transition.js";
import {
  emptyOpening,
  loadOpeningsByUser,
  replaceOpening,
} from "./opening-store.js";
import {
  isoToMs,
  msToIso,
  parseFiscalPeriodDbData,
  serializeFiscalPeriodDbData,
} from "./persistence-codec.js";
import {
  assertDbArchiveImportSizeLimits,
  assertDbCarryoverTargetAllowed,
  assertDbFiscalPeriodPatchAllowed,
  assertDbOpeningForPeriod,
} from "./record-validation.js";
import { newId, nowMs } from "./runtime.js";
import type { SqlDb } from "./sql-db.js";
import { runInTransaction } from "./transaction.js";

async function requireCarryoverSource(
  periods: FiscalPeriodsDb,
  userId: string,
  sourceFiscalPeriodId: string,
): Promise<FiscalPeriodDbRecord> {
  const source = await periods.getById(sourceFiscalPeriodId);
  if (source == null || source.userId !== userId) {
    throw engineNotFoundError(
      `fiscal period not found: ${sourceFiscalPeriodId}`,
    );
  }
  return source;
}

const ARCHIVE_SOURCE_ID = "archive-source";
const ARCHIVE_SOURCE_STATUS: FiscalPeriodDbRecord["archiveStatus"] = "active";

type Carryover = {
  balanceLines: OpeningBalanceLineDbRecord[] | null;
  journals: OpeningJournalDbRecord[];
};

type CarryoverWriteOptions = {
  carryBalances: boolean;
  replaceJournals: boolean;
  carryFixedAssets: boolean;
};

function buildCarryover(
  source: Pick<FiscalPeriodDbRecord, "opening" | "masterSetId">,
  entries: ReadonlyArray<EntryDbRecord>,
  reversalEntries: ReadonlyArray<EntryDbRecord>,
  startDate: string,
  carryBalances: boolean,
): Carryover {
  return {
    balanceLines: carryBalances
      ? buildCarryoverOpeningBalances({
          masterSetId: source.masterSetId,
          openingBalanceLines: source.opening.balanceLines,
          entries,
        })
      : null,
    journals: buildCarryoverOpeningJournals({
      masterSetId: source.masterSetId,
      entries: reversalEntries,
      startDate,
    }),
  };
}

function selectEntriesById(
  entries: ReadonlyArray<EntryDbRecord>,
  ids: ReadonlyArray<string>,
  sourceFiscalPeriodId: string,
): EntryDbRecord[] {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  return ids.map((id) => {
    const entry = entriesById.get(id);
    if (entry == null) {
      throw engineNotFoundError(
        `Reversal entry ${id} not found in fiscal period ${sourceFiscalPeriodId}`,
      );
    }
    return entry;
  });
}

function selectEntriesByIndex(
  entries: ReadonlyArray<EntryDbRecord>,
  indexes: ReadonlyArray<number>,
): EntryDbRecord[] {
  return indexes.map((index) => {
    const entry = entries[index];
    if (entry == null) {
      throw engineValidationError(
        `Reversal entry index ${index} is outside the archive entries`,
        "再振替に選んだ仕訳が引き継ぎ元にありません",
      );
    }
    return entry;
  });
}

function archiveEntryRecords(
  archive: FiscalPeriodArchiveDbImportInput,
  userId: string,
  timestamp: string,
): EntryDbRecord[] {
  return archive.entries.map((entry, index) => ({
    id: `${ARCHIVE_SOURCE_ID}-entry-${index}`,
    userId,
    fiscalPeriodId: ARCHIVE_SOURCE_ID,
    date: entry.date,
    description: entry.description,
    localId: entry.localId,
    businessRate: entry.businessRate,
    lines: entry.lines.map((line, lineIndex) =>
      storedEntryLine(line, `${ARCHIVE_SOURCE_ID}-line-${index}-${lineIndex}`),
    ),
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
}

async function insertCarriedFixedAssets(
  db: SqlDb,
  assets: ReadonlyArray<FixedAssetDbImportInput>,
  source: { startDate: string; endDate: string },
  target: FiscalPeriodDbRecord,
): Promise<void> {
  for (const asset of assets) {
    if (
      !CARRIED_FIXED_ASSET_STATUSES.has(asset.status) ||
      !isDepreciatedByTheLedger(asset)
    ) {
      continue;
    }
    const { bookValue } = computeFixedAssetPeriodDepreciation(
      asset,
      source.startDate,
      source.endDate,
    );
    const carried: FixedAssetDbRecord = {
      id: newId("fa"),
      userId: target.userId,
      fiscalPeriodId: target.id,
      name: asset.name,
      acquisitionDate: asset.acquisitionDate,
      acquisitionCost: asset.acquisitionCost,
      acquisitionPaidFrom: null,
      usefulLife: asset.usefulLife,
      depreciationMethod: asset.depreciationMethod,
      depreciationRate: asset.depreciationRate,
      openingBookValue: bookValue,
      businessRate: asset.businessRate,
      status: asset.status,
      disposalDate: asset.disposalDate,
      disposalPrice: asset.disposalPrice,
      disposalProceedsTo: asset.disposalProceedsTo,
      bookAccountId: asset.bookAccountId,
      createdAt: target.updatedAt,
      updatedAt: target.updatedAt,
    };
    assertFixedAssetMatchesRules(carried, target);
    await insertFixedAsset(db, carried);
  }
}

async function writeCarryover(
  db: SqlDb,
  current: FiscalPeriodDbRecord,
  carried: Carryover,
  options: CarryoverWriteOptions,
  source: { startDate: string; endDate: string },
  sourceFixedAssets: () => Promise<ReadonlyArray<FixedAssetDbImportInput>>,
): Promise<FiscalPeriodDbRecord> {
  const targetFixedAssets = options.carryFixedAssets
    ? await createFixedAssetsDb(db).getAll(current.id)
    : [];
  assertFixedAssetsReplaceableByCarryover(targetFixedAssets, current);
  const now = nowMs();
  const updated: FiscalPeriodDbRecord = {
    ...current,
    updatedAt: msToIso(now),
    openingBalancesCompleted:
      options.carryBalances || current.openingBalancesCompleted,
    opening: {
      balanceLines: options.carryBalances
        ? (carried.balanceLines ?? [])
        : current.opening.balanceLines,
      journals: options.replaceJournals
        ? carried.journals
        : current.opening.journals,
    },
  };
  assertDbOpeningForPeriod(updated.opening, updated);
  await db.exec({
    sql: `UPDATE fiscal_periods SET data = ?, updated_at = ? WHERE id = ?`,
    bind: [serializeFiscalPeriodDbData(updated), now, current.id],
  });
  await replaceOpening(db, current.id, updated.opening);
  if (options.carryFixedAssets) {
    for (const asset of targetFixedAssets) {
      if (keepsFixedAssetOnCarryover(asset, updated)) continue;
      await db.exec({
        sql: `DELETE FROM fixed_assets WHERE id = ?`,
        bind: [asset.id],
      });
    }
    await insertCarriedFixedAssets(
      db,
      await sourceFixedAssets(),
      source,
      updated,
    );
  }
  return updated;
}

const FISCAL_PERIOD_RECORD_PATCH_KEYS = FISCAL_PERIOD_PATCH_KEYS.filter(
  (key): key is Exclude<typeof key, "openingBalanceLines"> =>
    key !== "openingBalanceLines",
);

export function createFiscalPeriodsDb(db: SqlDb): FiscalPeriodsDb {
  const periods: FiscalPeriodsDb = {
    async getAll(userId) {
      const rows = (await db.exec({
        sql: `SELECT data, created_at, updated_at FROM fiscal_periods WHERE user_id = ? ORDER BY created_at ASC, id ASC`,
        bind: [userId],
        returnValue: "resultRows",
        rowMode: "array",
      })) as Array<[string, number, number]>;
      const openings = await loadOpeningsByUser(db, userId);
      return rows.map(([data, createdAt, updatedAt]) => {
        const record = parseFiscalPeriodDbData(data);
        const opening = openings.get(record.id) ?? emptyOpening();
        const result: FiscalPeriodDbRecord = {
          ...record,
          userId,
          createdAt: msToIso(createdAt),
          updatedAt: msToIso(updatedAt),
          opening,
        };
        assertDbOpeningForPeriod(opening, result);
        return result;
      });
    },
    async getById(id) {
      return findFiscalPeriodRecord(db, id);
    },
    async create(userId, input) {
      const now = nowMs();
      const record = newFiscalPeriodRecord(userId, input, now);
      await runInTransaction(db, () => insertFiscalPeriod(db, record));
      return record;
    },
    async createNext(userId, input) {
      return runInTransaction(db, async () => {
        const source = await requireCarryoverSource(
          periods,
          userId,
          input.sourceFiscalPeriodId,
        );
        assertFiscalPeriodCanCarryOver(source, input.startDate);
        const now = nowMs();
        const record = newFiscalPeriodRecord(userId, input, now);
        const entries = await createEntriesDb(db).getAll(source.id);
        const carried = buildCarryover(
          source,
          entries,
          selectEntriesById(entries, input.reversalEntryIds, source.id),
          record.startDate,
          input.carryBalances,
        );
        record.opening.balanceLines = carried.balanceLines ?? [];
        record.opening.journals = carried.journals;
        record.openingBalancesCompleted = input.carryBalances;
        await insertFiscalPeriod(db, record);
        if (input.carryFixedAssets) {
          await insertCarriedFixedAssets(
            db,
            await createFixedAssetsDb(db).getAll(source.id),
            source,
            record,
          );
        }
        return record;
      });
    },
    async applyCarryover(id, input) {
      return runInTransaction(db, async () => {
        const current = await requireFiscalPeriodRecord(db, id);
        assertDbCarryoverTargetAllowed(current);
        const source = await requireCarryoverSource(
          periods,
          current.userId,
          input.sourceFiscalPeriodId,
        );
        assertFiscalPeriodCanCarryOver(source, current.startDate);
        const entries = await createEntriesDb(db).getAll(source.id);
        const carried = buildCarryover(
          source,
          entries,
          selectEntriesById(entries, input.reversalEntryIds ?? [], source.id),
          current.startDate,
          input.carryBalances,
        );
        return writeCarryover(
          db,
          current,
          carried,
          {
            carryBalances: input.carryBalances,
            replaceJournals: input.reversalEntryIds != null,
            carryFixedAssets: input.carryFixedAssets,
          },
          source,
          () => createFixedAssetsDb(db).getAll(source.id),
        );
      });
    },
    async applyCarryoverFromArchive(id, input) {
      return runInTransaction(db, async () => {
        const current = await requireFiscalPeriodRecord(db, id);
        assertDbCarryoverTargetAllowed(current);
        const source = input.archive.fiscalPeriod;
        assertFiscalPeriodCanCarryOver(
          {
            endDate: source.endDate,
            phase: source.phase,
            documentsReceivedCompleted: source.documentsReceivedCompleted,
            archiveStatus: ARCHIVE_SOURCE_STATUS,
          },
          current.startDate,
        );
        const entries = archiveEntryRecords(
          input.archive,
          current.userId,
          current.updatedAt,
        );
        const carried = buildCarryover(
          {
            opening: source.opening,
            masterSetId: source.masterSetId,
          },
          entries,
          selectEntriesByIndex(entries, input.reversalEntryIndexes ?? []),
          current.startDate,
          input.carryBalances,
        );
        return writeCarryover(
          db,
          current,
          carried,
          {
            carryBalances: input.carryBalances,
            replaceJournals: input.reversalEntryIndexes != null,
            carryFixedAssets: input.carryFixedAssets,
          },
          source,
          async () => input.archive.fixedAssets,
        );
      });
    },
    async importArchived(userId, input) {
      assertDbArchiveImportSizeLimits(input);
      const fiscalPeriodId = newId("fp");
      const now = nowMs();
      const timestamp = msToIso(now);
      const opening = input.fiscalPeriod.opening;
      const record: FiscalPeriodDbRecord = {
        id: fiscalPeriodId,
        userId,
        name: input.fiscalPeriod.name,
        startDate: input.fiscalPeriod.startDate,
        endDate: input.fiscalPeriod.endDate,
        phase: input.fiscalPeriod.phase,
        archiveStatus: "active",
        archivedAt: null,
        openingBalancesCompleted: input.fiscalPeriod.openingBalancesCompleted,
        documentsReceivedCompleted:
          input.fiscalPeriod.documentsReceivedCompleted,
        masterSetId: input.fiscalPeriod.masterSetId,
        opening,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await runInTransaction(db, async () => {
        await insertFiscalPeriod(db, record);
        for (const inputEntry of input.entries) {
          assertEntryMatchesRules(inputEntry, record, "Archived entry");
          const entry: EntryDbRecord = {
            id: newId("entry"),
            userId,
            fiscalPeriodId,
            date: inputEntry.date,
            description: inputEntry.description,
            localId: inputEntry.localId,
            businessRate: inputEntry.businessRate,
            lines: inputEntry.lines.map((line) =>
              storedEntryLine(line, newId("eline")),
            ),
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          await insertEntry(db, entry);
        }
        for (const assetInput of input.fixedAssets) {
          const asset: FixedAssetDbRecord = {
            id: newId("fa"),
            userId,
            fiscalPeriodId,
            name: assetInput.name,
            acquisitionDate: assetInput.acquisitionDate,
            acquisitionCost: assetInput.acquisitionCost,
            acquisitionPaidFrom: assetInput.acquisitionPaidFrom,
            usefulLife: assetInput.usefulLife,
            depreciationMethod: assetInput.depreciationMethod,
            depreciationRate: assetInput.depreciationRate,
            openingBookValue: assetInput.openingBookValue,
            businessRate: assetInput.businessRate,
            status: assetInput.status,
            disposalDate: assetInput.disposalDate,
            disposalPrice: assetInput.disposalPrice,
            disposalProceedsTo: assetInput.disposalProceedsTo,
            bookAccountId: assetInput.bookAccountId,
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          assertFixedAssetMatchesRules(asset, record);
          await insertFixedAsset(db, asset);
        }
      });
      return record;
    },
    async patch(id, patch) {
      return runInTransaction(db, async () => {
        const current = await requireFiscalPeriodRecord(db, id);
        assertDbFiscalPeriodPatchAllowed(current, patch);
        if (patch.masterSetId !== undefined) {
          assertKnownMasterSetId(patch.masterSetId);
        }
        const now = nowMs();
        const { openingBalanceLines, ...recordPatch } = patch;
        const patched = applyPatch(
          { ...current, updatedAt: msToIso(now) },
          recordPatch,
          FISCAL_PERIOD_RECORD_PATCH_KEYS,
        );
        const journals = openingJournalsWithinDates(
          current.opening.journals,
          patched,
        );
        const openingChanged =
          openingBalanceLines !== undefined ||
          journals.length !== current.opening.journals.length;
        const updated = openingChanged
          ? {
              ...patched,
              opening: {
                balanceLines:
                  openingBalanceLines?.map(({ id, accountId, amount }) => ({
                    id,
                    accountId,
                    amount,
                  })) ?? current.opening.balanceLines,
                journals,
              },
            }
          : patched;
        assertDbOpeningForPeriod(updated.opening, updated);
        const serializedRecord = serializeFiscalPeriodDbData(updated);
        if (patch.startDate !== undefined || patch.endDate !== undefined) {
          await assertNoOverlappingStoredFiscalPeriod(db, {
            userId: updated.userId,
            startDate: updated.startDate,
            endDate: updated.endDate,
            excludeFiscalPeriodId: id,
          });
          const fixedAssets = await createFixedAssetsDb(db).getAll(id);
          assertFiscalPeriodStartKeepsItsOpening(
            current,
            updated.startDate,
            fixedAssets,
          );
          assertFiscalPeriodHoldsItsRecords(
            updated,
            await createEntriesDb(db).getAll(id),
            fixedAssets,
          );
        }
        await db.exec({
          sql: `UPDATE fiscal_periods SET data = ?, updated_at = ? WHERE id = ?`,
          bind: [serializedRecord, now, id],
        });
        if (openingChanged) {
          await replaceOpening(db, id, updated.opening);
        }
        return updated;
      });
    },
    async start(id) {
      return transitionFiscalPeriod(
        db,
        id,
        "pre_opening",
        "journalizing",
        null,
      );
    },
    async remove(id) {
      await runInTransaction(db, async () => {
        await db.exec({
          sql: `DELETE FROM fiscal_periods WHERE id = ?`,
          bind: [id],
        });
      });
    },
  };
  return periods;
}

function newFiscalPeriodRecord(
  userId: string,
  input: FiscalPeriodDbCreateInput,
  now: number,
): FiscalPeriodDbRecord {
  const id = newId("fp");
  const timestamp = msToIso(now);
  return {
    id,
    userId,
    name: input.name,
    startDate: input.startDate,
    endDate: input.endDate,
    phase: "pre_opening",
    archiveStatus: "active",
    archivedAt: null,
    openingBalancesCompleted: false,
    documentsReceivedCompleted: false,
    masterSetId: masterSetForStartDate(input.startDate).id,
    opening: emptyOpening(),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

async function insertFiscalPeriod(
  db: SqlDb,
  record: FiscalPeriodDbRecord,
): Promise<void> {
  assertDbOpeningForPeriod(record.opening, record);
  await assertNoOverlappingStoredFiscalPeriod(db, {
    userId: record.userId,
    startDate: record.startDate,
    endDate: record.endDate,
    excludeFiscalPeriodId: null,
  });
  await insertFiscalPeriodRow(db, record);
}

export async function insertFiscalPeriodRow(
  db: SqlDb,
  record: FiscalPeriodDbRecord,
): Promise<void> {
  await db.exec({
    sql: `INSERT INTO fiscal_periods(id, user_id, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?)`,
    bind: [
      record.id,
      record.userId,
      serializeFiscalPeriodDbData(record),
      isoToMs(record.createdAt, "Fiscal period createdAt"),
      isoToMs(record.updatedAt, "Fiscal period updatedAt"),
    ],
  });
  await replaceOpening(db, record.id, record.opening);
}

async function assertNoOverlappingStoredFiscalPeriod(
  db: SqlDb,
  input: {
    userId: string;
    startDate: string;
    endDate: string;
    excludeFiscalPeriodId: string | null;
  },
): Promise<void> {
  const rows = (await db.exec({
    sql: `SELECT data FROM fiscal_periods WHERE user_id = ?`,
    bind: [input.userId],
    returnValue: "resultRows",
    rowMode: "array",
  })) as Array<[string]>;
  assertNoOverlappingActiveFiscalPeriod(
    input,
    rows
      .map(([data]) => parseFiscalPeriodDbData(data))
      .filter((period) => period.id !== input.excludeFiscalPeriodId),
  );
}
