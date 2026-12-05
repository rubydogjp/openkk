"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AppError,
  assertEntryImportSize,
  buildFiscalPeriodJournalFilename,
  buildJournalTableEntryRows,
  buildJournalTableRowsOfEntry,
  formatJournalExport,
  hasJournalTableChanges,
  planJournalImport,
  buildVirtualEntryRows,
  buildPeriodLockMessage,
  compareYearMonth,
  countEntriesLikeStoredOnes,
  entriesToTakeIn,
  unknownCategoryValues,
  formatYearMonthKey,
  parseYearMonth,
  type JournalTableChanges,
  type JournalTableProblem,
  type YearMonth,
} from "@rubydogjp/openkk-driver";
import {
  usePlatformAdapter,
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkEntries,
  useOpenkkConfig,
  useOpenkkToday,
} from "../../bindings/index.js";
import {
  type EntryDraft,
  type EntryMasterAccountOption,
} from "@rubydogjp/openkk-driver";
import {
  EntriesScreen,
  EntryReadOnlyDrawer,
  VirtualEntryDrawer,
  type EntryFileKind,
} from "../../entries/entries-ui.js";
import {
  ENTRIES_PATH,
  ENTRIES_SHEET_VIEW,
  ENTRIES_VIEW_PARAM,
  showsEntriesSheet,
} from "../../entries/entries-view.js";
import {
  JournalSheetScreen,
  type JournalSheetRow,
} from "../../entries/journal-sheet-screen.js";
import { EntryEditDrawer } from "../../entries/entry-edit-drawer.js";
import { ImportProblemsDialog } from "../../entries/import-problems-dialog.js";
import { entryRecordToDraft } from "../../entries/entry-edit-model.js";
import { useConfirmDialog } from "../../shared/confirm-dialog.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import { useOpenkkNotices } from "../../shared/notices/notices.js";
import { pathWithSearchParams } from "../../shared/pathname.js";
import {
  ShellBookSaveCompact,
  useShellBookSave,
} from "../../shell/book-save-button.js";
import { useRouter, useSearchParams } from "../../routing/routing.js";
import { entriesNotReadyForFileNotice } from "../../entries/entry-file-readiness.js";
import { newEntryDefaultDate } from "../../entries/new-entry-date.js";
import { unknownCategoryMessages } from "../../entries/unknown-category-messages.js";
import { readOnlyPeriodNotice } from "../../shared/read-only-period-notice.js";

const SAME_AS_STORED_MESSAGE = "今の仕訳と同じです";
const REMOVES_ENTRIES_NOT_IN_FILE_MESSAGE = "ファイルにない仕訳は消えます。";
const OVERWRITE_PRIORITY_MESSAGE =
  "ファイルを優先して、この期間の仕訳を上書きします。";
const KEEPS_CURRENT_ENTRIES_MESSAGE = "今ある仕訳はそのまま残ります。";

function addEntriesTitle(count: number): string {
  return `${count} 件を追加`;
}

function possibleDuplicatesMessage(count: number): string {
  return `重複の可能性があります (${count} 件)。無視して追加しますか？`;
}

function changeCountsMessage(changes: JournalTableChanges): string {
  return `追加 ${changes.added.length} 件・変更 ${changes.changed.length} 件・削除 ${changes.removed.length} 件 (そのまま ${changes.unchangedCount} 件)`;
}

function overwrittenMessage(changes: JournalTableChanges): string {
  return `上書きしました。${changeCountsMessage(changes)}`;
}

function importedMessage(imported: number, skipped: number): string {
  return skipped === 0
    ? `取り込みました (${imported} 件)`
    : `取り込みました (${imported} 件。同じ仕訳 ${skipped} 件は飛ばしました)`;
}

