"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import { createInAppBookFiles } from "@rubydogjp/openkk-driver";
import type { BrandConfig } from "@rubydogjp/openkk-frontend-ui";
import { createOpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "@rubydogjp/openkk-embedded-backend-adapter";
import {
  OpenkkAppProviders,
  OpenkkStartProviders,
  type OpenkkBootEvents,
  type OpenkkBundleDependencies,
  type OpenkkBundleRuntime,
} from "@rubydogjp/openkk-client-browser";
import {
  browserBootFailureOf,
  browserPlatformAdapter,
} from "@rubydogjp/openkk-browser-adapter";
import {
  bootOnce,
  hasLegacyDatabaseStorage,
  inAppBookStore,
  openInAppBooksInOrder,
} from "@rubydogjp/openkk-browser-adapter/books";

import { legacyBook, splitLegacyDatabaseFile } from "./legacy/legacy-book";
import {
  SAVE_LEGACY_DATABASE_FILE_LABEL,
  saveLegacyDatabaseFile,
} from "./legacy/legacy-database-file";
import { openkkConfig } from "./openkk-config";
import {
  SAVE_STORED_BOOKS_FILE_LABEL,
  saveStoredBooksFile,
} from "./stored-books-file";

const brandConfig: BrandConfig = {
  marketingSiteUrl: null,
  productSiteUrl: null,
  accountIconUrl: null,
};

const BOOKS_LOCK_NAME = "openkk-books";
const INSTALL_PATH = "/install";

const bootBooksDependencies = bootOnce(openBooksAndCreateDependencies);

async function unlessItFails(
  what: string,
  check: () => Promise<boolean>,
): Promise<boolean> {
  try {
    return await check();
  } catch (error) {
    console.error(`[openkk] could not tell ${what}:`, error);
    return false;
  }
}

const runtime: OpenkkBundleRuntime = {
  config: openkkConfig,
  brandConfig,
  calloutSlots: {
    stepJournalizingPreClosingHint: null,
    stepNextFiscalPeriodFooter: null,
  },
  createDependencies: (events: OpenkkBootEvents) =>
    bootBooksDependencies(events.onWaitingForAnotherTab),
  bootFailureOf: (error) => browserBootFailureOf(error, window.isSecureContext),
  findBootRescues: async () => {
    const [legacyDataMayBeLeft, booksAreStored] = await Promise.all([
      unlessItFails(
        "whether the previous version's data is left",
        async () =>
          (await legacyBook.mayHoldDataNotMoved()) &&
          (await hasLegacyDatabaseStorage()),
      ),
      unlessItFails(
        "whether books are stored",
        async () => (await inAppBookStore.list()).length > 0,
      ),
    ]);
    return [
      ...(legacyDataMayBeLeft
        ? [
            {
              label: SAVE_LEGACY_DATABASE_FILE_LABEL,
              run: async (onWaitingForAnotherTab: () => void) => ({
                saved: await saveLegacyDatabaseFile(onWaitingForAnotherTab),
                unreadableCount: 0,
              }),
            },
          ]
        : []),
      ...(booksAreStored
        ? [
            {
              label: SAVE_STORED_BOOKS_FILE_LABEL,
              run: () =>
                saveStoredBooksFile(
                  inAppBookStore,
                  browserPlatformAdapter.files.save,
                ),
            },
          ]
        : []),
    ];
  },
  registerServiceWorker: true,
};

function isInstallPath(pathname: string): boolean {
  return pathname.replace(/\/$/, "") === INSTALL_PATH;
}

export function Providers(props: { children: ReactNode }) {
  if (isInstallPath(usePathname())) {
    return (
      <OpenkkStartProviders
        config={openkkConfig}
        brandConfig={brandConfig}
        registerServiceWorker
      >
        {props.children}
      </OpenkkStartProviders>
    );
  }
  return (
    <OpenkkAppProviders runtime={runtime}>{props.children}</OpenkkAppProviders>
  );
}

async function openBooksAndCreateDependencies(
  onWaitingForAnotherTab: () => void,
): Promise<OpenkkBundleDependencies> {
  const userId = openkkConfig.embeddedUser.id;
  const {
    books,
    moved: legacyBookMove,
    followFiscalPeriodRemovals,
  } = await openInAppBooksInOrder(
    {
      lockName: BOOKS_LOCK_NAME,
      moveIntoStore: (store, onWaiting) =>
        legacyBook.moveInto(store, onWaiting),
    },
    onWaitingForAnotherTab,
  );
  const holdsLegacyDataNotMoved =
    (legacyBookMove.unmovedFiscalPeriods.length > 0 ||
      legacyBookMove.setAsideFiscalPeriods.length > 0) &&
    (await hasLegacyDatabaseStorage().catch((error: unknown) => {
      console.error(
        "[openkk] could not tell whether the previous version's data is left, so saving it stays offered:",
        error,
      );
      return true;
    }));
  const bookFiles = createInAppBookFiles({
    books,
    platform: browserPlatformAdapter,
    legacyUnmovedFiscalPeriods: legacyBookMove.unmovedFiscalPeriods,
    rememberLegacyUnmovedFiscalPeriods: (periods) =>
      legacyBook.rememberUnmovedFiscalPeriods(periods),
    legacySetAsideFiscalPeriods: legacyBookMove.setAsideFiscalPeriods,
    rememberLegacySetAsideFiscalPeriods: (periods) =>
      legacyBook.rememberSetAsideFiscalPeriods(periods),
    legacyMergedFiscalPeriods: legacyBookMove.mergedFiscalPeriods,
    rememberLegacyMergedFiscalPeriods: (periods) =>
      legacyBook.rememberMergedFiscalPeriods(periods),
    splitLegacyDatabaseFile: (bytes) => splitLegacyDatabaseFile(bytes, userId),
    legacyMovedFiscalPeriodIds: legacyBookMove.movedFiscalPeriodIds,
    saveLegacyDatabaseFile: holdsLegacyDataNotMoved
      ? saveLegacyDatabaseFile
      : null,
    legacyBookWatch: legacyBook,
    userId,
    now: () => Date.now(),
  });
  followFiscalPeriodRemovals(bookFiles.forgetFiscalPeriod);
  return {
    backend: createOpenkkEmbeddedBackendAdapter(
      createOpenkkBackendApi(books.db, { userId }),
      reportUnexpectedFailureToConsole,
    ),
    createBookFiles: () => bookFiles,
  };
}
