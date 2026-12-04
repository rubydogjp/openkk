import {
  AppError,
  computeFixedAssetPeriodDepreciation,
  depreciationTermsOf,
  fixedAssetDraftOpeningBookValue,
  fixedAssetPreviewAsOf,
  assertFixedAssetTermsFitThePeriod,
  mapFixedAsset,
  mapOpeningJournalToRecord,
  parseAmount,
  type BookAccount,
  type BookAccountType,
  type FiscalPeriod,
  type FixedAsset,
  type FixedAssetDraft,
  type CarriedFixedAssetContent,
  type OpeningCarryoverRecord,
  type OpenkkConfig,
} from "../../domain/index.js";
import type {
  FixedAssetApiRecord,
  MasterSetApiRecord,
} from "../../ports/index.js";
import {
  journalMasterOfSet,
  type LoadedJournalMaster,
} from "../records/load-records.js";
import type { OpenkkMasterSetsStore } from "../records/master-sets-store.js";
import { valueById } from "../shared/value-by-id.js";
import type { OpenkkAppState, OpenkkAppStore } from "../session/app-store.js";
import { KeyedAsyncMutationQueue } from "../shared/async-mutation-queue.js";
import { KeyedAsyncStateVersion } from "../shared/async-state-version.js";
import { assertEditingUnlocked } from "../shared/editing-policy.js";
import {
  patchState,
  createWritableState,
  deriveState,
  type ReadableState,
} from "../shared/observable-state.js";
import {
  fixedAssetDraftBusinessRate,
  fixedAssetDraftToPatch,
  listFixedAssetsForPeriod,
  upsertFixedAsset,
} from "./assist-state-helpers.js";

export type AssistState = {
  listFixedAssets: (fiscalPeriodId: string) => FixedAsset[];
  areFixedAssetsLoaded: (fiscalPeriodId: string) => boolean;
  getFixedAsset: (assetId: string) => FixedAsset | null;
  addFixedAsset: (
    fiscalPeriodId: string,
    draft: FixedAssetDraft,
  ) => Promise<string | null>;
  updateFixedAsset: (
    assetId: string,
    draft: FixedAssetDraft,
  ) => Promise<boolean>;
  deleteFixedAsset: (assetId: string) => Promise<boolean>;
  listOpeningCarryovers: (fiscalPeriodId: string) => OpeningCarryoverRecord[];

  loadError: unknown;
  reload: () => void;
  readCarriedFixedAssetsOf: (source: {
    id: string;
    startDate: string;
    endDate: string;
  }) => Promise<CarriedFixedAssetContent[]>;
};

export type OpenkkAssistStore = ReadableState<AssistState> & {
  start(): () => void;
};

type NamedCategory = { id: string; name: string };

type AssistMaster = {
  accounts: BookAccount[];
  otherAccounts: BookAccount[];
  taxCategories: NamedCategory[];
  businessCategories: NamedCategory[];
  accountNameById: Record<string, string>;
  accountTypeById: Record<string, BookAccountType>;
  taxCategoryNameById: Record<string, string>;
  businessCategoryNameById: Record<string, string>;
};

type AssistData = {
  fixedAssets: FixedAsset[];
  loadedFixedAssetsFiscalPeriodId: string | null;
  masterSets: MasterSetApiRecord[] | null;
  master: AssistMaster;
  masterLoadError: unknown;
  fixedAssetsLoadError: unknown;
  fiscalPeriods: FiscalPeriod[];
  currentFiscalPeriodId: string | null;
};

type FixedAssetScope = {
  sessionUserId: string | null;
  fiscalPeriodId: string | null;
  masterSetId: string | null;
  fiscalPeriodEndDate: string | null;
  fiscalPeriodStartDate: string | null;
  fiscalPeriodDataPurged: boolean;
  previewAsOf: Date;
};

