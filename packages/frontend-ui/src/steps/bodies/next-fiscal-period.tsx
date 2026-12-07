"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  AppError,
  buildNextFiscalPeriodSuggestion,
  findCreatedNextFiscalPeriod,
  fiscalPeriodNameForEndDate,
  hasActiveFiscalPeriodOverlap,
  isOpeningCarryoverCandidate,
  validateFiscalPeriodDates,
} from "@rubydogjp/openkk-driver";
import { AppErrorText } from "../../shared/app-error-text.js";
import {
  useOpenkkAppState,
  useOpenkkBookFiles,
  useOpenkkCallout,
  useOpenkkConfig,
  useOpenkkEntries,
} from "../../bindings/index.js";
import { fontSize, fontWeight, palette } from "../../shared/design-tokens.js";
import { LockButton } from "../../shared/locked-action.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import {
  FormDatePair,
  FormMessageSlot,
  FormStyles,
  FormTextInput,
} from "../../shared/form-fields.js";
import { CarryCheckboxItem, CheckboxStyles } from "../carry-checkbox.js";
import {
  StepCallout,
  StepFormRow,
  StepMetaCard,
  StepMetaRow,
  StepPrimaryButton,
  StepSecondaryButton,
  StepSectionLabel,
  StepSpacer,
  StepUnavailableNotice,
} from "../step-ui.js";
import { isDayBefore, reversalCandidateLabel } from "./opening-bs-carryover.js";
import { useUnsavedPageInput } from "../../shared/leave-guard.js";
import { useRouter } from "../../routing/routing.js";
import { backupResultMessage } from "../../shell/backup-notices.js";
import { useMountedRef } from "../../shared/mounted-ref.js";
import { useOpenkkNotices } from "../../shared/notices/notices.js";
import { AskBeforeLeavingOnBack } from "../../shared/ask-before-leaving-on-back.js";
import {
  type ConfirmDialogOptions,
  useConfirmDialog,
} from "../../shared/confirm-dialog.js";

type CarryOptions = {
  bs: boolean;
  transfer: boolean;
  fixed: boolean;
};

const CARRY_ITEMS: Array<{ id: keyof CarryOptions; label: string }> = [
  { id: "bs", label: "期末のBS → 翌期首のBS" },
  { id: "transfer", label: "期末の振替 → 翌期首の再振替" },
  { id: "fixed", label: "固定資産データ" },
];
const DEFAULT_CARRIES: CarryOptions = {
  bs: true,
  transfer: true,
  fixed: true,
};

export function backupFileHint(
  fileName: string,
  keepsBooksInFiles: boolean,
): string {
  return keepsBooksInFiles
    ? `この会計期間のデータを、そのままファイル (${fileName}) としてダウンロードします。メニューの「バックアップ」と同じファイルで、期間の選択の「開く」で開けます。`
    : `この会計期間のデータを、ファイル (${fileName}) として手元に残せます。`;
}

const OPENING_BS_STEP = 2;