export function EntriesPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const appState = useOpenkkAppState();
  const files = usePlatformAdapter().files;
  const openkkConfig = useOpenkkConfig();
  const today = useOpenkkToday();
  const entriesState = useOpenkkEntries();
  const assistState = useOpenkkAssist();
  const editingLocked = openkkConfig.editingPolicy.locked;
  const currentFiscalPeriod = appState.currentFiscalPeriod;
  const fiscalPeriodId = appState.currentFiscalPeriodId;
  const [displayedMonth, setDisplayedMonth] = useState<YearMonth>(() =>
    clampMonthToPeriod(
      {
        year: today.getFullYear(),
        month: today.getMonth() + 1,
      },
      currentFiscalPeriod?.startDate ?? null,
      currentFiscalPeriod?.endDate ?? null,
    ),
  );
  const notices = useOpenkkNotices();
  const [newEntryDraft, setNewEntryDraft] = useState<EntryDraft | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importProblems, setImportProblems] = useState<{
    problems: JournalTableProblem[];
    problemCount: number;
  } | null>(null);
  const { confirm: confirmOverwrite, dialog: overwriteDialog } =
    useConfirmDialog();
  const showsSheet = showsEntriesSheet(ENTRIES_PATH, searchParams);
  const bookSave = useShellBookSave(showsSheet ? currentFiscalPeriod : null);
  const importLock = useRef(new ExclusiveActionLock());
  const selectedFiscalPeriodId = useRef(fiscalPeriodId);
  selectedFiscalPeriodId.current = fiscalPeriodId;

  useEffect(() => {
    const monthParam = searchParams.get("month");
    const fromParam = parseMonthParam(monthParam);
    const baseMonth = fromParam ?? {
      year: today.getFullYear(),
      month: today.getMonth() + 1,
    };
    setDisplayedMonth(
      clampMonthToPeriod(
        baseMonth,
        currentFiscalPeriod?.startDate ?? null,
        currentFiscalPeriod?.endDate ?? null,
      ),
    );
  }, [
    currentFiscalPeriod?.endDate,
    currentFiscalPeriod?.id,
    currentFiscalPeriod?.startDate,
    searchParams,
    today,
  ]);

  useEffect(() => {
    setNewEntryDraft(null);
    setImportProblems(null);
  }, [fiscalPeriodId]);

  const periodStartMonth = currentFiscalPeriod
    ? parseYearMonth(currentFiscalPeriod.startDate)
    : null;
  const periodEndMonth = currentFiscalPeriod
    ? parseYearMonth(currentFiscalPeriod.endDate)
    : null;
  const canGoPrevious =
    periodStartMonth == null ||
    compareYearMonth(displayedMonth, periodStartMonth) > 0;
  const canGoNext =
    periodEndMonth == null ||
    compareYearMonth(displayedMonth, periodEndMonth) < 0;
  const yearMonth = formatYearMonthKey(displayedMonth);
  const lockedMessage = buildPeriodLockMessage(
    currentFiscalPeriod,
    "仕訳を記録できます",
  );
  const isReadOnlyPeriod =
    currentFiscalPeriod?.phase === "post_closing" ||
    currentFiscalPeriod?.phase === "pre_closing";
  const readOnlyNotice = readOnlyPeriodNotice(
    currentFiscalPeriod?.phase ?? null,
    openkkConfig.editingPolicy,
  );
  const screenLockedMessage = isReadOnlyPeriod ? null : lockedMessage;
  const importLockedMessage = buildPeriodLockMessage(
    currentFiscalPeriod,
    "仕訳を取り込めます",
  );
  const canImport =
    fiscalPeriodId != null && importLockedMessage == null && !editingLocked;
  const rows =
    fiscalPeriodId == null
      ? []
      : entriesState.listMonthRows(fiscalPeriodId, yearMonth);
  const fullPeriodEntries =
    fiscalPeriodId == null
      ? []
      : entriesState.listFiscalPeriodEntries(fiscalPeriodId);
  const entriesNotReadyNotice =
    fiscalPeriodId == null
      ? null
      : entriesNotReadyForFileNotice({
          loadFailed: entriesState.loadError != null,
          loaded: entriesState.isFiscalPeriodLoaded(fiscalPeriodId),
        });
  const recordsLoading =
    fiscalPeriodId != null &&
    entriesState.loadError == null &&
    assistState.loadError == null &&
    (!entriesState.isFiscalPeriodLoaded(fiscalPeriodId) ||
      !assistState.areFixedAssetsLoaded(fiscalPeriodId));
  const currentFiscalPeriodPhase = currentFiscalPeriod?.phase ?? null;
  const currentMasterSetId = currentFiscalPeriod?.masterSetId ?? null;
  const virtualRows = useMemo(
    () =>
      fiscalPeriodId == null ||
      currentFiscalPeriodPhase == null ||
      currentMasterSetId == null
        ? []
        : buildVirtualEntryRows({
            fiscalPeriodId,
            masterSetId: currentMasterSetId,
            phase: currentFiscalPeriodPhase,
            periodStartDate: currentFiscalPeriod?.startDate ?? null,
            periodEndDate: currentFiscalPeriod?.endDate ?? null,
            entries: fullPeriodEntries,
            assets: assistState.listFixedAssets(fiscalPeriodId),
            carryovers: assistState.listOpeningCarryovers(fiscalPeriodId),
            yearMonth,
          }),
    [
      assistState,
      currentFiscalPeriodPhase,
      currentMasterSetId,
      currentFiscalPeriod?.startDate,
      currentFiscalPeriod?.endDate,
      fiscalPeriodId,
      fullPeriodEntries,
      yearMonth,
    ],
  );
  const tableRows = useMemo(
    () =>
      [...rows, ...virtualRows].sort((left, right) => {
        const dateCompare = left.date.localeCompare(right.date);
        if (dateCompare !== 0) return dateCompare;
        if (left.virtual != null && right.virtual == null) return 1;
        if (left.virtual == null && right.virtual != null) return -1;
        return 0;
      }),
    [rows, virtualRows],
  );
  const drawerEntryId = searchParams.get("entry");
  const drawerVirtualEntryId = searchParams.get("virtualEntry");
  const candidateDrawerEntry =
    drawerEntryId == null ? null : entriesState.getEntry(drawerEntryId);
  const drawerEntry =
    candidateDrawerEntry?.fiscalPeriodId === fiscalPeriodId
      ? candidateDrawerEntry
      : null;
  const drawerVirtualRows =
    drawerVirtualEntryId == null
      ? []
      : tableRows.filter((row) => row.virtual?.id === drawerVirtualEntryId);
  const drawerVirtualEntry = drawerVirtualRows[0] ?? null;
  const entriesTableRef = useRef<HTMLDivElement>(null);
  const journalSheetRef = useRef<HTMLTableElement>(null);
  const [tableFocusPending, setTableFocusPending] = useState(false);
  useEffect(() => {
    if (!tableFocusPending || drawerEntry != null) return;
    (entriesTableRef.current ?? journalSheetRef.current)?.focus();
    setTableFocusPending(false);
  }, [tableFocusPending, drawerEntry]);

  const navigateWithMonth = useCallback(
    (month: YearMonth) => {
      const nextMonth = clampMonthToPeriod(
        month,
        currentFiscalPeriod?.startDate ?? null,
        currentFiscalPeriod?.endDate ?? null,
      );
      setDisplayedMonth(nextMonth);
      setNewEntryDraft(null);
      const next = new URLSearchParams(searchParams.toString());
      next.set("month", formatYearMonthKey(nextMonth));
      next.delete("entry");
      next.delete("virtualEntry");
      router.replaceKeepingScroll(pathWithSearchParams(ENTRIES_PATH, next));
    },
    [
      currentFiscalPeriod?.endDate,
      currentFiscalPeriod?.startDate,
      router,
      searchParams,
    ],
  );

  const navigateWithDrawerParam = useCallback(
    (key: "entry" | "virtualEntry", id: string | null) => {
      const next = new URLSearchParams(searchParams.toString());
      next.set("month", yearMonth);
      next.delete("entry");
      next.delete("virtualEntry");
      if (id != null) next.set(key, id);
      router.replaceKeepingScroll(pathWithSearchParams(ENTRIES_PATH, next));
    },
    [router, searchParams, yearMonth],
  );

  const openDrawer = useCallback(
    (entryId: string) => {
      setNewEntryDraft(null);
      navigateWithDrawerParam("entry", entryId);
    },
    [navigateWithDrawerParam],
  );
  const closeDrawer = useCallback(
    () => router.leaveBackStep(() => navigateWithDrawerParam("entry", null)),
    [navigateWithDrawerParam, router],
  );
  const closeVirtualDrawer = useCallback(
    () =>
      router.leaveBackStep(() => navigateWithDrawerParam("virtualEntry", null)),
    [navigateWithDrawerParam, router],
  );
  const closeNewEntryDrawer = useCallback(() => {
    setNewEntryDraft(null);
  }, []);
  const navigateToEntryDateMonth = useCallback(
    (dateText: string) => {
      const entryMonth = parseYearMonth(dateText);
      if (compareYearMonth(entryMonth, displayedMonth) === 0) {
        return false;
      }
      navigateWithMonth(entryMonth);
      return true;
    },
    [displayedMonth, navigateWithMonth],
  );

  const handleImportFile = async (kind: EntryFileKind, file: File) => {
    if (fiscalPeriodId == null || currentFiscalPeriod == null) {
      notices.show({ tone: "danger", message: "期間が未選択です" });
      return;
    }
    if (!canImport) {
      notices.show({
        tone: "danger",
        message:
          importLockedMessage?.description ??
          openkkConfig.editingPolicy.lockedNotice,
      });
      return;
    }
    if (entriesNotReadyNotice != null) {
      notices.show(entriesNotReadyNotice);
      return;
    }
    const release = importLock.current.tryAcquire();
    if (release == null) return;
    setIsImporting(true);
    try {
      assertEntryImportSize(file.size);
      const plan = planJournalImport({
        fileKind: kind,
        bytes: new Uint8Array(await file.arrayBuffer()),
        fiscalPeriod: {
          id: fiscalPeriodId,
          startDate: currentFiscalPeriod.startDate,
          endDate: currentFiscalPeriod.endDate,
        },
        currentEntries: fullPeriodEntries,
        master: entriesState.journalTableMaster,
      });
      if (plan.kind === "problems") {
        setImportProblems({
          problems: plan.problems,
          problemCount: plan.problemCount,
        });
        return;
      }
      if (plan.kind === "replace") {
        const { changes } = plan;
        if (!hasJournalTableChanges(changes)) {
          notices.show({ tone: "success", message: SAME_AS_STORED_MESSAGE });
          return;
        }
        const confirmed = await confirmOverwrite({
          tone: "danger",
          title: "CSV での上書き",
          body: [
            OVERWRITE_PRIORITY_MESSAGE,
            changeCountsMessage(changes),
            ...(changes.removed.length > 0
              ? [REMOVES_ENTRIES_NOT_IN_FILE_MESSAGE]
              : []),
            ...unknownCategoryMessages(
              unknownCategoryValues(
                [
                  ...changes.added,
                  ...changes.changed.map((change) => change.next),
                ],
                fullPeriodEntries,
                entriesState.journalTableMaster,
              ),
            ),
          ],
          confirmLabel: "上書きする",
        });
        if (!confirmed || selectedFiscalPeriodId.current !== fiscalPeriodId) {
          return;
        }
        await overwriteWithCsv(fiscalPeriodId, changes);
        return;
      }
      const toTakeIn = entriesToTakeIn(plan.entries, fullPeriodEntries);
      const likeStoredOnes = countEntriesLikeStoredOnes(
        plan.entries,
        fullPeriodEntries,
      );
      const unknownCategories = unknownCategoryMessages(
        unknownCategoryValues(
          toTakeIn,
          fullPeriodEntries,
          entriesState.journalTableMaster,
        ),
      );
      if (
        plan.kind === "add" ||
        likeStoredOnes > 0 ||
        unknownCategories.length > 0
      ) {
        const confirmed = await confirmOverwrite({
          tone: "success",
          title: addEntriesTitle(toTakeIn.length),
          body: [
            KEEPS_CURRENT_ENTRIES_MESSAGE,
            ...(likeStoredOnes > 0
              ? [possibleDuplicatesMessage(likeStoredOnes)]
              : []),
            ...unknownCategories,
          ],
          confirmLabel: "追加",
        });
        if (!confirmed || selectedFiscalPeriodId.current !== fiscalPeriodId) {
          return;
        }
      }
      const importedEntries = plan.entries;
      const legacyCsv = plan.kind === "append" && plan.fromLegacyCsv;
      if (selectedFiscalPeriodId.current !== fiscalPeriodId) {
        throw new AppError({
          messageForDeveloper: "entries: fiscal period changed during import",
          messageForUser:
            "取り込み中に会計期間が切り替わったため、データは保存しませんでした",
          originalMessage: null,
          statusCode: null,
          code: null,
        });
      }
      const result = await entriesState.mergeFiscalPeriodEntries(
        fiscalPeriodId,
        importedEntries,
      );
      if (selectedFiscalPeriodId.current !== fiscalPeriodId) return;
      notices.show({
        tone: "success",
        message: `${legacyCsv ? "以前の形式の CSV なので、追加だけで" : ""}${importedMessage(result.imported, result.skipped)}`,
      });
    } catch (error) {
      notices.show({
        tone: "danger",
        message: AppError.from(error, {
          fallbackUserMessage: "取り込みに失敗しました",
          fallbackDeveloperMessage: "entries: import file failed",
          statusCode: null,
        }).messageForUser,
      });
    } finally {
      setIsImporting(false);
      release();
    }
  };

  const overwriteWithCsv = async (
    targetFiscalPeriodId: string,
    changes: JournalTableChanges,
  ) => {
    try {
      await entriesState.applyJournalTableChanges(
        targetFiscalPeriodId,
        changes,
      );
      notices.show({ tone: "success", message: overwrittenMessage(changes) });
    } catch (error) {
      notices.show({
        tone: "danger",
        message: AppError.from(error, {
          fallbackUserMessage:
            "CSV での上書きができたか確かめられませんでした。今の仕訳を確かめてから、もう一度取り込んでください。",
          fallbackDeveloperMessage: "entries: apply journal table failed",
          statusCode: null,
        }).messageForUser,
      });
    }
  };

  const handleExport = (kind: EntryFileKind) => {
    if (currentFiscalPeriod == null) {
      notices.show({ tone: "danger", message: "期間が未選択です" });
      return;
    }
    if (entriesNotReadyNotice != null) {
      notices.show(entriesNotReadyNotice);
      return;
    }
    const data = formatJournalExport(
      kind,
      fullPeriodEntries,
      entriesState.journalTableMaster,
    );
    const filename = buildFiscalPeriodJournalFilename(
      currentFiscalPeriod,
      kind,
    );
    files.save(
      new TextEncoder().encode(data),
      filename,
      kind === "json"
        ? "application/json;charset=utf-8"
        : "text/csv;charset=utf-8",
    );
    notices.show({
      tone: "success",
      message: `${filename} をダウンロードしました`,
    });
  };

  const switchView = (sheet: boolean) => {
    const params = new URLSearchParams(searchParams.toString());
    if (sheet) params.set(ENTRIES_VIEW_PARAM, ENTRIES_SHEET_VIEW);
    else params.delete(ENTRIES_VIEW_PARAM);
    params.delete("entry");
    params.delete("virtualEntry");
    setNewEntryDraft(null);
    setImportProblems(null);
    router.replaceKeepingScroll(pathWithSearchParams(ENTRIES_PATH, params));
  };

  const journalTableMaster = entriesState.journalTableMaster;
  const journalSheetRows = useMemo(
    (): JournalSheetRow[] =>
      !showsSheet
        ? []
        : buildJournalTableEntryRows(fullPeriodEntries, journalTableMaster).map(
            ({ entryId, row }) => ({ ...row, entryKey: entryId }),
          ),
    [showsSheet, fullPeriodEntries, journalTableMaster],
  );

  return (
    <>
      {showsSheet ? (
        <JournalSheetScreen
          fiscalPeriodName={currentFiscalPeriod?.name ?? ""}
          saveControl={
            bookSave == null ? null : (
              <ShellBookSaveCompact bookSave={bookSave} />
            )
          }
          rows={journalSheetRows}
          onBack={() => switchView(false)}
          tableRef={journalSheetRef}
          lockedMessage={screenLockedMessage}
          onImportFile={canImport && !isImporting ? handleImportFile : null}
          onExport={fiscalPeriodId != null ? handleExport : null}
          onOpenRow={
            screenLockedMessage == null
              ? (row) => openDrawer(row.entryKey)
              : null
          }
        />
      ) : (
        <EntriesScreen
          onOpenSheet={() => switchView(true)}
          tableRef={entriesTableRef}
          monthLabel={`${displayedMonth.year}年${displayedMonth.month}月`}
          rows={tableRows}
          loading={recordsLoading}
          canGoPrevious={canGoPrevious}
          canGoNext={canGoNext}
          onPrevious={() => navigateWithMonth(shiftMonth(displayedMonth, -1))}
          onNext={() => navigateWithMonth(shiftMonth(displayedMonth, 1))}
          lockedMessage={screenLockedMessage}
          readOnly={isReadOnlyPeriod || editingLocked}
          readOnlyLabel={isReadOnlyPeriod ? "記録終了" : "追加"}
          activeRecordId={
            !isReadOnlyPeriod && !editingLocked && drawerEntry != null
              ? drawerEntry.id
              : null
          }
          onAddEntry={
            lockedMessage == null && !isReadOnlyPeriod && !editingLocked
              ? () => {
                  if (fiscalPeriodId == null) return;
                  navigateWithDrawerParam("entry", null);
                  setNewEntryDraft(
                    buildNewEntryDraft(
                      newEntryDefaultDate({
                        today,
                        displayedMonth,
                        periodStartDate: currentFiscalPeriod?.startDate ?? null,
                        periodEndDate: currentFiscalPeriod?.endDate ?? null,
                      }),
                      entriesState.accountOptions,
                    ),
                  );
                }
              : null
          }
          onOpenEntry={
            screenLockedMessage == null
              ? (row) => {
                  if (row.virtual != null) {
                    setNewEntryDraft(null);
                    navigateWithDrawerParam("virtualEntry", row.virtual.id);
                    return;
                  }
                  openDrawer(row.recordId);
                }
              : null
          }
        />
      )}
      {fiscalPeriodId != null &&
      drawerEntry != null &&
      newEntryDraft == null &&
      screenLockedMessage == null &&
      !isReadOnlyPeriod &&
      !editingLocked ? (
        <EntryEditDrawer
          key={`edit:${drawerEntry.id}`}
          entry={entryRecordToDraft(drawerEntry)}
          minDate={currentFiscalPeriod?.startDate ?? null}
          maxDate={currentFiscalPeriod?.endDate ?? null}
          accountOptions={entriesState.accountOptions}
          taxCategoryOptions={entriesState.taxCategoryOptions}
          businessCategoryOptions={entriesState.businessCategoryOptions}
          suggestions={entriesState.listSuggestions(fiscalPeriodId)}
          onClose={closeDrawer}
          onSave={async (draft) => {
            const ok = await entriesState.saveEntry(drawerEntry.id, draft);
            if (ok) {
              router.leaveBackStep(() => {
                if (!navigateToEntryDateMonth(draft.date)) closeDrawer();
              });
            } else {
              throw new AppError({
                messageForDeveloper: "saveEntry returned false",
                messageForUser: "仕訳の保存に失敗しました",
                originalMessage: null,
                statusCode: null,
                code: null,
              });
            }
          }}
          onDelete={async () => {
            const ok = await entriesState.deleteEntry(drawerEntry.id);
            if (ok) {
              setTableFocusPending(true);
              closeDrawer();
            } else {
              throw new AppError({
                messageForDeveloper: "deleteEntry returned false",
                messageForUser: "仕訳の削除に失敗しました",
                originalMessage: null,
                statusCode: null,
                code: null,
              });
            }
          }}
          mode="edit"
        />
      ) : null}
      {fiscalPeriodId != null &&
      newEntryDraft != null &&
      lockedMessage == null &&
      !isReadOnlyPeriod &&
      !editingLocked ? (
        <EntryEditDrawer
          key="create"
          mode="create"
          entry={newEntryDraft}
          minDate={currentFiscalPeriod?.startDate ?? null}
          maxDate={currentFiscalPeriod?.endDate ?? null}
          accountOptions={entriesState.accountOptions}
          taxCategoryOptions={entriesState.taxCategoryOptions}
          businessCategoryOptions={entriesState.businessCategoryOptions}
          suggestions={entriesState.listSuggestions(fiscalPeriodId)}
          onClose={closeNewEntryDrawer}
          onSave={async (draft) => {
            await entriesState.createEntryFromDraft(fiscalPeriodId, draft);
            router.leaveBackStep(() => {
              if (!navigateToEntryDateMonth(draft.date)) closeNewEntryDrawer();
            });
          }}
          onDelete={null}
        />
      ) : null}
      {drawerEntry != null &&
      newEntryDraft == null &&
      screenLockedMessage == null &&
      (isReadOnlyPeriod || editingLocked) ? (
        <EntryReadOnlyDrawer
          key={`view:${drawerEntry.id}`}
          lines={buildJournalTableRowsOfEntry(
            drawerEntry,
            entriesState.journalTableMaster,
          )}
          notice={readOnlyNotice}
          onClose={closeDrawer}
        />
      ) : null}
      {drawerVirtualEntry != null && screenLockedMessage == null ? (
        <VirtualEntryDrawer
          row={drawerVirtualEntry}
          rows={drawerVirtualRows}
          onClose={closeVirtualDrawer}
          onOpenAssist={(href) => router.leaveBackStep(() => router.push(href))}
        />
      ) : null}
      {overwriteDialog}
      {importProblems != null ? (
        <ImportProblemsDialog
          problems={importProblems.problems}
          problemCount={importProblems.problemCount}
          onClose={() => setImportProblems(null)}
        />
      ) : null}
    </>
  );
}

