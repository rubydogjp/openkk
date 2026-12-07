"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  countDatedOutside,
  AppError,
  hasActiveFiscalPeriodOverlap,
  holdsTheOpeningOfItsStart,
  START_DATE_HELD_BY_OPENING_NOTICE,
  validateFiscalPeriodDates,
} from "@rubydogjp/openkk-driver";
import { AppErrorText } from "../../shared/app-error-text.js";
import { FISCAL_PERIOD_PICKER_PATH } from "../../shell/shell-paths.js";
import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkConfig,
} from "../../bindings/index.js";
import { palette } from "../../shared/design-tokens.js";
import { useConfirmDialog } from "../../shared/confirm-dialog.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import {
  FormDatePair,
  FormMessageSlot,
  FormReadOnlyValue,
  FormStyles,
  FormTextInput,
} from "../../shared/form-fields.js";
import {
  PlayIcon,
  StepCallout,
  StepFormRow,
  StepMetaCard,
  StepPrimaryButton,
  StepSecondaryButton,
} from "../step-ui.js";
import { useRouter } from "../../routing/routing.js";
import { MasterSetRow } from "./master-set-row.js";
import { useUnsavedPageInput } from "../../shared/leave-guard.js";
import { AskBeforeLeavingOnBack } from "../../shared/ask-before-leaving-on-back.js";
import { useMountedRef } from "../../shared/mounted-ref.js";
import { useOpenkkNotices } from "../../shared/notices/notices.js";

const OPENING_BS_STEP = 2;

