"use client";

import { useRef, useState } from "react";

import {
  AppError,
  fiscalPeriodPhaseLabel,
  LEGACY_PURGED_PERIOD_LABEL,
  MAX_BOOK_FILE_BYTES,
  UNREADABLE_BOOK_LABELS,
  type FiscalPeriod,
  type OpenkkFiscalPeriodLabel,
  type OpenkkLegacyUnmovedFiscalPeriod,
  type OpenkkUnreadableBook,
} from "@rubydogjp/openkk-driver";
import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkBookFile,
  useOpenkkBookFiles,
  useOpenkkEntries,
  useOpenkkConfig,
  useOpenkkLegacySetAsideFiscalPeriods,
  useOpenkkToday,
  useOpenkkUnreadableBooks,
  usePlatformAdapter,
} from "../bindings/index.js";
import {
  bookFileProblemMessage,
  reviewBookImport,
} from "@rubydogjp/openkk-driver";
import { AddButton } from "../shared/add-button.js";
import { debugAppError } from "../shared/app-error-text.js";
import { useConfirmDialog } from "../shared/confirm-dialog.js";
import { CompactLockButton } from "../shared/locked-action.js";
import { useOpenkkNotices } from "../shared/notices/notices.js";
import { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  typography,
  listEndRoom,
} from "../shared/design-tokens.js";
import {
  importLegacyArchiveZipFile,
  isLegacyArchiveZipFile,
} from "../legacy/legacy-archive-import.js";
import {
  SAVE_LEGACY_DATABASE_LABEL,
  useSaveLegacyDatabase,
} from "../legacy/legacy-database-save.js";
import {
  legacySetAsideEntriesOf,
  SAVE_SET_ASIDE_CSV_LABEL,
  useSaveLegacySetAsideCsv,
} from "../legacy/legacy-set-aside-entries.js";
import {
  legacyUnmovedFiscalPeriodKey,
  useLegacyUnmovedFiscalPeriods,
} from "../legacy/legacy-unmoved-fiscal-periods.js";
import { useRouter } from "../routing/routing.js";
import {
  FiscalPeriodRowMenu,
  type FiscalPeriodRowMenuItem,
} from "./fiscal-period-row-menu.js";
import {
  UNNAMED_FISCAL_PERIOD_NAME,
  UnavailableFiscalPeriodRow,
} from "./unavailable-fiscal-period-row.js";
import { periodBackupLabel } from "./book-save-date.js";
import { BACKUP_LABEL, backUpTellingTheResult } from "./backup-notices.js";
import { FISCAL_PERIOD_CREATE_PATH } from "./shell-paths.js";

const OPEN_BUTTON_LABEL = "開く";
const NEW_BUTTON_LABEL = "新規";
const REMOVE_FROM_LIST_LABEL = "リストから削除";
const SAVE_UNREADABLE_BOOK_LABEL = "ファイルに保存";
const UNREADABLE_BOOK_SAVED_MESSAGE = "帳簿のファイルを保存しました";
const UNREADABLE_BOOK_DOWNLOADED_MESSAGE =
  "帳簿のファイルをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください";
const UNREADABLE_BOOK_NOT_SAVED_MESSAGE =
  "帳簿のファイルを保存できませんでした";
const REMOVE_FAILED_MESSAGE = "リストから削除できませんでした";
const NO_ROW_MENU_ITEMS: readonly FiscalPeriodRowMenuItem[] = [];

const OPEN_BUTTON_MIN_WIDTH = 116;

type FiscalPeriodListState = "loading" | "failed" | "loaded";
const EMPTY_LIST_TITLES: Record<FiscalPeriodListState, string> = {
  loading: "読み込んでいます",
  failed: "期間を読み込めませんでした",
  loaded: "期間がありません",
};
const BOOK_FILE_TOO_LARGE_MESSAGE = "このファイルは大きすぎて取り込めません";

