"use client";

import type { OpenkkFiscalPeriodLabel } from "@rubydogjp/openkk-driver";

import { useOpenkkLegacyMergedFiscalPeriods } from "../bindings/index.js";

import {
  useLegacyNoticeUntilSeen,
  type LegacyNoticeUntilSeenPlace,
} from "./legacy-notice-until-seen.js";

const LEGACY_MERGED_NOTICE_SEEN_KEY =
  "openkk.legacy-merged-fiscal-periods-notice.seen";

export function legacyMergedFiscalPeriodsMessage(
  mergedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[],
): string {
  const copiesByPeriod = new Map<
    string,
    { label: OpenkkFiscalPeriodLabel; mergedCopies: number }
  >();
  for (const period of mergedFiscalPeriods) {
    const key = JSON.stringify([period.name, period.startDate, period.endDate]);
    copiesByPeriod.set(key, {
      label: period,
      mergedCopies: (copiesByPeriod.get(key)?.mergedCopies ?? 0) + 1,
    });
  }
  const periods = [...copiesByPeriod.values()];
  const [only] = periods;
  if (periods.length === 1 && only != null && only.label.name != null) {
    return `前の版で「${only.label.name}」が ${only.mergedCopies + 1} つあったので、1 つにまとめました`;
  }
  const copies = periods.every((period) => period.mergedCopies === 1)
    ? "2 つ"
    : "2 つ以上";
  return `前の版で同じ会計期間が ${copies}あったものを、${periods.length} 件まとめました`;
}

export function legacyMergedFiscalPeriodsSeenValue(
  mergedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[],
): string {
  return JSON.stringify(
    mergedFiscalPeriods.map((period) => [
      period.name,
      period.startDate,
      period.endDate,
    ]),
  );
}

const LEGACY_MERGED_NOTICE_PLACE: LegacyNoticeUntilSeenPlace = {
  name: "legacy-merged-fiscal-periods",
  seenStorageKey: LEGACY_MERGED_NOTICE_SEEN_KEY,
};

export function useLegacyMergedFiscalPeriodsNotice(hasSession: boolean): void {
  const mergedFiscalPeriods = useOpenkkLegacyMergedFiscalPeriods();
  const valueOnceSeen = legacyMergedFiscalPeriodsSeenValue(mergedFiscalPeriods);
  useLegacyNoticeUntilSeen(
    LEGACY_MERGED_NOTICE_PLACE,
    hasSession && mergedFiscalPeriods.length > 0
      ? {
          tone: "success",
          message: legacyMergedFiscalPeriodsMessage(mergedFiscalPeriods),
          valueOnceSeen,
          isSeen: (seenValue) => seenValue === valueOnceSeen,
        }
      : null,
  );
}