export function FiscalPeriodSettingsBody({
  onSwitchToStep,
  onStayOnShownStep,
}: {
  onSwitchToStep: (no: number) => void;
  onStayOnShownStep: (stay: boolean) => void;
}) {
  const router = useRouter();
  const appState = useOpenkkAppState();
  const assist = useOpenkkAssist();
  const config = useOpenkkConfig();
  const editingLocked = config.editingPolicy.locked;
  const { confirm, dialog } = useConfirmDialog();
  const currentFiscalPeriod = appState.currentFiscalPeriod;

  const [name, setName] = useState(currentFiscalPeriod?.name ?? "");
  const [editedStartDate, setStartDate] = useState(
    currentFiscalPeriod?.startDate ?? "",
  );
  const [endDate, setEndDate] = useState(currentFiscalPeriod?.endDate ?? "");
  const [screenError, setScreenError] = useState<unknown>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const startLock = useRef(new ExclusiveActionLock());
  const mounted = useMountedRef();
  const notices = useOpenkkNotices();

  useEffect(() => {
    setName(currentFiscalPeriod?.name ?? "");
    setStartDate(currentFiscalPeriod?.startDate ?? "");
    setEndDate(currentFiscalPeriod?.endDate ?? "");
    setScreenError(null);
  }, [currentFiscalPeriod?.id]);

  const startHeldByOpening =
    currentFiscalPeriod != null &&
    holdsTheOpeningOfItsStart(
      currentFiscalPeriod.opening,
      assist.areFixedAssetsLoaded(currentFiscalPeriod.id)
        ? assist.listFixedAssets(currentFiscalPeriod.id)
        : [],
    );
  const startDate =
    startHeldByOpening && currentFiscalPeriod != null
      ? currentFiscalPeriod.startDate
      : editedStartDate;

  const hasUnsavedSettings =
    currentFiscalPeriod != null &&
    currentFiscalPeriod.phase === "pre_opening" &&
    (name !== currentFiscalPeriod.name ||
      startDate !== currentFiscalPeriod.startDate ||
      endDate !== currentFiscalPeriod.endDate);
  useUnsavedPageInput(() => hasUnsavedSettings && !isStarting);

  const dateValidation = useMemo(
    () =>
      validateFiscalPeriodDates(
        startDate,
        endDate,
        currentFiscalPeriod ?? null,
      ),
    [endDate, startDate, currentFiscalPeriod],
  );
  const hasOverlap =
    dateValidation.ok &&
    currentFiscalPeriod != null &&
    hasActiveFiscalPeriodOverlap(
      { startDate, endDate },
      appState.fiscalPeriods,
      currentFiscalPeriod.id,
    );
  const periodProblemId = useId();
  const canSave =
    currentFiscalPeriod != null &&
    currentFiscalPeriod.phase === "pre_opening" &&
    !editingLocked &&
    name.trim() !== "" &&
    startDate.trim() !== "" &&
    endDate.trim() !== "" &&
    dateValidation.ok &&
    !hasOverlap &&
    !isStarting;

  if (currentFiscalPeriod == null) {
    return (
      <div style={{ color: palette.textLabel }}>期間を選択してください</div>
    );
  }

  const isPeriodLocked =
    currentFiscalPeriod.phase === "post_closing" ||
    currentFiscalPeriod.phase === "pre_closing";
  const isStarted = currentFiscalPeriod.phase !== "pre_opening";
  const isReadOnly = isStarted || isPeriodLocked || editingLocked;
  const lockMessage = editingLocked
    ? config.editingPolicy.lockedNotice
    : isPeriodLocked
      ? "仮締め以降のため変更できません。"
      : isStarted
        ? "開始済みのため変更できません。"
        : null;

  const handleStart = async () => {
    if (!canSave) return;
    const release = startLock.current.tryAcquire();
    if (release == null) return;
    const reversalsOutside = countDatedOutside(
      currentFiscalPeriod.opening.journals,
      { startDate, endDate },
    );
    const confirmed = await confirm({
      tone: "success",
      title: "期間の開始",
      body: [
        "開始すると、期間の名前と日付は変えられなくなります。",
        ...(reversalsOutside > 0
          ? [
              `期間外のデータ (再振替 ${reversalsOutside} 件) は破棄されます。引き継いだデータに注意してください。`,
            ]
          : []),
      ],
      confirmLabel: "開始する",
    });
    if (!confirmed) {
      release();
      return;
    }
    setIsStarting(true);
    try {
      const updated = await appState.updateFiscalPeriod(
        currentFiscalPeriod.id,
        { name, startDate, endDate },
      );
      if (!updated) return;
      if (mounted.current) onStayOnShownStep(true);
      await appState.startFiscalPeriod(currentFiscalPeriod.id);
      setScreenError(null);
      router.leaveBackStep(() => {
        if (mounted.current) onSwitchToStep(OPENING_BS_STEP);
      });
    } catch (error) {
      const failure = AppError.from(error, {
        fallbackUserMessage: "期間の開始に失敗しました",
        fallbackDeveloperMessage: "steps/fiscal-period-settings: start failed",
        statusCode: null,
      });
      if (!mounted.current) {
        notices.show({
          tone: "danger",
          message: `「${currentFiscalPeriod.name}」: ${failure.messageForUser}`,
        });
        return;
      }
      onStayOnShownStep(false);
      setScreenError(failure);
    } finally {
      setIsStarting(false);
      release();
    }
  };

  const handleDiscard = async () => {
    const release = startLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "danger",
        title: "期間の削除",
        body: [`「${currentFiscalPeriod.name}」を削除します。取り消せません。`],
        confirmLabel: "削除する",
      });
      if (!confirmed) return;
      setIsDiscarding(true);
      await appState.discardFiscalPeriod(currentFiscalPeriod.id);
      router.leaveBackStep(() => router.push(FISCAL_PERIOD_PICKER_PATH));
    } catch (error) {
      setScreenError(
        AppError.from(error, {
          fallbackUserMessage: "期間の削除に失敗しました",
          fallbackDeveloperMessage:
            "steps/fiscal-period-settings: discard failed",
          statusCode: null,
        }),
      );
    } finally {
      setIsDiscarding(false);
      release();
    }
  };

  return (
    <>
      <FormStyles />
      {dialog}
      {hasUnsavedSettings ? <AskBeforeLeavingOnBack /> : null}
      {lockMessage != null ? (
        <div style={{ marginBottom: 16 }}>
          <StepCallout tone="info">{lockMessage}</StepCallout>
        </div>
      ) : null}

      <StepMetaCard>
        <StepFormRow
          label="期間の名称"
          control={
            <FormTextInput
              value={name}
              onChange={setName}
              readOnly={isReadOnly}
              width={280}
              placeholder="例: 2026年分"
              ariaLabel="期間の名称"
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
                start={startDate}
                end={endDate}
                onChangeStart={setStartDate}
                onChangeEnd={setEndDate}
                startReadOnly={isReadOnly || startHeldByOpening}
                endReadOnly={isReadOnly}
              />
              {isReadOnly ? null : (
                <FormMessageSlot tone="error" id={periodProblemId}>
                  {!dateValidation.ok
                    ? dateValidation.message
                    : hasOverlap
                      ? "ほかの会計期間と日付が重なっています"
                      : name.trim() === ""
                        ? "名称を入れると開始できます"
                        : null}
                </FormMessageSlot>
              )}
            </>
          }
          hint={
            lockMessage != null
              ? null
              : startHeldByOpening
                ? START_DATE_HELD_BY_OPENING_NOTICE
                : "開始するまでの間、名称と期間を変更できます。"
          }
        />
        <StepFormRow
          label="消費税の扱い"
          divider
          control={<FormReadOnlyValue width={200}>税込経理</FormReadOnlyValue>}
          hint="現在は「税込経理」のみ対応しています。"
        />
        <MasterSetRow
          fiscalPeriod={currentFiscalPeriod}
          editingLocked={editingLocked}
        />
      </StepMetaCard>

      {isReadOnly ? (
        <div
          style={{
            marginTop: 16,
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          <StepPrimaryButton
            describedBy={null}
            onClick={() => onSwitchToStep(OPENING_BS_STEP)}
            disabled={false}
            variant={null}
            icon={null}
          >
            次の手順へ
          </StepPrimaryButton>
        </div>
      ) : (
        <div
          style={{
            marginTop: 16,
            display: "flex",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <StepSecondaryButton onClick={handleDiscard}>
            {isDiscarding ? "削除中…" : "この期間を削除"}
          </StepSecondaryButton>
          <StepPrimaryButton
            describedBy={canSave ? null : periodProblemId}
            onClick={handleStart}
            disabled={!canSave}
            variant="success"
            icon={<PlayIcon color={palette.surface} />}
          >
            {isStarting ? "開始中…" : "開始する"}
          </StepPrimaryButton>
        </div>
      )}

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
