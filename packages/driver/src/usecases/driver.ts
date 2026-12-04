import type { OpenkkConfig } from "../domain/index.js";
import type { OpenkkBackendPort, PlatformPort } from "../ports/index.js";
import type { OpenkkBookFiles } from "./book-files/book-files.js";
import {
  createOpenkkAssistStore,
  type AssistState,
} from "./assist/assist-store.js";
import { createOpenkkClosing, type OpenkkClosing } from "./closing/closing.js";
import {
  createOpenkkEntriesStore,
  type EntriesState,
} from "./entries/entries-store.js";
import {
  createMaintenanceStore,
  type MaintenanceState,
} from "./maintenance/maintenance-store.js";
import {
  createOpenkkAppStore,
  type OpenkkAppState,
} from "./session/app-store.js";
import type { ReadableState } from "./shared/observable-state.js";
import { createOpenkkMasterSetsStore } from "./records/master-sets-store.js";
import { createTodayState } from "./shared/today-state.js";

export type OpenkkDriverDependencies = {
  backend: OpenkkBackendPort;
  platform: PlatformPort;
  createBookFiles: ((backend: OpenkkBackendPort) => OpenkkBookFiles) | null;
};

export type OpenkkDriver = {
  config: OpenkkConfig;
  backend: OpenkkBackendPort;
  platform: PlatformPort;
  bookFiles: OpenkkBookFiles | null;
  today: ReadableState<Date>;
  maintenance: ReadableState<MaintenanceState>;
  app: ReadableState<OpenkkAppState>;
  entries: ReadableState<EntriesState>;
  assist: ReadableState<AssistState>;
  closing: OpenkkClosing;
  start(): () => void;
};

export function createOpenkkDriver(
  config: OpenkkConfig,
  dependencies: OpenkkDriverDependencies,
): OpenkkDriver {
  const today = createTodayState(config.clock);
  const maintenance = createMaintenanceStore(dependencies.backend);
  const app = createOpenkkAppStore({
    config,
    backend: maintenance.backend,
    storage: dependencies.platform.storage,
  });
  const masterSets = createOpenkkMasterSetsStore({ app });
  const entries = createOpenkkEntriesStore({ config, app, masterSets });
  const assist = createOpenkkAssistStore({ config, app, masterSets, today });
  const startInOrder = [today, maintenance, app, masterSets, entries, assist];
  return {
    config,
    backend: app.backend,
    platform: dependencies.platform,
    bookFiles:
      dependencies.createBookFiles == null
        ? null
        : dependencies.createBookFiles(app.backend),
    today,
    maintenance,
    app,
    entries,
    assist,
    closing: createOpenkkClosing({ config, app }),
    start() {
      const stops = startInOrder.map((state) => state.start());
      return () => {
        for (const stop of stops.reverse()) stop();
      };
    },
  };
}
