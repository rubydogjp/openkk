import type {
  OpenkkBackendPort,
  OpenkkBookFiles,
  OpenkkConfig,
} from "@rubydogjp/openkk-driver";
import type {
  BootFailure,
  BrandConfig,
  OpenkkBootRescue,
  OpenkkCalloutSlots,
} from "@rubydogjp/openkk-frontend-ui";

export type OpenkkBootEvents = {
  onWaitingForAnotherTab: () => void;
};

export type OpenkkBundleDependencies = {
  backend: OpenkkBackendPort;
  createBookFiles: ((backend: OpenkkBackendPort) => OpenkkBookFiles) | null;
};

export interface OpenkkBundleRuntime {
  config: OpenkkConfig;
  brandConfig: BrandConfig;
  calloutSlots: OpenkkCalloutSlots;
  createDependencies: (
    events: OpenkkBootEvents,
  ) => Promise<OpenkkBundleDependencies>;
  bootFailureOf: ((error: unknown) => BootFailure | null) | null;
  findBootRescues: (() => Promise<OpenkkBootRescue[]>) | null;
  registerServiceWorker: boolean;
}
