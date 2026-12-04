import type {
  OpenkkInAppBookExpectation,
  OpenkkInAppBookInFile,
  OpenkkInAppBooksPort,
} from "../../ports/index.js";
import {
  OpenkkBookFileError,
  type OpenkkBookImportItem,
} from "./book-files.js";

export const BLOCKED_IMPORT_PLAN_APPLIED =
  "apply() was called on an import plan that reviewBookImport blocks";

export function isBlockedImportItem(item: OpenkkBookImportItem): boolean {
  return item.case === "overlapping" || item.case === "held_by_newer_version";
}

export function expectationOf(
  period: OpenkkInAppBookInFile,
): OpenkkInAppBookExpectation {
  const { relation } = period;
  const replaces =
    relation.kind === "same_period" || relation.kind === "same_dates";
  return {
    fiscalPeriodId: period.fiscalPeriod.id,
    relation: relation.kind,
    existingFiscalPeriodId: replaces ? relation.existing.id : null,
    existingLastChangedAt: replaces ? relation.existingLastChangedAt : null,
  };
}

export function bookFileError(
  books: Pick<OpenkkInAppBooksPort, "problemOf">,
  error: unknown,
): unknown {
  const problem = books.problemOf(error);
  return problem == null ? error : new OpenkkBookFileError(problem);
}
