import {
  openPeriodBooks,
  type PeriodBooks,
  type PeriodBooksOptions,
} from "@rubydogjp/openkk-db-shared/memory";

import { inAppBookStore, newInAppBookName } from "./in-app-book-store.js";

export function openInAppBooks(
  options: Pick<PeriodBooksOptions, "onFiscalPeriodRemoved" | "onSaveError">,
): Promise<PeriodBooks> {
  return openPeriodBooks({
    ...options,
    store: inAppBookStore,
    newBookName: newInAppBookName,
  });
}
