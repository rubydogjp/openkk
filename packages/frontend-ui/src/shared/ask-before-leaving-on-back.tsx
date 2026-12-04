"use client";

import { useRouter } from "../routing/routing.js";
import { useBackStep } from "./back-step.js";
import { useConfirmDialog } from "./confirm-dialog.js";
import { DISCARD_PAGE_INPUT_QUESTION } from "./leave-guard.js";

export function AskBeforeLeavingOnBack() {
  const router = useRouter();
  const { confirm, dialog } = useConfirmDialog();
  useBackStep(
    () => {
      void confirm(DISCARD_PAGE_INPUT_QUESTION).then((confirmed) => {
        if (confirmed) router.leaveBackStep(() => router.back());
      });
    },
    () => true,
  );
  return <>{dialog}</>;
}