const EMPTY_MASTER: AssistMaster = {
  accounts: [],
  otherAccounts: [],
  taxCategories: [],
  businessCategories: [],
  accountNameById: {},
  accountTypeById: {},
  taxCategoryNameById: {},
  businessCategoryNameById: {},
};

function assistMasterOf(loaded: LoadedJournalMaster): AssistMaster {
  const knownAccounts = [...loaded.otherAccounts, ...loaded.accounts];
  return {
    accounts: loaded.accounts,
    otherAccounts: loaded.otherAccounts,
    taxCategories: loaded.taxCategories,
    businessCategories: loaded.businessCategories,
    accountNameById: valueById(knownAccounts, (account) => account.name),
    accountTypeById: valueById(knownAccounts, (account) => account.accountType),
    taxCategoryNameById: valueById(
      loaded.taxCategories,
      (category) => category.name,
    ),
    businessCategoryNameById: valueById(
      loaded.businessCategories,
      (category) => category.name,
    ),
  };
}

function noFixedAssets(fixedAssets: FixedAsset[]): FixedAsset[] {
  return fixedAssets.length === 0 ? fixedAssets : [];
}

function fiscalPeriodRangeOf(
  scope: Pick<FixedAssetScope, "fiscalPeriodStartDate" | "fiscalPeriodEndDate">,
  asset: { acquisitionDate: string },
): { startDate: string; endDate: string } {
  return {
    startDate: scope.fiscalPeriodStartDate ?? asset.acquisitionDate,
    endDate: scope.fiscalPeriodEndDate ?? asset.acquisitionDate,
  };
}

function fiscalPeriodOf(
  appState: Pick<OpenkkAppState, "fiscalPeriods">,
  fiscalPeriodId: string | null,
): FiscalPeriod | null {
  return (
    appState.fiscalPeriods.find((period) => period.id === fiscalPeriodId) ??
    null
  );
}

