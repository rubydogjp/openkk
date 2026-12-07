import type { OpenkkInAppBookInFile } from "../../ports/index.js";
import type { OpenkkBookImportCase } from "./book-files.js";

export function bookImportCase(
  period: Pick<
    OpenkkInAppBookInFile,
    "lastChangedAt" | "relation" | "holdsTheSameRecordsAsTheApp"
  >,
  savedLastChangedAt: number | null,
): OpenkkBookImportCase {
  const { relation } = period;
  if (relation.kind === "unreadable_book") {
    return relation.replaceable
      ? "replaces_unreadable_book"
      : "held_by_newer_version";
  }
  if (relation.kind === "overlapping_unreadable_book") return "overlapping";
  if (relation.kind !== "same_period") return relation.kind;
  if (period.holdsTheSameRecordsAsTheApp) return "same";
  const inFile = period.lastChangedAt;
  const inApp = relation.existingLastChangedAt;
  if (inFile === inApp) return "changed_both";
  const changedInApp =
    savedLastChangedAt == null || inApp !== savedLastChangedAt;
  const changedOutside =
    inFile != null && inFile > (savedLastChangedAt ?? inApp);
  if (!changedOutside) {
    return changedInApp ? "replaces_app_changes" : "file_is_older";
  }
  return changedInApp ? "changed_both" : "changed_outside";
}
