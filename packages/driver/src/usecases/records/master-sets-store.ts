import type { MasterSetApiRecord } from "../../ports/index.js";
import type { OpenkkAppStore } from "../session/app-store.js";
import {
  createWritableState,
  patchState,
  type ReadableState,
} from "../shared/observable-state.js";
import { loadMasterSets } from "./load-records.js";

export type MasterSetsState = {
  masterSets: MasterSetApiRecord[] | null;
  loadError: unknown;
};

export type OpenkkMasterSetsStore = ReadableState<MasterSetsState> & {
  reload(): void;
  loadAndWait(): Promise<MasterSetApiRecord[]>;
  start(): () => void;
};

export function createOpenkkMasterSetsStore(dependencies: {
  app: OpenkkAppStore;
}): OpenkkMasterSetsStore {
  const { app } = dependencies;
  const state = createWritableState<MasterSetsState>({
    masterSets: null,
    loadError: null,
  });
  let started = false;
  let loadGeneration = 0;
  let followedUserId: string | null = null;

  const sessionUserId = () => app.getState().session?.user.id ?? null;

  const needsLoading = () => {
    const current = state.getState();
    return current.masterSets == null || current.loadError != null;
  };

  const load = () => {
    loadGeneration += 1;
    const generation = loadGeneration;
    if (sessionUserId() == null) {
      patchState(state, { loadError: null });
      return;
    }
    void (async () => {
      try {
        const masterSets = await loadMasterSets(app.backend);
        if (generation !== loadGeneration) return;
        patchState(state, { masterSets, loadError: null });
      } catch (error) {
        if (generation !== loadGeneration) return;
        console.error("[openkk] master data load failed:", error);
        patchState(state, { loadError: error });
      }
    })();
  };

  app.subscribe(() => {
    const userId = sessionUserId();
    if (userId === followedUserId) return;
    followedUserId = userId;
    if (started && needsLoading()) load();
  });

  return {
    getState: state.getState,
    subscribe: state.subscribe,
    reload() {
      if (needsLoading()) load();
    },
    async loadAndWait() {
      const current = state.getState();
      if (current.masterSets != null && current.loadError == null) {
        return current.masterSets;
      }
      loadGeneration += 1;
      const generation = loadGeneration;
      const masterSets = await loadMasterSets(app.backend);
      if (generation === loadGeneration) {
        patchState(state, { masterSets, loadError: null });
      }
      return masterSets;
    },
    start() {
      started = true;
      followedUserId = sessionUserId();
      if (needsLoading()) load();
      return () => {
        started = false;
        loadGeneration += 1;
      };
    },
  };
}