export function createOpenkkAssistStore(dependencies: {
  config: OpenkkConfig;
  app: OpenkkAppStore;
  masterSets: OpenkkMasterSetsStore;
  today: ReadableState<Date>;
}): OpenkkAssistStore {
  const { config, app, today, masterSets: masterSetsStore } = dependencies;
  const backend = app.backend;
  const periodVersions = new KeyedAsyncStateVersion<string>();
  const assetMutationQueue = new KeyedAsyncMutationQueue<string>();
  const data = createWritableState<AssistData>({
    fixedAssets: [],
    loadedFixedAssetsFiscalPeriodId: null,
    masterSets: null,
    master: EMPTY_MASTER,
    masterLoadError: null,
    fixedAssetsLoadError: null,
    fiscalPeriods: app.getState().fiscalPeriods,
    currentFiscalPeriodId: app.getState().currentFiscalPeriodId,
  });
  let started = false;
  let followedScope = readScope();
  let fixedAssetsLoadGeneration = 0;

  function readScope(): FixedAssetScope {
    const appState = app.getState();
    const period = appState.currentFiscalPeriod;
    const endDate = period?.endDate ?? null;
    return {
      sessionUserId: appState.session?.user.id ?? null,
      fiscalPeriodId: appState.currentFiscalPeriodId,
      masterSetId: period?.masterSetId ?? null,
      fiscalPeriodEndDate: endDate,
      fiscalPeriodStartDate: period?.startDate ?? null,
      fiscalPeriodDataPurged: period?.archiveStatus === "purged",
      previewAsOf: fixedAssetPreviewAsOf(period, today.getState()),
    };
  }

  const update = (patch: Partial<AssistData>) => patchState(data, patch);

  const updateFixedAssets = (
    change: (assets: FixedAsset[]) => FixedAsset[],
  ) => {
    update({ fixedAssets: change(data.getState().fixedAssets) });
  };

  const mapStoredFixedAsset = (asset: FixedAssetApiRecord): FixedAsset => {
    const scope = readScope();
    return mapFixedAsset(
      asset,
      data.getState().master.accountNameById[asset.bookAccountId] ?? null,
      scope.previewAsOf,
      fiscalPeriodRangeOf(scope, asset),
    );
  };

  const followMasterSets = () => {
    const { masterSets, loadError } = masterSetsStore.getState();
    const arrived =
      masterSets != null && masterSets !== data.getState().masterSets;
    update(
      arrived
        ? {
            masterSets,
            master: assistMasterOf(
              journalMasterOfSet(masterSets, readScope().masterSetId),
            ),
            masterLoadError: loadError,
          }
        : { masterLoadError: loadError },
    );
    if (started && arrived) loadFixedAssets();
  };
  masterSetsStore.subscribe(followMasterSets);

  const loadFixedAssets = () => {
    fixedAssetsLoadGeneration += 1;
    const generation = fixedAssetsLoadGeneration;
    const scope = readScope();
    const fiscalPeriodId = scope.fiscalPeriodId;
    if (
      fiscalPeriodId == null ||
      fiscalPeriodId.length === 0 ||
      scope.fiscalPeriodDataPurged
    ) {
      update({
        fixedAssets: noFixedAssets(data.getState().fixedAssets),
        loadedFixedAssetsFiscalPeriodId: null,
        fixedAssetsLoadError: null,
      });
      return;
    }
    if (data.getState().masterSets == null) return;
    const authOperationVersion = app.getState().captureAuthOperationVersion();
    const readVersion = periodVersions.capture(fiscalPeriodId);
    const accountNameById = data.getState().master.accountNameById;
    const isReplaced = () =>
      generation !== fixedAssetsLoadGeneration ||
      !app.getState().isAuthOperationCurrent(authOperationVersion);
    const isSuperseded = () =>
      isReplaced() || !periodVersions.isCurrent(fiscalPeriodId, readVersion);
    void (async () => {
      try {
        const remote = await backend.fixedAssets.getAll(fiscalPeriodId);
        if (isReplaced()) return;
        if (isSuperseded()) {
          loadFixedAssets();
          return;
        }
        const fixedAssets = remote.map((asset) => {
          const range = fiscalPeriodRangeOf(scope, asset);
          assertFixedAssetTermsFitThePeriod(asset, range);
          return mapFixedAsset(
            asset,
            accountNameById[asset.bookAccountId] ?? null,
            scope.previewAsOf,
            range,
          );
        });
        update({
          fixedAssets,
          loadedFixedAssetsFiscalPeriodId: fiscalPeriodId,
          fixedAssetsLoadError: null,
        });
      } catch (error) {
        if (isReplaced()) return;
        if (isSuperseded()) {
          loadFixedAssets();
          return;
        }
        console.error("[openkk] fixed assets load failed:", error);
        update({ fixedAssetsLoadError: error });
      }
    })();
  };

  const followDependencies = () => {
    const appState = app.getState();
    const current = data.getState();
    if (
      current.fiscalPeriods !== appState.fiscalPeriods ||
      current.currentFiscalPeriodId !== appState.currentFiscalPeriodId
    ) {
      update({
        fiscalPeriods: appState.fiscalPeriods,
        currentFiscalPeriodId: appState.currentFiscalPeriodId,
      });
    }
    const previous = followedScope;
    const next = readScope();
    followedScope = next;
    if (!started) return;
    const masterSets = data.getState().masterSets;
    const masterSetChanged =
      next.masterSetId !== previous.masterSetId && masterSets != null;
    if (masterSetChanged) {
      update({
        master: assistMasterOf(
          journalMasterOfSet(masterSets, next.masterSetId),
        ),
      });
    }
    if (
      masterSetChanged ||
      next.sessionUserId !== previous.sessionUserId ||
      next.fiscalPeriodId !== previous.fiscalPeriodId ||
      next.fiscalPeriodEndDate !== previous.fiscalPeriodEndDate ||
      next.fiscalPeriodStartDate !== previous.fiscalPeriodStartDate ||
      next.fiscalPeriodDataPurged !== previous.fiscalPeriodDataPurged ||
      next.previewAsOf.getTime() !== previous.previewAsOf.getTime()
    ) {
      loadFixedAssets();
    }
  };
  app.subscribe(followDependencies);
  today.subscribe(followDependencies);

  const requireAccountId = (
    operation: string,
    accountId: string | null,
  ): string => {
    if (accountId != null) return accountId;
    throw new AppError({
      messageForDeveloper: `${operation}: accountId missing`,
      messageForUser: "勘定科目が見つからないため保存できませんでした",
      originalMessage: null,
      statusCode: null,
      code: null,
    });
  };

  const isSelectedFiscalPeriod = (fiscalPeriodId: string) =>
    app.getState().currentFiscalPeriodId === fiscalPeriodId;

  const actions = {
    async addFixedAsset(fiscalPeriodId: string, draft: FixedAssetDraft) {
      assertEditingUnlocked(config.editingPolicy, "assist.addFixedAsset");
      const appState = app.getState();
      const authOperationVersion = appState.captureAuthOperationVersion();
      const period = fiscalPeriodOf(appState, fiscalPeriodId);
      if (period == null) return null;
      periodVersions.invalidate(fiscalPeriodId);
      const accountId = requireAccountId(
        "assist.addFixedAsset",
        draft.bookAccountId,
      );
      try {
        const created = await backend.fixedAssets.create(fiscalPeriodId, {
          name: draft.name,
          acquisitionDate: draft.acquisitionDate,
          acquisitionCost: parseAmount(draft.acquisitionCost),
          usefulLife: draft.usefulLife,
          depreciationMethod: "straight_line",
          openingBookValue: fixedAssetDraftOpeningBookValue(
            draft,
            period.startDate,
          ),
          businessRate: fixedAssetDraftBusinessRate(draft),
          bookAccountId: accountId,
        });
        app.getState().assertAuthOperationCurrent(authOperationVersion);
        if (isSelectedFiscalPeriod(fiscalPeriodId)) {
          const mapped = mapStoredFixedAsset(created);
          updateFixedAssets((assets) => upsertFixedAsset(assets, mapped));
        }
        return created.id;
      } finally {
        periodVersions.invalidate(fiscalPeriodId);
      }
    },
    async updateFixedAsset(assetId: string, draft: FixedAssetDraft) {
      assertEditingUnlocked(config.editingPolicy, "assist.updateFixedAsset");
      const appState = app.getState();
      const authOperationVersion = appState.captureAuthOperationVersion();
      const { fixedAssets } = data.getState();
      const current = fixedAssets.find((asset) => asset.id === assetId) ?? null;
      const fiscalPeriodId =
        current?.fiscalPeriodId ?? appState.currentFiscalPeriodId;
      const period = fiscalPeriodOf(appState, fiscalPeriodId);
      if (fiscalPeriodId == null || period == null) return false;
      const accountId = requireAccountId(
        "assist.updateFixedAsset",
        draft.bookAccountId,
      );
      return await assetMutationQueue.run(assetId, async () => {
        app.getState().assertAuthOperationCurrent(authOperationVersion);
        periodVersions.invalidate(fiscalPeriodId);
        try {
          const patched = await backend.fixedAssets.patch(
            fiscalPeriodId,
            assetId,
            fixedAssetDraftToPatch(draft, accountId, period.startDate),
          );
          app.getState().assertAuthOperationCurrent(authOperationVersion);
          if (isSelectedFiscalPeriod(fiscalPeriodId)) {
            const mapped = mapStoredFixedAsset(patched);
            updateFixedAssets((assets) => upsertFixedAsset(assets, mapped));
          }
          return true;
        } finally {
          periodVersions.invalidate(fiscalPeriodId);
        }
      });
    },
    async deleteFixedAsset(assetId: string) {
      assertEditingUnlocked(config.editingPolicy, "assist.deleteFixedAsset");
      const appState = app.getState();
      const authOperationVersion = appState.captureAuthOperationVersion();
      const current =
        data.getState().fixedAssets.find((asset) => asset.id === assetId) ??
        null;
      const fiscalPeriodId =
        current?.fiscalPeriodId ?? appState.currentFiscalPeriodId;
      if (fiscalPeriodId == null) return false;
      return await assetMutationQueue.run(assetId, async () => {
        app.getState().assertAuthOperationCurrent(authOperationVersion);
        periodVersions.invalidate(fiscalPeriodId);
        try {
          await backend.fixedAssets.remove(fiscalPeriodId, assetId);
          app.getState().assertAuthOperationCurrent(authOperationVersion);
          if (isSelectedFiscalPeriod(fiscalPeriodId)) {
            updateFixedAssets((assets) =>
              assets.filter((asset) => asset.id !== assetId),
            );
          }
          return true;
        } finally {
          periodVersions.invalidate(fiscalPeriodId);
        }
      });
    },
    reload() {
      update({ loadedFixedAssetsFiscalPeriodId: null });
      const master = masterSetsStore.getState();
      if (master.masterSets == null || master.loadError != null) {
        masterSetsStore.reload();
        if (master.masterSets != null) return;
      }
      loadFixedAssets();
    },
    async readCarriedFixedAssetsOf(source: {
      id: string;
      startDate: string;
      endDate: string;
    }) {
      return (await backend.fixedAssets.getAll(source.id)).map((asset) => ({
        name: asset.name,
        acquisitionDate: asset.acquisitionDate,
        acquisitionCost: asset.acquisitionCost,
        usefulLife: asset.usefulLife,
        depreciationRate: asset.depreciationRate,
        openingBookValue: computeFixedAssetPeriodDepreciation(
          depreciationTermsOf(asset),
          source.startDate,
          source.endDate,
        ).bookValue,
        businessRate: asset.businessRate,
        bookAccountId: asset.bookAccountId,
        status: asset.status,
      }));
    },
  };

  const view = deriveState(data, (current): AssistState => {
    const { fixedAssets, master, fiscalPeriods } = current;
    const toCarryoverRecord = (
      journal: FiscalPeriod["opening"]["journals"][number],
      fiscalPeriodId: string,
    ) =>
      mapOpeningJournalToRecord(
        journal,
        fiscalPeriodId,
        master.accountNameById,
        master.accountTypeById,
        master.taxCategoryNameById,
        master.businessCategoryNameById,
      );
    return {
      listFixedAssets: (fiscalPeriodId) =>
        listFixedAssetsForPeriod(fixedAssets, fiscalPeriodId),
      areFixedAssetsLoaded: (fiscalPeriodId) =>
        current.loadedFixedAssetsFiscalPeriodId === fiscalPeriodId,
      getFixedAsset: (assetId) =>
        fixedAssets.find((asset) => asset.id === assetId) ?? null,
      listOpeningCarryovers(fiscalPeriodId) {
        const period = fiscalPeriods.find(
          (candidate) => candidate.id === fiscalPeriodId,
        );
        const journals = period?.opening.journals ?? [];
        return journals
          .map((journal) => toCarryoverRecord(journal, fiscalPeriodId))
          .sort((left, right) => {
            const byDate = left.date.localeCompare(right.date);
            if (byDate !== 0) return byDate;
            return left.id.localeCompare(right.id);
          });
      },
      loadError: current.masterLoadError ?? current.fixedAssetsLoadError,
      ...actions,
    };
  });

  return {
    getState: view.getState,
    subscribe: view.subscribe,
    start() {
      started = true;
      followedScope = readScope();
      followMasterSets();
      loadFixedAssets();
      const stopFollowingCarryovers = app.onFixedAssetsReplaced(() =>
        actions.reload(),
      );
      return () => {
        started = false;
        fixedAssetsLoadGeneration += 1;
        stopFollowingCarryovers();
      };
    },
  };
}
