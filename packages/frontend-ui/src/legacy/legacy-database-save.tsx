"use client";

import { useMemo } from "react";

import { useOpenkkLegacyDatabaseSave } from "../bindings/index.js";
import {
  useOpenkkNotices,
  useOpenkkStandingNotice,
} from "../shared/notices/notices.js";

export const SAVE_LEGACY_DATABASE_LABEL = "前の版のデータを保存";
const LEGACY_DATABASE_SAVED_MESSAGE = "前の版のデータをファイルに保存しました";
const LEGACY_DATABASE_NOT_FOUND_MESSAGE =
  "前の版のデータが見つかりませんでした";
const LEGACY_DATABASE_WAITING_MESSAGE =
  "このアプリを開いている別のタブを閉じると、保存します";
const LEGACY_DATABASE_NOT_SAVED_MESSAGE =
  "前の版のデータをファイルに保存できませんでした";

export function useLegacyDatabaseSaveWaitingNotice(): void {
  const isWaiting =
    useOpenkkLegacyDatabaseSave()?.isWaitingForAnotherTab ?? false;
  useOpenkkStandingNotice(
    "legacy-database-save-waiting",
    isWaiting
      ? {
          tone: "warning",
          message: LEGACY_DATABASE_WAITING_MESSAGE,
          action: null,
          closable: false,
          onClose: null,
        }
      : null,
  );
}

export function useSaveLegacyDatabase(): (() => void) | null {
  const save = useOpenkkLegacyDatabaseSave()?.save ?? null;
  const notices = useOpenkkNotices();
  return useMemo(
    () =>
      save == null
        ? null
        : () => {
            save().then(
              (result) => {
                if (result === "already_saving") return;
                notices.show(
                  result === "saved"
                    ? {
                        tone: "success",
                        message: LEGACY_DATABASE_SAVED_MESSAGE,
                      }
                    : {
                        tone: "danger",
                        message: LEGACY_DATABASE_NOT_FOUND_MESSAGE,
                      },
                );
              },
              () =>
                notices.show({
                  tone: "danger",
                  message: LEGACY_DATABASE_NOT_SAVED_MESSAGE,
                }),
            );
          },
    [save, notices],
  );
}
