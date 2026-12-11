import {
  assertFiscalPeriodReadyForPreClosing,
  assertEntryChangesInput,
  assertEntryCollectionItemLimit,
  assertEntryCollectionLineLimit,
  assertFiscalPeriodHoldsItsRecords,
  assertFiscalPeriodPatchMatchesPhase,
  assertFiscalPeriodStartKeepsItsOpening,
  assertNoOverlappingActiveFiscalPeriod,
  assertNonBlankString,
  engineNotFoundError,
  engineValidationError,
  refusingNulCharacters,
  entryChangesAllowedPhases,
  createEngineUsecases,
  serializePortOperations,
  type OpenkkDbPort,
} from "@rubydogjp/openkk-engine";
import type { OpenkkBackendApi } from "./contract.js";
import { assertClosingGeneratedEntries } from "./closing-validation.js";
import { assertEditableEntryInput } from "./entry-validation.js";
import {
  assertFiscalPeriodCreateInput,
  assertFiscalPeriodNextCreateInput,
  assertFiscalPeriodCarryoverApplyInput,
  assertFiscalPeriodCarryoverFromArchiveApplyInput,
  assertFiscalPeriodPatchInput,
  assertFiscalPeriodPatchWritesNoOpening,
  assertPeriodDataAvailable,
  assertPeriodPhase,
  assertPeriodPhaseOneOf,
} from "./fiscal-period-validation.js";
import {
  assertFixedAssetCreateInput,
  assertFixedAssetPatchInput,
  assertPatchedFixedAsset,
} from "./fixed-asset-validation.js";

export type OpenkkBackendApiConfig = {
  userId: string;
};

export {
  type AuthApi,
  type ClosingsApi,
  type DeleteEntryRequest,
  type DeleteEntryResponse,
  type DeleteFiscalPeriodRequest,
  type DeleteFiscalPeriodResponse,
  type DeleteFixedAssetRequest,
  type DeleteFixedAssetResponse,
  type DeletePreClosingRequest,
  type DeletePreClosingResponse,
  type EntriesApi,
  type EntryApiRecord,
  type EntryApiSide,
  type EntryChangesInput,
  type EntryLineApiRecord,
  type EntryLineInput,
  type EntryUpsertInput,
  type FiscalPeriodApiArchiveStatus,
  type FiscalPeriodApiPhase,
  type FiscalPeriodApiRecord,
  type FiscalPeriodArchiveImportInput,
  type FiscalPeriodCarryoverApplyInput,
  type FiscalPeriodCarryoverFromArchiveApplyInput,
  type FiscalPeriodCreateInput,
  type FiscalPeriodNextCreateInput,
  type FiscalPeriodOpeningApiRecord,
  type FiscalPeriodPatchInput,
  type FiscalPeriodsApi,
  type FixedAssetApiAcquisitionPaidFrom,
  type FixedAssetApiDisposalProceedsTo,
  type FixedAssetApiRecord,
  type FixedAssetApiStatus,
  type FixedAssetCreateInput,
  type FixedAssetPatchInput,
  type FixedAssetsApi,
  type GetEntriesRequest,
  type GetEntriesResponse,
  type GetFiscalPeriodsRequest,
  type GetFiscalPeriodsResponse,
  type GetFixedAssetsRequest,
  type GetFixedAssetsResponse,
  type GetMaintenanceRequest,
  type GetMaintenanceResponse,
  type GetMasterBookAccountsRequest,
  type GetMasterBookAccountsResponse,
  type GetMasterBusinessCategoriesRequest,
  type GetMasterBusinessCategoriesResponse,
  type GetMasterSetsRequest,
  type GetMasterSetsResponse,
  type GetMasterTaxCategoriesRequest,
  type GetMasterTaxCategoriesResponse,
  type MaintenanceStatus,
  type MasterBookAccountApiAccountType,
  type MasterBookAccountApiBalanceSheetSection,
  type MasterBookAccountApiNormalBalanceSide,
  type MasterBookAccountApiRecord,
  type MasterBusinessCategoryApiRecord,
  type MasterDataApi,
  type MasterSetApiRecord,
  type MasterTaxCategoryApiRecord,
  type OpeningBalanceLineApiRecord,
  type OpeningJournalApiRecord,
  OPENKK_HTTP_ENDPOINTS,
  type OpenkkApiErrorResponse,
  type OpenkkBackendApi,
  type OpenkkEmptyRequest,
  type OpenkkHttpEndpointKey,
  type OpenkkHttpEndpointSpec,
  type OpenkkHttpEndpointSpecs,
  type OpenkkHttpMethod,
  type OpenkkHttpSuccessStatus,
  type OpenkkNoContentResponse,
  type PatchFiscalPeriodRequest,
  type PatchFiscalPeriodResponse,
  type PatchFixedAssetRequest,
  type PatchFixedAssetResponse,
  type PostArchivedFiscalPeriodRequest,
  type PostArchivedFiscalPeriodResponse,
  type PostAuthSessionCompleteRequest,
  type PostAuthSessionCompleteResponse,
  type PostAuthSessionStartRequest,
  type PostAuthSessionStartResponse,
  type PostAuthSignOutRequest,
  type PostAuthSignOutResponse,
  type PostAuthTokenRequest,
  type PostAuthTokenResponse,
  type PostEntriesImportRequest,
  type PostEntriesImportResponse,
  type PostEntryChangesRequest,
  type PostEntryChangesResponse,
  type PostEntryRequest,
  type PostEntryResponse,
  type PostFiscalPeriodCarryoverFromArchiveRequest,
  type PostFiscalPeriodCarryoverFromArchiveResponse,
  type PostFiscalPeriodCarryoverRequest,
  type PostFiscalPeriodCarryoverResponse,
  type PostFiscalPeriodRequest,
  type PostFiscalPeriodResponse,
  type PostFiscalPeriodStartRequest,
  type PostFiscalPeriodStartResponse,
  type PostFixedAssetRequest,
  type PostFixedAssetResponse,
  type PostNextFiscalPeriodRequest,
  type PostNextFiscalPeriodResponse,
  type PreClosingsApi,
  type PutClosingRequest,
  type PutClosingResponse,
  type PutEntryRequest,
  type PutEntryResponse,
  type PutPreClosingRequest,
  type PutPreClosingResponse,
} from "./contract.js";

