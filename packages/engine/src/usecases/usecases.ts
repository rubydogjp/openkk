import {
  latestBookAccountRecords,
  latestBusinessCategoryRecords,
  latestTaxCategoryRecords,
  masterSetRecords,
} from "./master-sets.js";
import {
  assertClosingEntriesMatch,
  assertDepreciableFixedAssetAccount,
  assertEntryLinesShareValues,
  assertFiscalPeriodCanCarryOver,
  assertFiscalPeriodReadyForPreClosing,
  assertFiscalPeriodWithinAYear,
  assertAssetInTheLedger,
  assertDepreciatedByTheLedger,
  businessRateOnTheUnit,
  assertNewFixedAssetUsefulLife,
  assertNoOverlappingActiveFiscalPeriod,
  assertUniqueReversalEntryIds,
  bookAccountsOfMasterSet,
  buildExpectedClosingEntries,
  depreciationRateAfterUsefulLifeChange,
  engineNotFoundError,
  MASTER_SETS,
  straightLineDepreciationRateOfMasterSet,
} from "../domain/index.js";
import type {
  EntryDbChanges,
  EntryDbUpsertInput,
  FiscalPeriodCarryoverDbApplyInput,
  FiscalPeriodCarryoverFromArchiveDbApplyInput,
  FiscalPeriodDbCreateInput,
  FiscalPeriodNextDbCreateInput,
  FiscalPeriodDbPatchInput,
  FixedAssetDbCreateInput,
  FixedAssetDbPatchInput,
  OpenkkDbPort,
} from "../ports/index.js";
import {
  archiveEntryIndexesOf,
  normalizeArchiveImportInput,
  type UnvalidatedFiscalPeriodArchive,
} from "./archive-import.js";
import { createLocalAuthUsecase } from "./local-auth.js";

export type CarryoverFromUnvalidatedArchiveInput = Omit<
  FiscalPeriodCarryoverFromArchiveDbApplyInput,
  "archive" | "reversalEntryIndexes"
> & {
  archive: UnvalidatedFiscalPeriodArchive;
  reversalEntryIds: string[] | null;
};

export function createEngineUsecases(db: OpenkkDbPort) {
  return {
    auth: createLocalAuthUsecase(),
    preClosings: createPreClosingsUsecase(db),
    closings: createClosingsUsecase(db),
    entries: createEntriesUsecase(db),
    fiscalPeriods: createFiscalPeriodsUsecase(db),
    fixedAssets: createFixedAssetsUsecase(db),
    masterData: createMasterDataUsecase(),
  };
}

function createClosingsUsecase(db: OpenkkDbPort) {
  return {
    async run(
      userId: string,
      fiscalPeriodId: string,
      entries: EntryDbUpsertInput[],
    ) {
      const period = await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      const [persistedEntries, fixedAssets] = await Promise.all([
        db.entries.getAll(fiscalPeriodId),
        db.fixedAssets.getAll(fiscalPeriodId),
      ]);
      const bookAccounts = bookAccountsOfMasterSet(
        period.masterSetId,
        MASTER_SETS,
      );
      const expectedEntries = buildExpectedClosingEntries({
        periodStartDate: period.startDate,
        periodEndDate: period.endDate,
        entries: persistedEntries,
        fixedAssets,
        openingJournals: period.opening.journals,
        bookAccounts,
      });
      assertClosingEntriesMatch(entries, expectedEntries);
      return db.closings.run(fiscalPeriodId, entries);
    },
  };
}

function createPreClosingsUsecase(db: OpenkkDbPort) {
  return {
    async run(userId: string, fiscalPeriodId: string) {
      const period = await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      assertFiscalPeriodReadyForPreClosing(period);
      return db.preClosings.run(fiscalPeriodId);
    },
    async cancel(userId: string, fiscalPeriodId: string) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      return db.preClosings.cancel(fiscalPeriodId);
    },
  };
}

