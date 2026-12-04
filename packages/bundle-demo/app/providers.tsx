"use client";

import type { ReactNode } from "react";

import {
  createRecordsBookFiles,
  newFiscalPeriodIdInBook,
  PORTABLE_BOOK_OWNER_USER_ID,
} from "@rubydogjp/openkk-driver";
import {
  OpenkkAppProviders,
  type OpenkkBundleDependencies,
  type OpenkkBundleRuntime,
} from "@rubydogjp/openkk-client-browser";
import { createOpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import { browserPlatformAdapter } from "@rubydogjp/openkk-browser-adapter";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "@rubydogjp/openkk-embedded-backend-adapter";
import { bookFormat, createMemoryDb } from "@rubydogjp/openkk-db-shared/memory";

import { openkkConfig } from "./openkk-config";
import { demoBrandConfig, demoCalloutSlots } from "../demo/demo-bundle";
import { buildOpenkkDemoSeed } from "../demo/demo-seed";

const runtime: OpenkkBundleRuntime = {
  config: openkkConfig,
  brandConfig: demoBrandConfig,
  calloutSlots: demoCalloutSlots,
  createDependencies: createDemoDependencies,
  bootFailureOf: null,
  findBootRescues: null,
  registerServiceWorker: false,
};

export function Providers(props: { children: ReactNode }) {
  return (
    <OpenkkAppProviders runtime={runtime}>{props.children}</OpenkkAppProviders>
  );
}

async function createDemoDependencies(): Promise<OpenkkBundleDependencies> {
  const db = (await createMemoryDb(buildOpenkkDemoSeed(openkkConfig))).db;
  const backendApi = createOpenkkBackendApi(db, {
    userId: openkkConfig.embeddedUser.id,
  });
  const backend = createOpenkkEmbeddedBackendAdapter(
    backendApi,
    reportUnexpectedFailureToConsole,
  );
  return {
    backend,
    createBookFiles: (driverBackend) =>
      createRecordsBookFiles({
        backend: driverBackend,
        bookFormat,
        platform: browserPlatformAdapter,
        bookOwnerUserId: PORTABLE_BOOK_OWNER_USER_ID,
        fiscalPeriodIdInBook: newFiscalPeriodIdInBook,
        now: () => Date.now(),
      }),
  };
}
