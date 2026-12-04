import type {
  BookStore,
  PeriodBooks,
  PeriodBooksOptions,
} from "@rubydogjp/openkk-db-shared/memory";

import { browserAppLock, type AppLock } from "./app-lock.js";
import { inAppBookStore } from "./in-app-book-store.js";
import { openInAppBooks } from "./in-app-books.js";
import { requestBrowserPersistentStorage } from "./persistent-storage.js";

export type InAppBooksBootSettings<Moved> = {
  lockName: string;
  moveIntoStore(
    store: BookStore,
    onWaitingForAnotherTab: () => void,
  ): Promise<Moved>;
};

export type OpenedInAppBooks<Moved> = {
  books: PeriodBooks;
  moved: Moved;
  followFiscalPeriodRemovals(listener: (fiscalPeriodId: string) => void): void;
};

export type InAppBooksBootDependencies = {
  lock: AppLock;
  requestPersistentStorage(): Promise<void>;
  store: BookStore;
  open(
    options: Pick<PeriodBooksOptions, "onFiscalPeriodRemoved" | "onSaveError">,
  ): Promise<PeriodBooks>;
};

export function createInAppBooksBoot(
  dependencies: InAppBooksBootDependencies,
): {
  openInOrder<Moved>(
    settings: InAppBooksBootSettings<Moved>,
    onWaitingForAnotherTab: () => void,
  ): Promise<OpenedInAppBooks<Moved>>;
} {
  const heldLocks = new Map<string, Promise<unknown>>();

  function holdLockOnce(
    name: string,
    onWaitingForAnotherTab: () => void,
  ): Promise<unknown> {
    const holding = heldLocks.get(name);
    if (holding != null) return holding;
    const held = dependencies.lock
      .hold(name, onWaitingForAnotherTab)
      .catch((error: unknown) => {
        if (heldLocks.get(name) === held) heldLocks.delete(name);
        throw error;
      });
    heldLocks.set(name, held);
    return held;
  }

  return {
    async openInOrder(settings, onWaitingForAnotherTab) {
      await holdLockOnce(settings.lockName, onWaitingForAnotherTab);
      void dependencies.requestPersistentStorage();
      const moved = await settings.moveIntoStore(
        dependencies.store,
        onWaitingForAnotherTab,
      );
      const removedBeforeFollowed: string[] = [];
      let tellRemoval = (fiscalPeriodId: string) => {
        removedBeforeFollowed.push(fiscalPeriodId);
      };
      const books = await dependencies.open({
        onFiscalPeriodRemoved: (fiscalPeriodId) => tellRemoval(fiscalPeriodId),
        onSaveError: (error) => {
          console.error("[openkk] book could not be stored:", error);
        },
      });
      return {
        books,
        moved,
        followFiscalPeriodRemovals(listener) {
          tellRemoval = listener;
          removedBeforeFollowed.splice(0).forEach(listener);
        },
      };
    },
  };
}

const browserInAppBooksBoot = createInAppBooksBoot({
  lock: browserAppLock,
  requestPersistentStorage: requestBrowserPersistentStorage,
  store: inAppBookStore,
  open: openInAppBooks,
});

export function openInAppBooksInOrder<Moved>(
  settings: InAppBooksBootSettings<Moved>,
  onWaitingForAnotherTab: () => void,
): Promise<OpenedInAppBooks<Moved>> {
  return browserInAppBooksBoot.openInOrder(settings, onWaitingForAnotherTab);
}

type Boot<Result> = {
  result: Promise<Result>;
  waitingForAnotherTab: boolean;
  onWaitingForAnotherTab: () => void;
};

export function bootOnce<Result>(
  start: (onWaitingForAnotherTab: () => void) => Promise<Result>,
): (onWaitingForAnotherTab: () => void) => Promise<Result> {
  let booted: Boot<Result> | null = null;
  return (onWaitingForAnotherTab) => {
    if (booted != null) {
      booted.onWaitingForAnotherTab = onWaitingForAnotherTab;
      if (booted.waitingForAnotherTab) onWaitingForAnotherTab();
      return booted.result;
    }
    const boot: Boot<Result> = {
      waitingForAnotherTab: false,
      onWaitingForAnotherTab,
      result: start(() => {
        boot.waitingForAnotherTab = true;
        boot.onWaitingForAnotherTab();
      }).catch((error: unknown) => {
        if (booted === boot) booted = null;
        throw error;
      }),
    };
    booted = boot;
    return boot.result;
  };
}