function clampMonthToPeriod(
  month: YearMonth,
  startDate: string | null,
  endDate: string | null,
): YearMonth {
  const startMonth = startDate == null ? null : parseYearMonth(startDate);
  const endMonth = endDate == null ? null : parseYearMonth(endDate);

  if (startMonth != null && compareYearMonth(month, startMonth) < 0) {
    return startMonth;
  }
  if (endMonth != null && compareYearMonth(month, endMonth) > 0) {
    return endMonth;
  }
  return month;
}

function shiftMonth(month: YearMonth, offset: number): YearMonth {
  const nextDate = new Date(month.year, month.month - 1 + offset, 1);
  return {
    year: nextDate.getFullYear(),
    month: nextDate.getMonth() + 1,
  };
}

function buildNewEntryDraft(
  defaultDate: string,
  accountOptions: EntryMasterAccountOption[],
): EntryDraft {
  const debit =
    accountOptions.find((account) => account.name === "仮払金") ??
    accountOptions.find((account) => account.accountType === "expense") ??
    accountOptions[0];
  const credit =
    accountOptions.find((account) => account.name === "普通預金") ??
    accountOptions.find((account) => account.accountType === "asset") ??
    accountOptions[0];
  return {
    date: defaultDate,
    description: "",
    businessRateInput: "",
    businessRate: null,
    lines: [
      {
        id: null,
        side: "debit",
        accountName: debit?.name ?? "",
        accountType: debit?.accountType ?? "expense",
        amount: "",
        bookAccountId: debit?.id ?? null,
        partnerName: null,
        taxCategoryId: null,
        taxCategoryName: "対象外",
        businessCategoryId: null,
        businessCategoryName: null,
      },
      {
        id: null,
        side: "credit",
        accountName: credit?.name ?? "",
        accountType: credit?.accountType ?? "asset",
        amount: "",
        bookAccountId: credit?.id ?? null,
        partnerName: null,
        taxCategoryId: null,
        taxCategoryName: "対象外",
        businessCategoryId: null,
        businessCategoryName: null,
      },
    ],
  };
}

function parseMonthParam(value: string | null): YearMonth | null {
  if (value == null) return null;
  const matched = value.match(/^(\d{4})-(\d{2})$/);
  if (matched == null) return null;
  const month = Number(matched[2]);
  if (month < 1 || month > 12) return null;
  return { year: Number(matched[1]), month };
}
