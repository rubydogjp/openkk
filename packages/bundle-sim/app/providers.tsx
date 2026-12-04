"use client";

import type { ReactNode } from "react";

import {
  createRecordsBookFiles,
  keepFiscalPeriodIdInBook,
  PORTABLE_BOOK_OWNER_USER_ID,
} from "@rubydogjp/openkk-driver";
import type { BrandConfig } from "@rubydogjp/openkk-frontend-ui";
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

const brandConfig: BrandConfig = {
  marketingSiteUrl: null,
  productSiteUrl: null,
  accountIconUrl: null,
};

const runtime: OpenkkBundleRuntime = {
  config: openkkConfig,
  brandConfig,
  calloutSlots: {
    stepJournalizingPreClosingHint: null,
    stepNextFiscalPeriodFooter: null,
  },
  createDependencies: createMemoryDependencies,
  bootFailureOf: null,
  findBootRescues: null,
  registerServiceWorker: false,
};

export function Providers(props: { children: ReactNode }) {
  return (
    <OpenkkAppProviders runtime={runtime}>{props.children}</OpenkkAppProviders>
  );
}

async function createMemoryDependencies(): Promise<OpenkkBundleDependencies> {
  const db = (await createMemoryDb(null)).db;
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
        fiscalPeriodIdInBook: keepFiscalPeriodIdInBook,
        now: () => Date.now(),
      }),
  };
}
