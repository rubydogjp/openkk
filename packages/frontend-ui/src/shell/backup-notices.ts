import {
  bookFileProblemMessage,
  OpenkkBookFileError,
  type OpenkkBookFileSaveResult,
  type OpenkkBookFiles,
} from "@rubydogjp/openkk-driver";

import { debugAppError } from "../shared/app-error-text.js";
import type { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import type { NoticeResult } from "../shared/notices/notice-board.js";

export const BACKUP_LABEL = "バックアップ";
const BACKED_UP_MESSAGE = "バックアップしました";
const BACKUP_DOWNLOADED_MESSAGE =
  "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください";
export const BACKUP_FAILED_MESSAGE = "バックアップできませんでした";

export function backupResultMessage(
  result: OpenkkBookFileSaveResult,
): string | null {
  if (result === "saved") return BACKED_UP_MESSAGE;
  if (result === "downloaded") return BACKUP_DOWNLOADED_MESSAGE;
  return null;
}

export function backupFailureReason(error: unknown): string | null {
  return error instanceof OpenkkBookFileError
    ? bookFileProblemMessage(error)
    : null;
}

export function backUpTellingTheResult(input: {
  bookFiles: OpenkkBookFiles;
  fiscalPeriodId: string;
  lock: ExclusiveActionLock;
  showNotice: (notice: NoticeResult) => void;
}): void {
  const release = input.lock.tryAcquire();
  if (release == null) return;
  void input.bookFiles
    .save(input.fiscalPeriodId)
    .then((result) => {
      const message = backupResultMessage(result);
      if (message != null) input.showNotice({ tone: "success", message });
    })
    .catch((error: unknown) => {
      debugAppError(error);
      input.showNotice({
        tone: "danger",
        message: backupFailureReason(error) ?? BACKUP_FAILED_MESSAGE,
      });
    })
    .finally(release);
}
