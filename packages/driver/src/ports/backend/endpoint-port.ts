import type {
  OpenkkBackendPort,
  OpenkkHttpEndpointKey,
  OpenkkHttpEndpointSpecs,
} from "./types.js";

export type OpenkkEndpointCall = <Key extends OpenkkHttpEndpointKey>(
  key: Key,
  request: OpenkkHttpEndpointSpecs[Key]["request"],
) => Promise<OpenkkHttpEndpointSpecs[Key]["response"]>;

export function createOpenkkBackendPortOverEndpoints(
  call: OpenkkEndpointCall,
): OpenkkBackendPort {
  return {
    auth: {
      startSession: async (redirectUrl) =>
        call("authStartSession", { redirectUrl }),
      completeSession: async (state, code) =>
        call("authCompleteSession", { state, code }),
      redeemCompletionCode: async (completionCode) =>
        call("authRedeemCompletionCode", { completionCode }),
      signOut: async () => {
        await call("authSignOut", {});
      },
    },
    preClosings: {
      run: async (fiscalPeriodId) =>
        (await call("preClosingRun", { fiscalPeriodId })).fiscalPeriod,
      cancel: async (fiscalPeriodId) =>
        (await call("preClosingCancel", { fiscalPeriodId })).fiscalPeriod,
    },
    closings: {
      run: async (fiscalPeriodId, entries) =>
        (await call("closingRun", { fiscalPeriodId, entries })).fiscalPeriod,
    },
    entries: {
      getAll: async (fiscalPeriodId) =>
        (await call("entriesGetAll", { fiscalPeriodId })).entries,
      create: async (fiscalPeriodId, input) =>
        (await call("entryCreate", { fiscalPeriodId, input })).entry,
      update: async (fiscalPeriodId, id, input) =>
        (await call("entryUpdate", { fiscalPeriodId, id, input })).entry,
      remove: async (fiscalPeriodId, id) => {
        await call("entryRemove", { fiscalPeriodId, id });
      },
      importMany: async (fiscalPeriodId, entries) =>
        call("entryImportMany", { fiscalPeriodId, entries }),
      applyChanges: async (fiscalPeriodId, changes) => {
        await call("entryApplyChanges", { fiscalPeriodId, changes });
      },
    },
    fiscalPeriods: {
      getAll: async () => (await call("fiscalPeriodsGetAll", {})).fiscalPeriods,
      create: async (input) =>
        (await call("fiscalPeriodCreate", { input })).fiscalPeriod,
      createNext: async (input) =>
        (await call("fiscalPeriodNextCreate", { input })).fiscalPeriod,
      applyCarryover: async (id, input) =>
        (await call("fiscalPeriodCarryoverApply", { id, input })).fiscalPeriod,
      applyCarryoverFromArchive: async (id, input) =>
        (await call("fiscalPeriodCarryoverFromArchiveApply", { id, input }))
          .fiscalPeriod,
      importArchived: async (input) =>
        (await call("fiscalPeriodImportArchived", { input })).fiscalPeriod,
      patch: async (id, input) =>
        (await call("fiscalPeriodPatch", { id, input })).fiscalPeriod,
      start: async (id) =>
        (await call("fiscalPeriodStart", { id })).fiscalPeriod,
      remove: async (id) => {
        await call("fiscalPeriodRemove", { id });
      },
    },
    fixedAssets: {
      getAll: async (fiscalPeriodId) =>
        (await call("fixedAssetsGetAll", { fiscalPeriodId })).fixedAssets,
      create: async (fiscalPeriodId, input) =>
        (await call("fixedAssetCreate", { fiscalPeriodId, input })).fixedAsset,
      patch: async (fiscalPeriodId, id, input) =>
        (await call("fixedAssetPatch", { fiscalPeriodId, id, input }))
          .fixedAsset,
      remove: async (fiscalPeriodId, id) => {
        await call("fixedAssetRemove", { fiscalPeriodId, id });
      },
    },
    masterData: {
      getBookAccounts: async () =>
        (await call("masterBookAccounts", {})).bookAccounts,
      getTaxCategories: async () =>
        (await call("masterTaxCategories", {})).taxCategories,
      getBusinessCategories: async () =>
        (await call("masterBusinessCategories", {})).businessCategories,
      getMasterSets: async () => (await call("masterSets", {})).masterSets,
    },
    maintenance: {
      get: async () => call("maintenanceGet", {}),
    },
  };
}