function createEntriesUsecase(db: OpenkkDbPort) {
  return {
    async getAll(userId: string, fiscalPeriodId: string) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      return db.entries.getAll(fiscalPeriodId);
    },
    async getById(userId: string, id: string) {
      const entry = await db.entries.getById(id);
      return entry?.userId === userId ? entry : null;
    },
    async create(
      userId: string,
      fiscalPeriodId: string,
      input: EntryDbUpsertInput,
    ) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      assertEntryLinesShareValues(input.lines);
      return db.entries.create(
        userId,
        fiscalPeriodId,
        withBusinessRateOnTheUnit(input),
      );
    },
    async update(userId: string, id: string, input: EntryDbUpsertInput) {
      await requireOwnedEntry(db, userId, id);
      assertEntryLinesShareValues(input.lines);
      return db.entries.update(id, withBusinessRateOnTheUnit(input));
    },
    async remove(userId: string, id: string) {
      await requireOwnedEntry(db, userId, id);
      await db.entries.remove(id);
    },
    async importMany(
      userId: string,
      fiscalPeriodId: string,
      entries: EntryDbUpsertInput[],
    ) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      for (const input of entries) assertEntryLinesShareValues(input.lines);
      return db.entries.importMany(
        userId,
        fiscalPeriodId,
        entries.map(withBusinessRateOnTheUnit),
      );
    },
    async applyChanges(
      userId: string,
      fiscalPeriodId: string,
      changes: EntryDbChanges,
    ) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      for (const input of [
        ...changes.creates,
        ...changes.updates.map((update) => update.input),
      ]) {
        assertEntryLinesShareValues(input.lines);
      }
      await db.entries.applyChanges(userId, fiscalPeriodId, {
        ...changes,
        creates: changes.creates.map(withBusinessRateOnTheUnit),
        updates: changes.updates.map((update) => ({
          ...update,
          input: withBusinessRateOnTheUnit(update.input),
        })),
      });
    },
  };
}

function createFiscalPeriodsUsecase(db: OpenkkDbPort) {
  return {
    async getAll(userId: string) {
      return db.fiscalPeriods.getAll(userId);
    },
    async getById(userId: string, id: string) {
      const period = await db.fiscalPeriods.getById(id);
      return period?.userId === userId ? period : null;
    },
    async create(userId: string, input: FiscalPeriodDbCreateInput) {
      assertFiscalPeriodWithinAYear(input.startDate, input.endDate);
      return db.fiscalPeriods.create(userId, input);
    },
    async createNext(userId: string, input: FiscalPeriodNextDbCreateInput) {
      assertFiscalPeriodWithinAYear(input.startDate, input.endDate);
      assertUniqueReversalEntryIds(input.reversalEntryIds);
      const source = await requireOwnedFiscalPeriod(
        db,
        userId,
        input.sourceFiscalPeriodId,
      );
      assertFiscalPeriodCanCarryOver(source, input.startDate);
      return db.fiscalPeriods.createNext(userId, input);
    },
    async applyCarryover(
      userId: string,
      id: string,
      input: FiscalPeriodCarryoverDbApplyInput,
    ) {
      if (input.reversalEntryIds != null) {
        assertUniqueReversalEntryIds(input.reversalEntryIds);
      }
      const target = await requireOwnedFiscalPeriod(db, userId, id);
      const source = await requireOwnedFiscalPeriod(
        db,
        userId,
        input.sourceFiscalPeriodId,
      );
      assertFiscalPeriodCanCarryOver(source, target.startDate);
      return db.fiscalPeriods.applyCarryover(id, input);
    },
    async applyCarryoverFromArchive(
      userId: string,
      id: string,
      input: CarryoverFromUnvalidatedArchiveInput,
    ) {
      if (input.reversalEntryIds != null) {
        assertUniqueReversalEntryIds(input.reversalEntryIds);
      }
      await requireOwnedFiscalPeriod(db, userId, id);
      const archive = normalizeArchiveImportInput(input.archive);
      return db.fiscalPeriods.applyCarryoverFromArchive(id, {
        archive,
        carryBalances: input.carryBalances,
        reversalEntryIndexes:
          input.reversalEntryIds == null
            ? null
            : archiveEntryIndexesOf(input.archive, input.reversalEntryIds),
        carryFixedAssets: input.carryFixedAssets,
      });
    },
    async importArchived(
      userId: string,
      input: UnvalidatedFiscalPeriodArchive,
    ) {
      const normalized = normalizeArchiveImportInput(input);
      assertNoOverlappingActiveFiscalPeriod(
        normalized.fiscalPeriod,
        await db.fiscalPeriods.getAll(userId),
      );
      return db.fiscalPeriods.importArchived(userId, normalized);
    },
    async patch(userId: string, id: string, patch: FiscalPeriodDbPatchInput) {
      const current = await requireOwnedFiscalPeriod(db, userId, id);
      const startDate = patch.startDate ?? current.startDate;
      const endDate = patch.endDate ?? current.endDate;
      if (startDate !== current.startDate || endDate !== current.endDate) {
        assertFiscalPeriodWithinAYear(startDate, endDate);
      }
      return db.fiscalPeriods.patch(id, patch);
    },
    async start(userId: string, id: string) {
      await requireOwnedFiscalPeriod(db, userId, id);
      return db.fiscalPeriods.start(id);
    },
    async remove(userId: string, id: string) {
      await requireOwnedFiscalPeriod(db, userId, id);
      await db.fiscalPeriods.remove(id);
    },
  };
}

