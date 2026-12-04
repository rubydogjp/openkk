"use client";

import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  OpenkkBookFileSaveResult,
  OpenkkBookFiles,
  OpenkkBookFileState,
  OpenkkBookFileSubject,
  OpenkkBookStorageStatus,
  OpenkkFiscalPeriodLabel,
  OpenkkLegacySetAsideFiscalPeriod,
  OpenkkLegacyUnmovedFiscalPeriod,
  OpenkkLegacyBookChanges,
  OpenkkUnreadableBook,
  OpenkkBookSaveTracking,
  OpenkkLegacyDatabaseSaveResult,
} from "@rubydogjp/openkk-driver";
import { saveTrackingStore } from "../save-tracking-store.js";

export type OpenkkBookFile = OpenkkBookFileState & {
  save: () => Promise<OpenkkBookFileSaveResult>;
};

export type OpenkkBookStorage = {
  status: OpenkkBookStorageStatus;
  retry: () => Promise<void>;
};

const BookFilesContext = createContext<OpenkkBookFiles | null>(null);

export function OpenkkBookFilesProvider(props: {
  bookFiles: OpenkkBookFiles | null;
  children: ReactNode;
}) {
  return (
    <BookFilesContext.Provider value={props.bookFiles}>
      {props.children}
    </BookFilesContext.Provider>
  );
}

const subscribeNothing = () => () => {};

export function useOpenkkBookFiles(): OpenkkBookFiles | null {
  return useContext(BookFilesContext);
}

export function useOpenkkBookFile(
  fiscalPeriod: OpenkkBookFileSubject | null,
): OpenkkBookFile | null {
  const bookFiles = useContext(BookFilesContext);
  const saveTracking = bookFiles?.saveTracking ?? null;
  const id = fiscalPeriod?.id ?? null;
  const name = fiscalPeriod?.name ?? null;
  const createdAt = fiscalPeriod?.createdAt ?? null;
  const archiveStatus = fiscalPeriod?.archiveStatus ?? null;
  const store = useMemo(() => {
    const subject =
      id == null || name == null || createdAt == null || archiveStatus == null
        ? null
        : { id, name, createdAt, archiveStatus };
    return saveTrackingStore(
      subject == null ? null : saveTracking,
      (tracking) => (subject == null ? null : tracking.getState(subject)),
      null,
    );
  }, [saveTracking, archiveStatus, createdAt, id, name]);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return useMemo(
    () =>
      bookFiles == null || id == null || state == null
        ? null
        : { ...state, save: () => bookFiles.save(id) },
    [bookFiles, id, state],
  );
}

export function useOpenkkBookStorage(): OpenkkBookStorage | null {
  const saveTracking = useContext(BookFilesContext)?.saveTracking ?? null;
  const store = useMemo(
    () =>
      saveTrackingStore(
        saveTracking,
        (tracking) => tracking.getStorageStatus(),
        null,
      ),
    [saveTracking],
  );
  const status = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return useMemo(
    () =>
      saveTracking == null || status == null
        ? null
        : {
            status,
            retry: () => saveTracking.retryStorage(),
          },
    [saveTracking, status],
  );
}

export type OpenkkLegacyDatabaseSaveAction = {
  isWaitingForAnotherTab: boolean;
  save: () => Promise<OpenkkLegacyDatabaseSaveResult>;
};

const neverWaiting = () => false;

export function useOpenkkLegacyDatabaseSave(): OpenkkLegacyDatabaseSaveAction | null {
  const saveTracking = useContext(BookFilesContext)?.saveTracking ?? null;
  const legacyDatabaseSave = saveTracking?.legacyDatabaseSave ?? null;
  const store = useMemo(
    () =>
      saveTracking == null || legacyDatabaseSave == null
        ? { subscribe: subscribeNothing, getSnapshot: neverWaiting }
        : {
            subscribe: (listener: () => void) =>
              saveTracking.subscribe(listener),
            getSnapshot: () => legacyDatabaseSave.isWaitingForAnotherTab(),
          },
    [saveTracking, legacyDatabaseSave],
  );
  const isWaitingForAnotherTab = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return useMemo(
    () =>
      legacyDatabaseSave == null
        ? null
        : { isWaitingForAnotherTab, save: () => legacyDatabaseSave.save() },
    [legacyDatabaseSave, isWaitingForAnotherTab],
  );
}

const NO_UNREADABLE_BOOKS: readonly OpenkkUnreadableBook[] = [];
const NO_FISCAL_PERIOD_IDS: readonly string[] = [];
const NO_LEGACY_UNMOVED_FISCAL_PERIODS: readonly OpenkkLegacyUnmovedFiscalPeriod[] =
  [];

function useSaveTrackingValue<Value>(
  read: (saveTracking: OpenkkBookSaveTracking) => Value,
  fallback: Value,
): Value {
  const saveTracking = useContext(BookFilesContext)?.saveTracking ?? null;
  const readRef = useRef(read);
  readRef.current = read;
  const store = useMemo(
    () =>
      saveTrackingStore(
        saveTracking,
        (tracking) => readRef.current(tracking),
        fallback,
      ),
    [saveTracking, fallback],
  );
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}

export function useOpenkkUnreadableBooks(): readonly OpenkkUnreadableBook[] {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getUnreadableBooks(),
    NO_UNREADABLE_BOOKS,
  );
}

export function useOpenkkFiscalPeriodIdsNotStored(): readonly string[] {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getFiscalPeriodIdsNotStored(),
    NO_FISCAL_PERIOD_IDS,
  );
}

export function useOpenkkLegacyUnmovedFiscalPeriods(): readonly OpenkkLegacyUnmovedFiscalPeriod[] {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getLegacyUnmovedFiscalPeriods(),
    NO_LEGACY_UNMOVED_FISCAL_PERIODS,
  );
}

const NO_LEGACY_SET_ASIDE_FISCAL_PERIODS: readonly OpenkkLegacySetAsideFiscalPeriod[] =
  [];

export function useOpenkkLegacySetAsideFiscalPeriods(): readonly OpenkkLegacySetAsideFiscalPeriod[] {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getLegacySetAsideFiscalPeriods(),
    NO_LEGACY_SET_ASIDE_FISCAL_PERIODS,
  );
}

const NO_LEGACY_MERGED_FISCAL_PERIODS: readonly OpenkkFiscalPeriodLabel[] = [];

export function useOpenkkLegacyMergedFiscalPeriods(): readonly OpenkkFiscalPeriodLabel[] {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getLegacyMergedFiscalPeriods(),
    NO_LEGACY_MERGED_FISCAL_PERIODS,
  );
}

export function useOpenkkLegacyBookChanges(): OpenkkLegacyBookChanges | null {
  return useSaveTrackingValue(
    (saveTracking) => saveTracking.getLegacyBookChanges(),
    null,
  );
}
