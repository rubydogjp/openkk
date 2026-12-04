"use client";

import type { OpenkkLegacyUnmovedFiscalPeriod } from "@rubydogjp/openkk-driver";

import { useOpenkkLegacyUnmovedFiscalPeriods } from "../bindings/index.js";

import {
  useLegacyNoticeUntilSeen,
  type LegacyNoticeUntilSeenPlace,
} from "./legacy-notice-until-seen.js";

const LEGACY_UNMOVED_NOTICE_SEEN_KEY =
  "openkk.legacy-unmoved-fiscal-periods-notice.seen";

export function legacyUnmovedFiscalPeriodKey(
  period: OpenkkLegacyUnmovedFiscalPeriod,
): string {
  return (
    period.fiscalPeriodId ??
    JSON.stringify([period.name, period.startDate, period.endDate])
  );
}

export function legacyUnmovedFiscalPeriodsSeenValue(
  periods: readonly OpenkkLegacyUnmovedFiscalPeriod[],
): string {
  return JSON.stringify(periods.map(legacyUnmovedFiscalPeriodKey));
}

function seenLegacyUnmovedFiscalPeriodKeys(
  seenValue: string | null,
): ReadonlySet<string> {
  if (seenValue == null) return new Set();
  try {
    const keys: unknown = JSON.parse(seenValue);
    return new Set(
      Array.isArray(keys)
        ? keys.filter((key): key is string => typeof key === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export function hasLegacyUnmovedFiscalPeriodNotSeen(
  periods: readonly OpenkkLegacyUnmovedFiscalPeriod[],
  seenValue: string | null,
): boolean {
  const seen = seenLegacyUnmovedFiscalPeriodKeys(seenValue);
  return periods.some(
    (period) => !seen.has(legacyUnmovedFiscalPeriodKey(period)),
  );
}

export function legacyUnmovedFiscalPeriodsMessage(count: number): string {
  return `前の版から移せなかった会計期間が ${count} 件あります`;
}

export function useLegacyUnmovedFiscalPeriods(): readonly OpenkkLegacyUnmovedFiscalPeriod[] {
  return useOpenkkLegacyUnmovedFiscalPeriods();
}

const LEGACY_UNMOVED_NOTICE_PLACE: LegacyNoticeUntilSeenPlace = {
  name: "legacy-unmoved-fiscal-periods",
  seenStorageKey: LEGACY_UNMOVED_NOTICE_SEEN_KEY,
};

export function useLegacyUnmovedFiscalPeriodsNotice(hasSession: boolean): void {
  const unmoved = useLegacyUnmovedFiscalPeriods();
  useLegacyNoticeUntilSeen(
    LEGACY_UNMOVED_NOTICE_PLACE,
    hasSession
      ? {
          tone: "warning",
          message: legacyUnmovedFiscalPeriodsMessage(unmoved.length),
          valueOnceSeen: legacyUnmovedFiscalPeriodsSeenValue(unmoved),
          isSeen: (seenValue) =>
            !hasLegacyUnmovedFiscalPeriodNotSeen(unmoved, seenValue),
        }
      : null,
  );
}
