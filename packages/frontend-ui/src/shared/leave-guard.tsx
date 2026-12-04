"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { useRouter } from "../routing/routing.js";
import {
  useConfirmDialog,
  type ConfirmDialogOptions,
} from "./confirm-dialog.js";

export const DISCARD_PAGE_INPUT_QUESTION: ConfirmDialogOptions = {
  tone: "danger",
  title: "入力の破棄",
  body: ["入力した内容は保存されません。"],
  confirmLabel: "破棄する",
};

const unsavedPageInputChecks = new Set<() => boolean>();
const unsavedWindowInputChecks = new Set<() => boolean>();

function anyUnsavedInput(checks: ReadonlySet<() => boolean>): boolean {
  return [...checks].some((hasUnsavedInput) => hasUnsavedInput());
}

export function hasUnsavedPageInput(): boolean {
  return anyUnsavedInput(unsavedPageInputChecks);
}

export function hasUnsavedInputInOpenWindows(): boolean {
  return anyUnsavedInput(unsavedWindowInputChecks);
}

let unsavedInputDiscardedBeforeReloading = false;

export function discardUnsavedInputBeforeReloading(): void {
  unsavedInputDiscardedBeforeReloading = true;
}

export function hasUnsavedInput(): boolean {
  return (
    !unsavedInputDiscardedBeforeReloading &&
    (hasUnsavedPageInput() || hasUnsavedInputInOpenWindows())
  );
}

function useUnsavedInputCheck(
  checks: Set<() => boolean>,
  hasUnsavedInput: () => boolean,
): void {
  const hasUnsavedInputRef = useRef(hasUnsavedInput);
  hasUnsavedInputRef.current = hasUnsavedInput;
  useEffect(() => {
    const check = () => hasUnsavedInputRef.current();
    checks.add(check);
    return () => {
      checks.delete(check);
    };
  }, [checks]);
}

export function useUnsavedPageInput(hasUnsavedInput: () => boolean): void {
  useUnsavedInputCheck(unsavedPageInputChecks, hasUnsavedInput);
}

export function useUnsavedWindowInput(hasUnsavedInput: () => boolean): void {
  useUnsavedInputCheck(unsavedWindowInputChecks, hasUnsavedInput);
}

export function useLeavePage(): {
  leavePage: (leave: () => void) => void;
  dialog: ReactNode;
} {
  const router = useRouter();
  const { confirm, dialog } = useConfirmDialog();
  const leavePage = (leave: () => void) => {
    if (!hasUnsavedPageInput()) {
      router.leaveBackStep(leave);
      return;
    }
    void confirm(DISCARD_PAGE_INPUT_QUESTION).then((confirmed) => {
      if (confirmed) router.leaveBackStep(leave);
    });
  };
  return { leavePage, dialog };
}
