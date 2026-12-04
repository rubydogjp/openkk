"use client";

import { useLegacySetAsideNotice } from "../legacy/legacy-set-aside-entries.js";
import { namesInAMessage } from "../shared/names-in-a-message.js";
import { useLegacyDatabaseSaveWaitingNotice } from "../legacy/legacy-database-save.js";
import { useEffect, useState } from "react";

import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkBookFiles,
  useOpenkkBookStorage,
  useOpenkkEntries,
  useOpenkkFiscalPeriodIdsNotStored,
  usePlatformAdapter,
  type OpenkkBookFile,
  useOpenkkUnreadableBooks,
} from "../bindings/index.js";

import { useLegacyBookChangesNotice } from "../legacy/legacy-book-changes.js";
import { useLegacyMergedFiscalPeriodsNotice } from "../legacy/legacy-merged-fiscal-periods.js";
import { useLegacyUnmovedFiscalPeriodsNotice } from "../legacy/legacy-unmoved-fiscal-periods.js";
import { debugAppError } from "../shared/app-error-text.js";
import { useOpenkkStandingNotice } from "../shared/notices/notices.js";
import { safeUserErrorMessage } from "../shared/safe-error-message.js";

const BOOK_STORAGE_NOTICE_SEEN_KEY = "openkk.book-storage-notice.seen";

const SEEN_VALUE = "1";
const KEPT_IN_BROWSER_MESSAGE = "データはこのブラウザの中だけにあります";
const FISCAL_PERIOD_NAMES_SHOWN_IN_THE_STORAGE_NOTICE = 1;
const STORAGE_FAILED_MESSAGE =
  "ブラウザに保存できませんでした。閉じる前にバックアップしてください。";

export function storageFailedMessage(
  fiscalPeriodNames: readonly string[],
): string {
  if (fiscalPeriodNames.length === 0) return STORAGE_FAILED_MESSAGE;
  const subject = namesInAMessage(
    fiscalPeriodNames.map((name) => `「${name}」`),
    FISCAL_PERIOD_NAMES_SHOWN_IN_THE_STORAGE_NOTICE,
  );
  return `${subject}を${STORAGE_FAILED_MESSAGE}`;
}
const NEVER_SAVED_MESSAGE = "まだバックアップしていません";
const SAVE_OVERDUE_MESSAGE = "30 日以上バックアップしていません";
const LOAD_FAILED_MESSAGE = "データを読み込めませんでした";

function unreadableFiscalPeriodsMessage(count: number): string {
  return `読み込めない会計期間が ${count} 件あります`;
}

function useBookStorageNotices(): void {
  const storage = useOpenkkBookStorage();
  const appState = useOpenkkAppState();
  const notStoredIds = useOpenkkFiscalPeriodIdsNotStored();
  const notStoredNames = notStoredIds.flatMap((id) => {
    const period = appState.fiscalPeriods.find(
      (candidate) => candidate.id === id,
    );
    return period == null ? [] : [period.name];
  });
  useOpenkkStandingNotice(
    "book-storage-failed",
    storage?.status === "failed"
      ? {
          tone: "danger",
          message: storageFailedMessage(notStoredNames),
          action: {
            label: "もう一度",
            run: () => void storage.retry().catch(() => {}),
          },
          closable: false,
          onClose: null,
        }
      : null,
  );
  const unreadableCount = useOpenkkUnreadableBooks().filter(
    (book) => book.kind !== "olderCopy",
  ).length;
  useOpenkkStandingNotice(
    "book-unreadable",
    unreadableCount > 0
      ? {
          tone: "warning",
          message: unreadableFiscalPeriodsMessage(unreadableCount),
          action: null,
          closable: true,
          onClose: null,
        }
      : null,
  );
}

function useKeptInBrowserNotice(hasSession: boolean): void {
  const bookFiles = useOpenkkBookFiles();
  const { storage } = usePlatformAdapter();
  const [seen, setSeen] = useState(
    () => storage.getItem(BOOK_STORAGE_NOTICE_SEEN_KEY) === SEEN_VALUE,
  );
  useOpenkkStandingNotice(
    "book-kept-in-browser",
    hasSession && bookFiles?.saveTracking != null && !seen
      ? {
          tone: "warning",
          message: KEPT_IN_BROWSER_MESSAGE,
          action: null,
          closable: true,
          onClose: () => {
            storage.setItem(BOOK_STORAGE_NOTICE_SEEN_KEY, SEEN_VALUE);
            setSeen(true);
          },
        }
      : null,
  );
}

function useBookSaveReminder(
  bookFile: OpenkkBookFile | null,
  onSave: (() => void) | null,
): void {
  const fiscalPeriodId = useOpenkkAppState().currentFiscalPeriodId;
  useOpenkkStandingNotice(
    `book-save-reminder:${fiscalPeriodId ?? ""}`,
    bookFile?.reminderDue === true && onSave != null
      ? {
          tone: "warning",
          message:
            bookFile.lastSavedAt == null
              ? NEVER_SAVED_MESSAGE
              : SAVE_OVERDUE_MESSAGE,
          action: { label: "バックアップ", run: onSave },
          closable: true,
          onClose: null,
        }
      : null,
  );
}

function useDataLoadNotice(): void {
  const appState = useOpenkkAppState();
  const entries = useOpenkkEntries();
  const assist = useOpenkkAssist();
  const failedSources = [
    {
      error: appState.fiscalPeriodLoadError,
      reload: appState.reloadFiscalPeriods,
    },
    { error: entries.loadError, reload: entries.reload },
    { error: assist.loadError, reload: assist.reload },
  ].filter((source) => source.error != null);
  const firstError = failedSources[0]?.error ?? null;

  useEffect(() => {
    if (firstError != null) debugAppError(firstError);
  }, [firstError]);

  useOpenkkStandingNotice(
    "data-load-failed",
    firstError == null
      ? null
      : {
          tone: "danger",
          message: safeUserErrorMessage(firstError, LOAD_FAILED_MESSAGE),
          action: {
            label: "再読み込み",
            run: () => {
              for (const source of failedSources) source.reload();
            },
          },
          closable: false,
          onClose: null,
        },
  );
}

export function ShellNotices(props: {
  hasSession: boolean;
  bookFile: OpenkkBookFile | null;
  onSave: (() => void) | null;
}) {
  useKeptInBrowserNotice(props.hasSession);
  useLegacyUnmovedFiscalPeriodsNotice(props.hasSession);
  useLegacySetAsideNotice(props.hasSession);
  useLegacyMergedFiscalPeriodsNotice(props.hasSession);
  useLegacyDatabaseSaveWaitingNotice();
  useBookStorageNotices();
  useBookSaveReminder(props.bookFile, props.onSave);
  useDataLoadNotice();
  return useLegacyBookChangesNotice(props.hasSession);
}