export function FiscalPeriodsContent() {
  const router = useRouter();
  const appState = useOpenkkAppState();
  const entries = useOpenkkEntries();
  const assist = useOpenkkAssist();
  const openkkConfig = useOpenkkConfig();
  const editingLocked = openkkConfig.editingPolicy.locked;
  const allowLegacyArchiveImport =
    openkkConfig.fiscalPeriodPolicy.allowLegacyArchiveImport;
  const bookFiles = useOpenkkBookFiles();
  const saveTracking = bookFiles?.saveTracking ?? null;
  const unreadableBooks = useOpenkkUnreadableBooks();
  const legacyUnmovedFiscalPeriods = useLegacyUnmovedFiscalPeriods();
  const legacySetAsideFiscalPeriods = useOpenkkLegacySetAsideFiscalPeriods();
  const saveLegacySetAsideCsv = useSaveLegacySetAsideCsv();
  const platform = usePlatformAdapter();
  const { confirm, dialog: bookImportDialog } = useConfirmDialog();
  const notices = useOpenkkNotices();
  const saveLegacyDatabase = useSaveLegacyDatabase();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const periodListChangeLock = useRef(new ExclusiveActionLock());
  const backupLock = useRef(new ExclusiveActionLock());
  const [isImportingFile, setIsImportingFile] = useState(false);
  const showImportFailure = (error: AppError) => {
    debugAppError(error);
    notices.show({ tone: "danger", message: error.messageForUser });
  };

  const removeAfterConfirming = async (
    body: string,
    remove: () => Promise<void> | void,
  ) => {
    const release = periodListChangeLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "danger",
        title: REMOVE_FROM_LIST_LABEL,
        body: [body],
        confirmLabel: "削除する",
      });
      if (!confirmed) return;
      await remove();
    } catch (error) {
      const appError = AppError.from(error, {
        fallbackUserMessage: REMOVE_FAILED_MESSAGE,
        fallbackDeveloperMessage: "fiscal-periods: remove from the list failed",
        statusCode: null,
      });
      debugAppError(appError);
      notices.show({ tone: "danger", message: appError.messageForUser });
    } finally {
      release();
    }
  };

  const removePeriodMessage = (period: FiscalPeriod): string => {
    if (saveTracking == null) {
      return `「${period.name}」のデータを消します (戻せません)。`;
    }
    const state = saveTracking.getState(period);
    if (state == null || state.hasUnsavedChanges) {
      return `「${period.name}」をこの端末から消すと、バックアップしていない変更は戻せません。`;
    }
    return state.lastSavedByDownload
      ? `「${period.name}」をこの端末から消します。バックアップはダウンロードしたので、ファイルが保存されているかを確かめてから消してください (ファイルがあれば「${OPEN_BUTTON_LABEL}」で戻せます)。`
      : `「${period.name}」をこの端末から消します (バックアップのファイルがあれば「${OPEN_BUTTON_LABEL}」で戻せます)。`;
  };

  const periodMenuItems = (
    period: FiscalPeriod,
  ): readonly FiscalPeriodRowMenuItem[] => {
    const setAside = legacySetAsideEntriesOf(
      legacySetAsideFiscalPeriods,
      period.id,
    );
    return [
      ...(bookFiles == null || period.archiveStatus === "purged"
        ? []
        : [
            {
              label: BACKUP_LABEL,
              tone: "normal" as const,
              run: () =>
                backUpTellingTheResult({
                  bookFiles,
                  fiscalPeriodId: period.id,
                  lock: backupLock.current,
                  showNotice: notices.show,
                }),
            },
          ]),
      ...(setAside == null
        ? []
        : [
            {
              label: SAVE_SET_ASIDE_CSV_LABEL,
              tone: "normal" as const,
              run: () => void saveLegacySetAsideCsv(setAside),
            },
          ]),
      {
        label: REMOVE_FROM_LIST_LABEL,
        tone: "danger",
        run: () =>
          void removeAfterConfirming(removePeriodMessage(period), () =>
            appState.discardFiscalPeriod(period.id),
          ),
      },
    ];
  };

  const unreadableBookMenuItems = (
    book: OpenkkUnreadableBook,
  ): readonly FiscalPeriodRowMenuItem[] => {
    if (saveTracking == null) return NO_ROW_MENU_ITEMS;
    const name = book.fiscalPeriod.name ?? UNNAMED_FISCAL_PERIOD_NAME;
    return [
      {
        label: SAVE_UNREADABLE_BOOK_LABEL,
        tone: "normal",
        run: () => {
          saveTracking.saveUnreadableBookFile(book.key).then(
            (result) => {
              if (result !== "cancelled") {
                notices.show({
                  tone: "success",
                  message:
                    result === "downloaded"
                      ? UNREADABLE_BOOK_DOWNLOADED_MESSAGE
                      : UNREADABLE_BOOK_SAVED_MESSAGE,
                });
              }
            },
            () =>
              notices.show({
                tone: "danger",
                message: UNREADABLE_BOOK_NOT_SAVED_MESSAGE,
              }),
          );
        },
      },
      {
        label: REMOVE_FROM_LIST_LABEL,
        tone: "danger",
        run: () =>
          void removeAfterConfirming(
            book.kind === "incompatible"
              ? `「${name}」の帳簿を消すと戻せません (新しい版のアプリなら読めるので、残すときは先に「${SAVE_UNREADABLE_BOOK_LABEL}」してください)。`
              : `「${name}」の帳簿を消すと戻せません (残すときは先に「${SAVE_UNREADABLE_BOOK_LABEL}」してください)。`,
            () => saveTracking.removeUnreadableBook(book.key),
          ),
      },
    ];
  };

  const unmovedPeriodMenuItems = (
    period: OpenkkLegacyUnmovedFiscalPeriod,
  ): readonly FiscalPeriodRowMenuItem[] => {
    if (saveTracking == null) return NO_ROW_MENU_ITEMS;
    const name = period.name ?? UNNAMED_FISCAL_PERIOD_NAME;
    return [
      ...(saveLegacyDatabase == null
        ? []
        : [
            {
              label: SAVE_LEGACY_DATABASE_LABEL,
              tone: "normal" as const,
              run: saveLegacyDatabase,
            },
          ]),
      {
        label: REMOVE_FROM_LIST_LABEL,
        tone: "danger",
        run: () =>
          void removeAfterConfirming(
            saveLegacyDatabase == null
              ? `「${name}」をリストから消します。`
              : `「${name}」をリストから消します (前の版のデータを残すときは、先に「${SAVE_LEGACY_DATABASE_LABEL}」してください)。`,
            () => saveTracking.forgetLegacyUnmovedFiscalPeriod(period),
          ),
      },
    ];
  };

  const handleLegacyArchiveFile = async (file: File) => {
    const release = periodListChangeLock.current.tryAcquire();
    if (release == null) return;
    setIsImportingFile(true);
    try {
      const createdId = await importLegacyArchiveZipFile(appState, file);
      appState.selectFiscalPeriod(createdId);
      router.push("/steps");
    } catch (error) {
      showImportFailure(
        AppError.from(error, {
          fallbackUserMessage: "以前の圧縮済みファイルを読み込めませんでした",
          fallbackDeveloperMessage:
            "fiscal-periods: import archived fiscal period failed",
          statusCode: null,
        }),
      );
    } finally {
      setIsImportingFile(false);
      release();
    }
  };

  const handleBookFile = async (file: File) => {
    if (bookFiles == null) return;
    if (file.size > MAX_BOOK_FILE_BYTES) {
      showImportFailure(bookImportError(BOOK_FILE_TOO_LARGE_MESSAGE));
      return;
    }
    const release = periodListChangeLock.current.tryAcquire();
    if (release == null) return;
    setIsImportingFile(true);
    let applyStarted = false;
    try {
      const plan = await bookFiles.inspect(
        new Uint8Array(await file.arrayBuffer()),
      );
      const review = reviewBookImport(plan.items);
      if (review.kind === "nothing_to_do") {
        notices.show({ tone: "success", message: review.message });
        return;
      }
      if (review.kind === "blocked") {
        showImportFailure(bookImportError(review.message));
        return;
      }
      if (review.kind === "confirm") {
        const confirmed = await confirm({
          tone: "danger",
          title: "ファイルでの上書き",
          body: review.messages,
          confirmLabel: "上書きする",
        });
        if (!confirmed) return;
      }
      applyStarted = true;
      const imported = await plan.apply();
      const selectedId = imported.fiscalPeriodIds[0] ?? null;
      if (!bookFiles.reloadsAppAfterImport || !imported.allBooksStored) {
        appState.reloadFiscalPeriods();
        if (!imported.allBooksStored) {
          entries.reload();
          assist.reload();
        }
        if (selectedId != null) appState.selectFiscalPeriod(selectedId);
        router.push("/steps");
        return;
      }
      if (selectedId != null) {
        appState.selectFiscalPeriodOnNextStart(selectedId);
      }
      platform.navigation.reloadAt("/steps/");
    } catch (error) {
      if (applyStarted) {
        appState.reloadFiscalPeriods();
        entries.reload();
        assist.reload();
      }
      showImportFailure(
        bookImportError(
          bookFileProblemMessage(error) ??
            "帳簿のファイルを取り込めませんでした",
        ),
      );
    } finally {
      setIsImportingFile(false);
      release();
    }
  };

  const handleFileToImport = async (file: File) => {
    if (allowLegacyArchiveImport && (await isLegacyArchiveZipFile(file))) {
      await handleLegacyArchiveFile(file);
      return;
    }
    if (bookFiles == null) {
      showImportFailure(bookImportError("このファイルは取り込めません"));
      return;
    }
    await handleBookFile(file);
  };

  const showFileMenu = allowLegacyArchiveImport || bookFiles != null;

  return (
    <section
      style={{
        padding: 24,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          maxWidth: sizes.content.controlBarMaxWidth,
          width: "100%",
          margin: "0 auto",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <header style={{ marginBottom: 14 }}>
          <h1
            style={{
              margin: 0,
              fontSize: typography.dialogTitle.fontSize,
              fontWeight: fontWeight.bold,
              color: palette.text,
              letterSpacing: "-0.01em",
            }}
          >
            期間の選択
          </h1>
        </header>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginBottom: 14,
          }}
        >
          {showFileMenu ? (
            editingLocked ? (
              <CompactLockButton label={OPEN_BUTTON_LABEL} />
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImportingFile}
                style={{
                  height: sizes.button.compactHeight,
                  minWidth: OPEN_BUTTON_MIN_WIDTH,
                  padding: "0 14px",
                  borderRadius: radii.sm,
                  border: `1px solid ${palette.borderStrong}`,
                  background: palette.surface,
                  color: palette.text,
                  fontSize: fontSize.base,
                  fontWeight: fontWeight.bold,
                  cursor: isImportingFile ? "default" : "pointer",
                  opacity: isImportingFile ? 0.62 : 1,
                }}
              >
                {isImportingFile ? "開いています…" : OPEN_BUTTON_LABEL}
              </button>
            )
          ) : null}
          {showFileMenu ? (
            <input
              ref={fileInputRef}
              type="file"
              aria-label="開くファイル"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0] ?? null;
                event.currentTarget.value = "";
                if (file != null) void handleFileToImport(file);
              }}
            />
          ) : null}
          {editingLocked ? (
            <CompactLockButton label={NEW_BUTTON_LABEL} />
          ) : (
            <AddButton
              label={NEW_BUTTON_LABEL}
              onClick={() => router.push(FISCAL_PERIOD_CREATE_PATH)}
            />
          )}
        </div>

        <FiscalPeriodsTable
          canImportFile={showFileMenu}
          canAdd={!editingLocked}
          listState={
            !appState.fiscalPeriodsLoaded
              ? "loading"
              : appState.fiscalPeriodLoadError != null
                ? "failed"
                : "loaded"
          }
          items={appState.fiscalPeriods}
          menuItemsOf={
            editingLocked ? () => NO_ROW_MENU_ITEMS : periodMenuItems
          }
          unavailable={[
            ...unreadableBooks.map((book) => ({
              key: `unreadable-${book.key}`,
              period: book.fiscalPeriod,
              reason: UNREADABLE_BOOK_LABELS[book.kind],
              menuItems: unreadableBookMenuItems(book),
            })),
            ...legacyUnmovedFiscalPeriods.map((period) => ({
              key: unmovedRowKey(period),
              period,
              reason: UNREADABLE_BOOK_LABELS.broken,
              menuItems: unmovedPeriodMenuItems(period),
            })),
          ]}
          onSelect={(periodId) => {
            appState.selectFiscalPeriod(periodId);
            router.push("/steps");
          }}
        />
        {bookImportDialog}
      </div>
    </section>
  );
}

