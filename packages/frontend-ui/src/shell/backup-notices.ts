import {
  bookFileProblemMessage,
  OpenkkBookFileError,
  type OpenkkBookFiles,
} from "@rubydogjp/openkk-driver";

import { debugAppError } from "../shared/app-error-text.js";
import type { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import type { NoticeResult } from "../shared/notices/notice-board.js";

export const BACKUP_LABEL = "バックアップ";
const BACKED_UP_MESSAGE = "バックアップしました";
export const BACKUP_FAILED_MESSAGE = "バックアップできませんでした";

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
      if (result === "saved") {
        input.showNotice({ tone: "success", message: BACKED_UP_MESSAGE });
      }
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
