"use client";

import {
  legacySetAsideJournal,
  type OpenkkLegacySetAsideFiscalPeriod,
  type OpenkkLegacySetAsideJournal,
} from "@rubydogjp/openkk-driver";

import {
  useBackend,
  useOpenkkBookFiles,
  useOpenkkLegacySetAsideFiscalPeriods,
  usePlatformAdapter,
} from "../bindings/index.js";
import {
  useOpenkkNotices,
  useOpenkkStandingNotice,
} from "../shared/notices/notices.js";
import { safeUserErrorMessage } from "../shared/safe-error-message.js";

const SAVE_CSV_LABEL = "CSV を保存";
export const SAVE_SET_ASIDE_CSV_LABEL = "外した仕訳の CSV を保存";
const SAVE_FAILED_MESSAGE = "CSV を保存できませんでした";
const CSV_MIME_TYPE = "text/csv;charset=utf-8";

export function legacySetAsideMessage(
  period: Pick<
    OpenkkLegacySetAsideFiscalPeriod,
    "name" | "entries" | "fixedAssetCount"
  >,
): string {
  const items = [
    ...(period.entries.length > 0 ? [`仕訳 ${period.entries.length} 件`] : []),
    ...(period.fixedAssetCount > 0
      ? [`固定資産 ${period.fixedAssetCount} 件`]
      : []),
  ];
  return `${period.name}の${items.join("と")}を前の版から移せませんでした`;
}

export function legacySetAsideSavedMessage(
  journal: Pick<
    OpenkkLegacySetAsideJournal,
    "fileName" | "entriesWithLineValuesCombined"
  >,
): string {
  const saved = `${journal.fileName} をダウンロードしました`;
  return journal.entriesWithLineValuesCombined === 0
    ? saved
    : `${saved}。取引先や区分が行ごとに違った仕訳 ${journal.entriesWithLineValuesCombined} 件は、1 つにそろえて書いています`;
}

export function legacySetAsideEntriesOf(
  setAside: readonly OpenkkLegacySetAsideFiscalPeriod[],
  fiscalPeriodId: string,
): OpenkkLegacySetAsideFiscalPeriod | null {
  return (
    setAside.find(
      (period) =>
        period.fiscalPeriodId === fiscalPeriodId && period.entries.length > 0,
    ) ?? null
  );
}

export function legacySetAsideWithOpenNotice(
  setAside: readonly OpenkkLegacySetAsideFiscalPeriod[],
): OpenkkLegacySetAsideFiscalPeriod | null {
  return setAside.find((period) => !period.noticeClosed) ?? null;
}

export function useSaveLegacySetAsideCsv(): (
  period: OpenkkLegacySetAsideFiscalPeriod,
) => Promise<void> {
  const backend = useBackend();
  const { files } = usePlatformAdapter();
  const notices = useOpenkkNotices();

  return async (period) => {
    try {
      const journal = await legacySetAsideJournal(backend, period);
      files.save(
        new TextEncoder().encode(journal.text),
        journal.fileName,
        CSV_MIME_TYPE,
      );
      notices.show({
        tone:
          journal.entriesWithLineValuesCombined === 0 ? "success" : "warning",
        message: legacySetAsideSavedMessage(journal),
      });
    } catch (error) {
      notices.show({
        tone: "danger",
        message: safeUserErrorMessage(error, SAVE_FAILED_MESSAGE),
      });
    }
  };
}

export function useLegacySetAsideNotice(hasSession: boolean): void {
  const setAside = useOpenkkLegacySetAsideFiscalPeriods();
  const bookFiles = useOpenkkBookFiles();
  const saveCsv = useSaveLegacySetAsideCsv();
  const first = legacySetAsideWithOpenNotice(setAside);

  useOpenkkStandingNotice(
    `legacy-set-aside-entries:${first?.fiscalPeriodId ?? ""}`,
    hasSession && first != null
      ? {
          tone: "warning",
          message: legacySetAsideMessage(first),
          action:
            first.entries.length === 0
              ? null
              : { label: SAVE_CSV_LABEL, run: () => void saveCsv(first) },
          closable: true,
          onClose: () =>
            bookFiles?.saveTracking?.closeLegacySetAsideNotice(
              first.fiscalPeriodId,
            ),
        }
      : null,
  );
}