function unmovedRowKey(period: OpenkkLegacyUnmovedFiscalPeriod): string {
  return `unmoved-${legacyUnmovedFiscalPeriodKey(period)}`;
}

function bookImportError(userMessage: string): AppError {
  return AppError.from(new Error(userMessage), {
    fallbackUserMessage: userMessage,
    fallbackDeveloperMessage: "fiscal-periods: import book file failed",
    statusCode: null,
  });
}

function FiscalPeriodsTable({
  items,
  menuItemsOf,
  unavailable,
  onSelect,
  canImportFile,
  canAdd,
  listState,
}: {
  canImportFile: boolean;
  canAdd: boolean;
  listState: FiscalPeriodListState;
  items: FiscalPeriod[];
  menuItemsOf: (period: FiscalPeriod) => readonly FiscalPeriodRowMenuItem[];
  unavailable: ReadonlyArray<{
    key: string;
    period: OpenkkFiscalPeriodLabel;
    reason: string;
    menuItems: readonly FiscalPeriodRowMenuItem[];
  }>;
  onSelect: (periodId: string) => void;
}) {
  const isEmpty = items.length === 0 && unavailable.length === 0;
  return (
    <div
      style={{
        background: palette.surface,
        border: `1px solid ${palette.borderEmphasis}`,
        borderRadius: 12,
        overflow: "hidden",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minHeight: 320,
      }}
    >
      <style>{`
        .bk-fiscal-periods-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
        .bk-fiscal-periods-scroll::-webkit-scrollbar-track { background: transparent; }
        .bk-fiscal-periods-scroll::-webkit-scrollbar-thumb {
          background: #CBD5E1;
          border-radius: 999px;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-fiscal-periods-scroll::-webkit-scrollbar-thumb:hover {
          background: #94A3B8;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-fiscal-period-row { transition: background 80ms ease; }
        .bk-fiscal-period-row.is-clickable { cursor: pointer; }
        .bk-fiscal-period-row.is-clickable:hover { background: ${palette.hoverStrong} !important; }
      `}</style>
      {isEmpty ? (
        <FiscalPeriodsEmptyState
          canImportFile={canImportFile}
          canAdd={canAdd}
          listState={listState}
        />
      ) : (
        <div
          className="bk-fiscal-periods-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              minHeight: "100%",
            }}
          >
            {items.map((period, index) => (
              <FiscalPeriodRow
                key={period.id}
                period={period}
                menuItems={menuItemsOf(period)}
                showDivider={index > 0}
                onSelect={() => onSelect(period.id)}
              />
            ))}
            {unavailable.map(({ key, period, reason, menuItems }, index) => (
              <UnavailableFiscalPeriodRow
                key={key}
                period={period}
                reason={reason}
                menuItems={menuItems}
                showDivider={items.length + index > 0}
              />
            ))}
            <div
              aria-hidden="true"
              style={{
                flex: "1 1 0",
                minHeight: listEndRoom,
                background: palette.formGroupBg,
                borderTop: `1px solid ${palette.borderStrong}`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function FiscalPeriodRow({
  period,
  menuItems,
  showDivider,
  onSelect,
}: {
  period: FiscalPeriod;
  menuItems: readonly FiscalPeriodRowMenuItem[];
  showDivider: boolean;
  onSelect: () => void;
}) {
  const purged = period.archiveStatus === "purged";
  const bookFile = useOpenkkBookFile(period);
  const today = useOpenkkToday();
  const showOpeningBsChip =
    !purged &&
    !period.openingBalancesCompleted &&
    period.phase !== "pre_opening";

  return (
    <div
      onClick={onSelect}
      className="bk-fiscal-period-row is-clickable"
      style={{
        borderTop: showDivider ? `1px solid ${palette.hairline}` : "none",
        background: palette.surface,
        padding: "14px 16px",
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        gap: 8,
        cursor: "pointer",
      }}
    >
      <button
        type="button"
        style={{
          flex: 1,
          minWidth: 0,
          padding: 0,
          border: "none",
          background: "transparent",
          color: "inherit",
          font: "inherit",
          textAlign: "left",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: fontSize.md,
              fontWeight: fontWeight.bold,
              color: purged ? palette.textLabel : palette.text,
              lineHeight: 1.4,
            }}
          >
            {period.name}
          </div>
          <div
            style={{
              marginTop: 4,
              fontSize: fontSize.sm,
              color: palette.textLabel,
            }}
          >
            {period.startDate} 〜 {period.endDate}
          </div>
          {bookFile == null ? null : (
            <div
              className="bk-fiscal-period-backup"
              style={{
                marginTop: 2,
                minHeight: "1lh",
                fontSize: fontSize.sm,
                color: bookFile.hasUnsavedChanges
                  ? palette.warningText
                  : palette.textLabel,
                fontWeight: bookFile.hasUnsavedChanges
                  ? fontWeight.semibold
                  : fontWeight.regular,
              }}
            >
              {periodBackupLabel(bookFile, today.getTime())}
            </div>
          )}
          {showOpeningBsChip ? (
            <div style={{ marginTop: 6 }}>
              <InlineChip
                label="期首のBS 未入力"
                background={palette.brandTint}
                foreground={palette.brand}
              />
            </div>
          ) : null}
        </div>
        <span style={{ flexShrink: 0, display: "inline-flex" }}>
          <InlineChip {...periodStatusChip(period)} />
        </span>
      </button>
      {menuItems.length > 0 ? <FiscalPeriodRowMenu items={menuItems} /> : null}
      <div
        aria-hidden="true"
        style={{
          flexShrink: 0,
          fontSize: fontSize.xl,
          color: palette.textLabel,
          lineHeight: 1,
        }}
      >
        ›
      </div>
    </div>
  );
}

export function FiscalPeriodsEmptyState({
  canImportFile,
  canAdd,
  listState,
}: {
  canImportFile: boolean;
  canAdd: boolean;
  listState: FiscalPeriodListState;
}) {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 240,
        display: "grid",
        placeItems: "center",
        padding: 32,
        background: palette.formGroupBg,
      }}
    >
      <div style={{ textAlign: "center", maxWidth: 380 }}>
        <div
          style={{
            width: 56,
            height: 56,
            margin: "0 auto",
            borderRadius: 14,
            background: palette.surface,
            border: `1px solid ${palette.borderStrong}`,
            display: "grid",
            placeItems: "center",
            color: palette.textSoft,
          }}
        >
          <EmptyPeriodsIcon />
        </div>
        <div
          style={{
            marginTop: 14,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            color: palette.text,
          }}
        >
          {EMPTY_LIST_TITLES[listState]}
        </div>
        <div
          style={{
            marginTop: 6,
            fontSize: fontSize.sm,
            color: palette.textSoft,
            lineHeight: 1.7,
          }}
        >
          {listState !== "loaded" || !canAdd
            ? ""
            : canImportFile
              ? `上の「＋」(${NEW_BUTTON_LABEL}) で作るか、「${OPEN_BUTTON_LABEL}」でバックアップのファイルを開けます。`
              : `上の「＋」(${NEW_BUTTON_LABEL}) ボタンから 1 件目を作成できます。`}
        </div>
      </div>
    </div>
  );
}

function EmptyPeriodsIcon() {
  return (
    <svg
      aria-hidden="true"
      width={26}
      height={26}
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect
        x={4}
        y={5}
        width={16}
        height={15}
        rx={2}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1={4}
        y1={10}
        x2={20}
        y2={10}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1={8}
        y1={3}
        x2={8}
        y2={7}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <line
        x1={16}
        y1={3}
        x2={16}
        y2={7}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function InlineChip({
  label,
  background,
  foreground,
}: {
  label: string;
  background: string;
  foreground: string;
}) {
  return (
    <span
      style={{
        height: 22,
        padding: "0 10px",
        borderRadius: 999,
        background,
        color: foreground,
        display: "inline-flex",
        alignItems: "center",
        fontSize: fontSize.xs,
        fontWeight: fontWeight.bold,
      }}
    >
      {label}
    </span>
  );
}

function periodStatusChip(period: FiscalPeriod): {
  label: string;
  background: string;
  foreground: string;
} {
  if (period.archiveStatus === "purged") {
    return {
      label: LEGACY_PURGED_PERIOD_LABEL,
      background: palette.formGroupBg,
      foreground: palette.textSoft,
    };
  }
  return period.phase === "journalizing"
    ? {
        label: fiscalPeriodPhaseLabel(period.phase),
        background: "#DCFCE7",
        foreground: palette.success,
      }
    : {
        label: fiscalPeriodPhaseLabel(period.phase),
        background: palette.formGroupBg,
        foreground: palette.textLabel,
      };
}