const TOO_MANY_ADDED_ENTRIES_MESSAGE =
  "一度に足せる仕訳の件数を超えています。足す行を減らして取り込み、残りはあとで足してください。";

export function createOpenkkBackendApi(
  db: OpenkkDbPort,
  config: OpenkkBackendApiConfig,
): OpenkkBackendApi {
  const usecases = createEngineUsecases(db);
  const userId = config.userId;
  const requireOwnedFiscalPeriod = async (fiscalPeriodId: string) => {
    assertNonBlankString(fiscalPeriodId, "Fiscal period id");
    const period = await usecases.fiscalPeriods.getById(userId, fiscalPeriodId);
    if (period == null) {
      throw engineNotFoundError(`Fiscal period ${fiscalPeriodId} not found`);
    }
    return period;
  };
  const requireOwnedEntry = async (fiscalPeriodId: string, id: string) => {
    assertNonBlankString(id, "Entry id");
    const entry = await usecases.entries.getById(userId, id);
    if (entry == null || entry.fiscalPeriodId !== fiscalPeriodId) {
      throw engineNotFoundError(
        `Entry ${id} not found in fiscal period ${fiscalPeriodId}`,
      );
    }
    return entry;
  };
  const requireOwnedFixedAsset = async (fiscalPeriodId: string, id: string) => {
    assertNonBlankString(id, "Fixed asset id");
    const asset = await usecases.fixedAssets.getById(userId, id);
    if (asset == null || asset.fiscalPeriodId !== fiscalPeriodId) {
      throw engineNotFoundError(
        `Fixed asset ${id} not found in fiscal period ${fiscalPeriodId}`,
      );
    }
    return asset;
  };
  const api: OpenkkBackendApi = {
    auth: {
      startSession: async (redirectUrl) => {
        assertNonBlankString(redirectUrl, "Auth redirect URL");
        return usecases.auth.startSession(redirectUrl);
      },
      completeSession: async (state, code) => {
        assertNonBlankString(state, "Auth state");
        assertNonBlankString(code, "Auth code");
        return usecases.auth.completeSession(state, code);
      },
      redeemCompletionCode: async (code) => {
        assertNonBlankString(code, "Auth completion code");
        await usecases.auth.redeemCompletionCode(code);
        return {
          userId,
          displayName: null,
          email: null,
          iconUrl: null,
          authProvider: null,
        };
      },
      signOut: () => usecases.auth.signOut(),
    },
    preClosings: {
      run: async (fiscalPeriodId) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "run pre-closing");
        assertFiscalPeriodReadyForPreClosing(period);
        return usecases.preClosings.run(userId, fiscalPeriodId);
      },
      cancel: async (fiscalPeriodId) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "pre_closing", "cancel pre-closing");
        return usecases.preClosings.cancel(userId, fiscalPeriodId);
      },
    },
    closings: {
      run: async (fiscalPeriodId, entries) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "pre_closing", "run closing");
        assertClosingGeneratedEntries(entries, period);
        return usecases.closings.run(userId, fiscalPeriodId, entries);
      },
    },
    entries: {
      getAll: async (fiscalPeriodId) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodDataAvailable(period, "read entries");
        return usecases.entries.getAll(userId, fiscalPeriodId);
      },
      create: async (fiscalPeriodId, input) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "create entry");
        assertEditableEntryInput(input, period, null);
        return usecases.entries.create(userId, fiscalPeriodId, input);
      },
      update: async (fiscalPeriodId, id, input) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "update entry");
        const existing = await requireOwnedEntry(fiscalPeriodId, id);
        assertEditableEntryInput(input, period, existing);
        return usecases.entries.update(userId, id, input);
      },
      remove: async (fiscalPeriodId, id) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "delete entry");
        await requireOwnedEntry(fiscalPeriodId, id);
        await usecases.entries.remove(userId, id);
      },
      importMany: async (fiscalPeriodId, inputs) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhaseOneOf(
          period,
          ["pre_opening", "journalizing"],
          "import entries",
        );
        if (!Array.isArray(inputs)) {
          throw engineValidationError(
            "Entry import input must be an array",
            null,
          );
        }
        assertEntryCollectionItemLimit(
          inputs,
          "Imported entries",
          "一度に取り込める仕訳件数を超えています。ファイルを分割してください。",
        );
        assertEntryCollectionLineLimit(
          inputs,
          "Imported entries",
          "一度に取り込める仕訳明細数を超えています。ファイルを分割してください。",
        );
        for (const input of inputs) {
          assertEditableEntryInput(input, period, null);
        }
        const entries = await usecases.entries.importMany(
          userId,
          fiscalPeriodId,
          inputs,
        );
        return { importedCount: entries.length, entries };
      },
      applyChanges: async (fiscalPeriodId, changes) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertEntryChangesInput(changes, TOO_MANY_ADDED_ENTRIES_MESSAGE);
        assertPeriodPhaseOneOf(
          period,
          entryChangesAllowedPhases(changes),
          "apply entry changes",
        );
        for (const id of changes.removeIds) {
          await requireOwnedEntry(fiscalPeriodId, id);
        }
        for (const update of changes.updates) {
          const existing = await requireOwnedEntry(fiscalPeriodId, update.id);
          assertEditableEntryInput(update.input, period, existing);
        }
        for (const input of changes.creates) {
          assertEditableEntryInput(input, period, null);
        }
        await usecases.entries.applyChanges(userId, fiscalPeriodId, changes);
      },
    },
    fiscalPeriods: {
      getAll: () => usecases.fiscalPeriods.getAll(userId),
      create: async (input) => {
        assertFiscalPeriodCreateInput(input);
        assertNoOverlappingActiveFiscalPeriod(
          input,
          await usecases.fiscalPeriods.getAll(userId),
        );
        return usecases.fiscalPeriods.create(userId, input);
      },
      createNext: async (input) => {
        assertFiscalPeriodNextCreateInput(input);
        assertNoOverlappingActiveFiscalPeriod(
          input,
          await usecases.fiscalPeriods.getAll(userId),
        );
        return usecases.fiscalPeriods.createNext(userId, input);
      },
      applyCarryover: async (id, input) => {
        const current = await requireOwnedFiscalPeriod(id);
        assertPeriodPhaseOneOf(
          current,
          ["pre_opening", "journalizing"],
          "apply carryover",
        );
        assertFiscalPeriodCarryoverApplyInput(input);
        if (input.sourceFiscalPeriodId === id) {
          throw engineValidationError(
            "Carryover source must differ from the target",
            "引き継ぎ元に同じ期間は選べません",
          );
        }
        return usecases.fiscalPeriods.applyCarryover(userId, id, input);
      },
      applyCarryoverFromArchive: async (id, input) => {
        const current = await requireOwnedFiscalPeriod(id);
        assertPeriodPhaseOneOf(
          current,
          ["pre_opening", "journalizing"],
          "apply carryover",
        );
        assertFiscalPeriodCarryoverFromArchiveApplyInput(input);
        return usecases.fiscalPeriods.applyCarryoverFromArchive(
          userId,
          id,
          input,
        );
      },
      importArchived: (input) =>
        usecases.fiscalPeriods.importArchived(userId, input),
      patch: async (id, patch) => {
        const current = await requireOwnedFiscalPeriod(id);
        assertPeriodDataAvailable(current, "be updated");
        assertFiscalPeriodPatchWritesNoOpening(patch);
        assertFiscalPeriodPatchMatchesPhase(current, patch);
        assertFiscalPeriodPatchInput(current, patch);
        if (patch.startDate !== undefined || patch.endDate !== undefined) {
          const effectivePeriod = {
            startDate: patch.startDate ?? current.startDate,
            endDate: patch.endDate ?? current.endDate,
          };
          const [periods, entries, fixedAssets] = await Promise.all([
            usecases.fiscalPeriods.getAll(userId),
            usecases.entries.getAll(userId, id),
            usecases.fixedAssets.getAll(userId, id),
          ]);
          assertNoOverlappingActiveFiscalPeriod(
            effectivePeriod,
            periods.filter((period) => period.id !== id),
          );
          assertFiscalPeriodStartKeepsItsOpening(
            current,
            effectivePeriod.startDate,
            fixedAssets,
          );
          assertFiscalPeriodHoldsItsRecords(
            effectivePeriod,
            entries,
            fixedAssets,
          );
        }
        return usecases.fiscalPeriods.patch(userId, id, patch);
      },
      start: async (id) => {
        const current = await requireOwnedFiscalPeriod(id);
        assertPeriodPhase(current, "pre_opening", "start");
        return usecases.fiscalPeriods.start(userId, id);
      },
      remove: async (id) => {
        await requireOwnedFiscalPeriod(id);
        await usecases.fiscalPeriods.remove(userId, id);
      },
    },
    fixedAssets: {
      getAll: async (fiscalPeriodId) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodDataAvailable(period, "read fixed assets");
        return usecases.fixedAssets.getAll(userId, fiscalPeriodId);
      },
      create: async (fiscalPeriodId, input) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhaseOneOf(
          period,
          ["pre_opening", "journalizing"],
          "create fixed asset",
        );
        assertFixedAssetCreateInput(input, period);
        return usecases.fixedAssets.create(userId, fiscalPeriodId, input);
      },
      patch: async (fiscalPeriodId, id, patch) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "update fixed asset");
        const existing = await requireOwnedFixedAsset(fiscalPeriodId, id);
        assertFixedAssetPatchInput(patch, existing);
        assertPatchedFixedAsset(existing, patch, period);
        return usecases.fixedAssets.patch(userId, id, patch);
      },
      remove: async (fiscalPeriodId, id) => {
        const period = await requireOwnedFiscalPeriod(fiscalPeriodId);
        assertPeriodPhase(period, "journalizing", "delete fixed asset");
        await requireOwnedFixedAsset(fiscalPeriodId, id);
        await usecases.fixedAssets.remove(userId, id);
      },
    },
    masterData: {
      getBookAccounts: () => usecases.masterData.getBookAccounts(),
      getTaxCategories: () => usecases.masterData.getTaxCategories(),
      getBusinessCategories: () => usecases.masterData.getBusinessCategories(),
      getMasterSets: () => usecases.masterData.getMasterSets(),
    },
  };
  return {
    ...api,
    ...serializePortOperations({
      preClosings: refusingNulCharacters("preClosings", api.preClosings),
      closings: refusingNulCharacters("closings", api.closings),
      entries: refusingNulCharacters("entries", api.entries),
      fiscalPeriods: refusingNulCharacters("fiscalPeriods", api.fiscalPeriods),
      fixedAssets: refusingNulCharacters("fixedAssets", api.fixedAssets),
    }),
  };
}
