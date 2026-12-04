import type { FiscalPeriodArchiveStatus } from "../shared/models.js";

export const LEGACY_PURGED_PERIOD_LABEL = "データ削除済み";
export const LEGACY_PURGED_PERIOD_MESSAGE =
  "この会計期間のデータは、ここには残っていません";

export type LegacyFiscalPeriodArchiveStatus = "active" | "archived" | "purged";

export function readLegacyFiscalPeriodArchiveStatus(
  stored: LegacyFiscalPeriodArchiveStatus,
): FiscalPeriodArchiveStatus {
  return stored === "purged" ? "purged" : "active";
}
