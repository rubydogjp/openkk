"use client";

import { useOpenkkRouting } from "../routing/routing.js";
import { cancelTheOpenConfirmDialog } from "./confirm-dialog.js";
import { useUnsavedWindowInput } from "./leave-guard.js";

export function useBackStep(
  onBack: () => void,
  hasUnsavedInput: () => boolean,
): void {
  useOpenkkRouting().useBackStep(() => {
    if (cancelTheOpenConfirmDialog()) return;
    onBack();
  });
  useUnsavedWindowInput(hasUnsavedInput);
}