export function NextFiscalPeriodBody({
  onSwitchToStep,
  onLandOnStepWhenOpened,
}: {
  onSwitchToStep: (no: number) => void;
  onLandOnStepWhenOpened: (fiscalPeriodId: string, stepNo: number) => void;
}) {
  const config = useOpenkkConfig();
  const router = useRouter();
  const mounted = useMountedRef();
  const notices = useOpenkkNotices();
  const nextPeriodFooter = useOpenkkCallout("stepNextFiscalPeriodFooter");
  const appState = useOpenkkAppState();
  const bookFiles = useOpenkkBookFiles();
  const entriesState = useOpenkkEntries();
  const { confirm, dialog } = useConfirmDialog();
  const [screenError, setScreenError] = useState<unknown>(null);
  const [createFailure, setCreateFailure] = useState<{
    error: unknown;
    inputs: string;
  } | null>(null);
  const periodDateProblemId = useId();
  const createProblemId = useId();
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const currentFiscalPeriod = appState.currentFiscalPeriod;

  const suggested = useMemo(() => {
    if (currentFiscalPeriod == null)
      return { name: "", startDate: "", endDate: "" };
    return buildNextFiscalPeriodSuggestion(currentFiscalPeriod.endDate);
  }, [currentFiscalPeriod]);

  const [name, setName] = useState(suggested.name);
  const [startDate, setStartDate] = useState(suggested.startDate);
  const [endDate, setEndDate] = useState(suggested.endDate);
  const [nameEdited, setNameEdited] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSavingBackup, setIsSavingBackup] = useState(false);
  const workflowLock = useRef(new ExclusiveActionLock());
  const [carries, setCarries] = useState<CarryOptions>(DEFAULT_CARRIES);
  const [reversalEntryIds, setReversalEntryIds] = useState<string[]>([]);
  const createInputs = JSON.stringify({
    name,
    startDate,
    endDate,
    carries,
    reversalEntryIds,
  });
  const createError =
    createFailure?.inputs === createInputs ? createFailure.error : null;
  const hasUnsavedNextInputs =
    currentFiscalPeriod != null &&
    currentFiscalPeriod.phase === "post_closing" &&
    findCreatedNextFiscalPeriod(currentFiscalPeriod, appState.fiscalPeriods) ==
      null &&
    createInputs !==
      JSON.stringify({
        name: suggested.name,
        startDate: suggested.startDate,
        endDate: suggested.endDate,
        carries: DEFAULT_CARRIES,
        reversalEntryIds: [],
      });
  useUnsavedPageInput(() => hasUnsavedNextInputs && !isCreating);

  useEffect(() => {
    if (currentFiscalPeriod == null) return;
    setName(suggested.name);
    setStartDate(suggested.startDate);
    setEndDate(suggested.endDate);
    setNameEdited(false);
    setBackupMessage(null);
    setCarries(DEFAULT_CARRIES);
    setReversalEntryIds([]);
    setScreenError(null);
    setCreateFailure(null);
  }, [
    currentFiscalPeriod?.id,
    suggested.endDate,
    suggested.name,
    suggested.startDate,
  ]);

  useEffect(() => {
    if (nameEdited) return;
    const suggestedName = fiscalPeriodNameForEndDate(endDate);
    if (suggestedName != null) setName(suggestedName);
  }, [endDate, nameEdited]);

  if (currentFiscalPeriod == null) {
    return (
      <div style={{ color: palette.textLabel }}>期間を選択してください</div>
    );
  }

  const editingLocked = config.editingPolicy.locked;

  const canEnterPage = currentFiscalPeriod.phase === "post_closing";
  const createdNext = findCreatedNextFiscalPeriod(
    currentFiscalPeriod,
    appState.fiscalPeriods,
  );
  const canEditNext = canEnterPage && createdNext == null;
  const entriesLoaded =
    entriesState.loadError == null &&
    entriesState.isFiscalPeriodLoaded(currentFiscalPeriod.id);
  const reversalCandidates = entriesLoaded
    ? entriesState
        .listFiscalPeriodEntries(currentFiscalPeriod.id)
        .filter((entry) =>
          isOpeningCarryoverCandidate(entry, currentFiscalPeriod),
        )
    : [];
  const dateValidation = validateFiscalPeriodDates(startDate, endDate, null);
  const followsCurrentPeriod =
    !dateValidation.ok || isDayBefore(currentFiscalPeriod.endDate, startDate);
  const hasOverlap =
    dateValidation.ok &&
    hasActiveFiscalPeriodOverlap(
      { startDate, endDate },
      appState.fiscalPeriods,
      null,
    );
  const canCreateNext =
    canEnterPage &&
    currentFiscalPeriod.documentsReceivedCompleted &&
    entriesLoaded &&
    !editingLocked &&
    !isCreating &&
    !isSavingBackup &&
    name.trim() !== "" &&
    startDate.trim() !== "" &&
    endDate.trim() !== "" &&
    dateValidation.ok &&
    followsCurrentPeriod &&
    !hasOverlap;
  const periodDateProblem = !dateValidation.ok
    ? dateValidation.message
    : !followsCurrentPeriod
      ? "開始日は、この期間の終了日の翌日にしてください"
      : hasOverlap
        ? "ほかの会計期間と日付が重なっています"
        : null;
  const createBlockedReason =
    canCreateNext || isCreating || isSavingBackup
      ? null
      : !currentFiscalPeriod.documentsReceivedCompleted
        ? "書類の受け取りを済ませると作成できます"
        : !entriesLoaded
          ? entriesState.loadError != null
            ? "仕訳を読み込めていないので作成できません。画面を再読み込みしてください。"
            : "仕訳を読み込むと作成できます"
          : name.trim() === ""
            ? "名称を入れると作成できます"
            : "期間を直すと作成できます";

  const handleCreate = async () => {
    if (!canCreateNext) return;
    const release = workflowLock.current.tryAcquire();
    if (release == null) return;
    if (
      config.fiscalPeriodPolicy.nextFiscalPeriodRemovesSource &&
      !(await confirm(
        sourceRemovalConfirmation(currentFiscalPeriod.name, bookFiles != null),
      ))
    ) {
      release();
      return;
    }
    setIsCreating(true);
    try {
      await new Promise<void>((resolve) => {
        router.leaveBackStep(resolve);
      });
      await appState.createNextFiscalPeriod({
        sourceFiscalPeriodId: currentFiscalPeriod.id,
        name,
        startDate,
        endDate,
        carryBalances: carries.bs,
        reversalEntryIds: carries.transfer ? reversalEntryIds : [],
        carryFixedAssets: carries.fixed,
      });
      setCreateFailure(null);
    } catch (error) {
      const failure = AppError.from(error, {
        fallbackUserMessage: "次の期間の作成に失敗しました",
        fallbackDeveloperMessage:
          "steps/next-fiscal-period: createNextFiscalPeriod failed",
        statusCode: null,
      });
      if (!mounted.current) {
        notices.show({
          tone: "danger",
          message: `「${name}」: ${failure.messageForUser}`,
        });
        return;
      }
      setCreateFailure({ error: failure, inputs: createInputs });
    } finally {
      setIsCreating(false);
      release();
    }
  };

  const toggleCarry = (id: keyof CarryOptions) =>
    setCarries((current) => ({ ...current, [id]: !current[id] }));

  const handleBackup = async () => {
    if (bookFiles == null) return;
    const release = workflowLock.current.tryAcquire();
    if (release == null) return;
    setIsSavingBackup(true);
    try {
      const result = await bookFiles.save(currentFiscalPeriod.id);
      setBackupMessage(backupResultMessage(result));
      setScreenError(null);
    } catch (error) {
      setScreenError(
        AppError.from(error, {
          fallbackUserMessage: "バックアップできませんでした",
          fallbackDeveloperMessage:
            "steps/next-fiscal-period: book backup failed",
          statusCode: null,
        }),
      );
    } finally {
      setIsSavingBackup(false);
      release();
    }
  };

  return (
    <>
      <FormStyles />
      <CheckboxStyles />
      {dialog}
      {hasUnsavedNextInputs && !isCreating ? <AskBeforeLeavingOnBack /> : null}

      {!canEnterPage ? (
        <StepUnavailableNotice editingPolicy={config.editingPolicy} />
      ) : null}

      <section>
        <StepSectionLabel>新しい期間</StepSectionLabel>
        <StepMetaCard>
          <StepFormRow
            label="名称"
            control={
              <FormTextInput
                value={createdNext?.name ?? name}
                onChange={(value) => {
                  if (!canEditNext) return;
                  setNameEdited(true);
                  setName(value);
                }}
                readOnly={!canEditNext}
                width={280}
                placeholder="例: 2027年分"
                ariaLabel="次の期間の名称"
              />
            }
            hint={null}
            divider={false}
          />
          <StepFormRow
            label="期間"
            divider
            control={
              <>
                <FormDatePair
                  start={createdNext?.startDate ?? startDate}
                  end={createdNext?.endDate ?? endDate}
                  onChangeStart={(value) => {
                    if (canEditNext) setStartDate(value);
                  }}
                  onChangeEnd={(value) => {
                    if (canEditNext) setEndDate(value);
                  }}
                  startReadOnly={!canEditNext}
                  endReadOnly={!canEditNext}
                />
                {canEnterPage ? (
                  <FormMessageSlot
                    tone={createdNext != null ? "note" : "error"}
                    id={createdNext != null ? null : periodDateProblemId}
                  >
                    {createdNext != null ? "作成済みです" : periodDateProblem}
                  </FormMessageSlot>
                ) : null}
              </>
            }
            hint={null}
          />
        </StepMetaCard>
      </section>

      <StepSpacer height={null} />

      <section>
        <StepSectionLabel>引き継ぎ</StepSectionLabel>
        <StepMetaCard>
          <StepMetaRow
            label="引き継ぎ元"
            value={currentFiscalPeriod.name}
            divider={false}
          />
          {createdNext != null ? (
            <StepMetaRow
              label="引き継ぎ項目"
              value={
                currentFiscalPeriod.documentsReceivedCompleted
                  ? "この期間からの引き継ぎは、次の期間の期首のBSの手順で行えます。やり直すこともできます。"
                  : "書類の受け取りを済ませると引き継げます。"
              }
              divider
            />
          ) : (
            <StepFormRow
              label="引き継ぎ項目"
              divider
              control={
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 2,
                  }}
                >
                  {CARRY_ITEMS.map((item) => (
                    <CarryCheckboxItem
                      key={item.id}
                      inputId={`carry-${item.id}`}
                      checked={carries[item.id]}
                      onChange={() => {
                        if (canEditNext) toggleCarry(item.id);
                      }}
                      label={item.label}
                      disabled={!canEditNext}
                    />
                  ))}
                </div>
              }
              hint="引き継いだ期首のBSなどは、次の期間の仮締めまでいつでも編集・引き継ぎ直しができます。"
            />
          )}
        </StepMetaCard>
        {canEnterPage && createdNext == null ? (
          <StepMetaCard>
            <StepFormRow
              label="再振替する仕訳"
              divider={false}
              control={
                <div>
                  {reversalCandidates.map((entry) => (
                    <CarryCheckboxItem
                      key={entry.id}
                      inputId={`reversal-${entry.id}`}
                      checked={reversalEntryIds.includes(entry.id)}
                      onChange={() =>
                        setReversalEntryIds((ids) =>
                          ids.includes(entry.id)
                            ? ids.filter((id) => id !== entry.id)
                            : [...ids, entry.id],
                        )
                      }
                      label={reversalCandidateLabel(entry)}
                      disabled={
                        !carries.transfer ||
                        !canEditNext ||
                        editingLocked ||
                        isCreating ||
                        isSavingBackup
                      }
                    />
                  ))}
                  {!entriesLoaded
                    ? entriesState.loadError != null
                      ? "仕訳を読み込めませんでした"
                      : "仕訳を読み込んでいます…"
                    : reversalCandidates.length === 0
                      ? "候補の仕訳はありません"
                      : null}
                </div>
              }
              hint="期末に残る未払・前払など、翌期首に戻す仕訳を選んでください。支払済み・精算済みの仕訳は選択しません。"
            />
          </StepMetaCard>
        ) : null}
        {canEnterPage ? (
          <>
            <div
              style={{
                marginTop: 16,
                display: "flex",
                justifyContent: "flex-end",
              }}
            >
              {createdNext != null ? (
                <StepPrimaryButton
                  describedBy={null}
                  onClick={() => {
                    if (createdNext.phase !== "pre_opening") {
                      onLandOnStepWhenOpened(createdNext.id, OPENING_BS_STEP);
                    }
                    appState.selectFiscalPeriod(createdNext.id);
                  }}
                  disabled={false}
                  variant="success"
                  icon={null}
                >
                  次の期間を開く
                </StepPrimaryButton>
              ) : editingLocked ? (
                <LockButton label="次の期間を作成" />
              ) : (
                <StepPrimaryButton
                  describedBy={canCreateNext ? null : createProblemId}
                  onClick={() => {
                    if (canCreateNext) void handleCreate();
                  }}
                  disabled={!canCreateNext}
                  variant="success"
                  icon={null}
                >
                  {isCreating ? "作成中…" : "次の期間を作成"}
                </StepPrimaryButton>
              )}
            </div>
            {createdNext == null && !editingLocked ? (
              <div
                style={{
                  marginTop: 8,
                  minHeight: "1lh",
                  textAlign: "right",
                  fontSize: fontSize.sm,
                  lineHeight: 1.6,
                }}
              >
                {createError != null ? (
                  <AppErrorText
                    error={createError}
                    style={{ fontSize: fontSize.sm }}
                    fallbackUserMessage={null}
                  />
                ) : (
                  <FormMessageSlot tone="note" id={createProblemId}>
                    {createBlockedReason}
                  </FormMessageSlot>
                )}
              </div>
            ) : null}
          </>
        ) : (
          <div
            style={{
              marginTop: 16,
              display: "flex",
              justifyContent: "flex-start",
            }}
          >
            <StepSecondaryButton onClick={() => onSwitchToStep(5)}>
              前の手順へ
            </StepSecondaryButton>
          </div>
        )}
      </section>

      {nextPeriodFooter != null ? (
        <>
          <StepSpacer height={null} />
          <StepCallout tone="info">{nextPeriodFooter}</StepCallout>
        </>
      ) : null}

      <StepSpacer height={44} />

      {bookFiles != null ? (
        <section>
          <StepSectionLabel>バックアップ</StepSectionLabel>
          <StepMetaCard>
            <StepMetaRow
              label="ファイル"
              value={backupFileHint(
                bookFiles.fileNameOf(currentFiscalPeriod.name),
                bookFiles.saveTracking != null,
              )}
              divider={false}
            />
          </StepMetaCard>
          <div
            style={{
              marginTop: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 12,
            }}
          >
            <span
              role="status"
              style={{
                fontSize: fontSize.sm,
                fontWeight: fontWeight.semibold,
                color: palette.success,
              }}
            >
              {backupMessage ?? ""}
            </span>
            <StepPrimaryButton
              describedBy={null}
              onClick={handleBackup}
              disabled={isSavingBackup || isCreating}
              variant="success"
              icon={null}
            >
              バックアップをダウンロード
            </StepPrimaryButton>
          </div>
        </section>
      ) : null}

      {screenError != null ? (
        <div style={{ marginTop: 16 }}>
          <AppErrorText
            error={screenError}
            style={null}
            fallbackUserMessage={null}
          />
        </div>
      ) : null}
    </>
  );
}

export function sourceRemovalConfirmation(
  sourceName: string,
  canBackUp: boolean,
): ConfirmDialogOptions {
  return {
    tone: "danger",
    title: "次の期間の作成",
    body: [
      `次の期間を作ると、「${sourceName}」は消えます。元に戻せません。`,
      ...(canBackUp
        ? [
            "残しておくときは、先にこの画面の「バックアップ」でファイルに保存してください。",
          ]
        : []),
    ],
    confirmLabel: "作成する",
  };
}