function withBusinessRateOnTheUnit<Input extends { businessRate: number }>(
  input: Input,
): Input {
  return { ...input, businessRate: businessRateOnTheUnit(input.businessRate) };
}

function createFixedAssetsUsecase(db: OpenkkDbPort) {
  return {
    async getAll(userId: string, fiscalPeriodId: string) {
      await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      return db.fixedAssets.getAll(fiscalPeriodId);
    },
    async getById(userId: string, id: string) {
      const asset = await db.fixedAssets.getById(id);
      return asset?.userId === userId ? asset : null;
    },
    async create(
      userId: string,
      fiscalPeriodId: string,
      input: Omit<FixedAssetDbCreateInput, "depreciationRate">,
    ) {
      const period = await requireOwnedFiscalPeriod(db, userId, fiscalPeriodId);
      assertDepreciableFixedAssetAccount(input.bookAccountId);
      assertNewFixedAssetUsefulLife(input.usefulLife);
      assertDepreciatedByTheLedger(input.acquisitionDate);
      return db.fixedAssets.create(userId, fiscalPeriodId, {
        ...withBusinessRateOnTheUnit(input),
        depreciationRate: straightLineDepreciationRateOfMasterSet(
          period.masterSetId,
          input.usefulLife,
        ),
      });
    },
    async patch(
      userId: string,
      id: string,
      patch: Omit<FixedAssetDbPatchInput, "depreciationRate">,
    ) {
      const asset = await requireOwnedFixedAsset(db, userId, id);
      const period = await requireOwnedFiscalPeriod(
        db,
        userId,
        asset.fiscalPeriodId,
      );
      assertAssetInTheLedger(asset);
      assertDepreciatedByTheLedger(patch.acquisitionDate);
      if (
        patch.usefulLife !== undefined &&
        patch.usefulLife !== asset.usefulLife
      ) {
        assertNewFixedAssetUsefulLife(patch.usefulLife);
      }
      if (
        patch.bookAccountId !== undefined &&
        patch.bookAccountId !== asset.bookAccountId
      ) {
        assertDepreciableFixedAssetAccount(patch.bookAccountId);
      }
      return db.fixedAssets.patch(id, {
        ...patch,
        ...(patch.businessRate === undefined
          ? {}
          : { businessRate: businessRateOnTheUnit(patch.businessRate) }),
        depreciationRate: depreciationRateAfterUsefulLifeChange(
          asset,
          patch.usefulLife ?? asset.usefulLife,
          period.masterSetId,
        ),
      });
    },
    async remove(userId: string, id: string) {
      await requireOwnedFixedAsset(db, userId, id);
      await db.fixedAssets.remove(id);
    },
  };
}

function createMasterDataUsecase() {
  return {
    async getBookAccounts() {
      return latestBookAccountRecords();
    },
    async getTaxCategories() {
      return latestTaxCategoryRecords();
    },
    async getBusinessCategories() {
      return latestBusinessCategoryRecords();
    },
    async getMasterSets() {
      return masterSetRecords();
    },
  };
}

async function requireOwnedFiscalPeriod(
  db: OpenkkDbPort,
  userId: string,
  fiscalPeriodId: string,
) {
  const period = await db.fiscalPeriods.getById(fiscalPeriodId);
  if (period == null || period.userId !== userId) {
    throw engineNotFoundError(`fiscal period not found: ${fiscalPeriodId}`);
  }
  return period;
}

async function requireOwnedEntry(
  db: OpenkkDbPort,
  userId: string,
  entryId: string,
) {
  const entry = await db.entries.getById(entryId);
  if (entry == null || entry.userId !== userId) {
    throw engineNotFoundError(`entry not found: ${entryId}`);
  }
  return entry;
}

async function requireOwnedFixedAsset(
  db: OpenkkDbPort,
  userId: string,
  fixedAssetId: string,
) {
  const asset = await db.fixedAssets.getById(fixedAssetId);
  if (asset == null || asset.userId !== userId) {
    throw engineNotFoundError(`fixed asset not found: ${fixedAssetId}`);
  }
  return asset;
}
