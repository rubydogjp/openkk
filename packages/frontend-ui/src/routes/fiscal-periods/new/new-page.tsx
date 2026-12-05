"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  AppError,
  fiscalPeriodNameForEndDate,
  hasActiveFiscalPeriodOverlap,
  suggestNewFiscalPeriodDates,
  validateFiscalPeriodDates,
} from "@rubydogjp/openkk-driver";
import {
  useOpenkkAppState,
  useOpenkkConfig,
  useOpenkkToday,
} from "../../../bindings/index.js";
import { AppErrorText } from "../../../shared/app-error-text.js";
import { LockButton } from "../../../shared/locked-action.js";
import { ExclusiveActionLock } from "../../../shared/exclusive-action-lock.js";
import {
  fontSize,
  fontWeight,
  palette,
  sizes,
  spacing,
  typography,
} from "../../../shared/design-tokens.js";
import {
  FormDatePair,
  FormMessageSlot,
  FormPrimaryButton,
  FormSecondaryButton,
  FormStyles,
  FormTextInput,
} from "../../../shared/form-fields.js";
import { StepFormRow, StepMetaCard } from "../../../steps/step-ui.js";
import { useRouter } from "../../../routing/routing.js";
import {
  useLeavePage,
  useUnsavedPageInput,
} from "../../../shared/leave-guard.js";
import { AskBeforeLeavingOnBack } from "../../../shared/ask-before-leaving-on-back.js";
import { useMountedRef } from "../../../shared/mounted-ref.js";
import { useOpenkkNotices } from "../../../shared/notices/notices.js";

export function CreateFiscalPeriodPage() {
  const router = useRouter();
  const appState = useOpenkkAppState();
  const openkkConfig = useOpenkkConfig();
  const today = useOpenkkToday();
  const [suggested, setSuggested] = useState(() =>
    suggestionOver(today, appState.fiscalPeriods),
  );
  const [suggestedOverTheList, setSuggestedOverTheList] = useState(
    appState.fiscalPeriodsLoaded,
  );
  const [startDate, setStartDate] = useState(suggested.startDate);
  const [endDate, setEndDate] = useState(suggested.endDate);
  const suggestedName = suggested.name;
  const [name, setName] = useState(suggestedName);
  const [nameEdited, setNameEdited] = useState(false);
  const [screenError, setScreenError] = useState<unknown>(null);
  const [isCreating, setIsCreating] = useState(false);
  const createLock = useRef(new ExclusiveActionLock());
  const editingLocked = openkkConfig.editingPolicy.locked;
  const { leavePage, dialog: leaveDialog } = useLeavePage();
  const mounted = useMountedRef();
  const notices = useOpenkkNotices();

  const hasUnsavedValues =
    !isCreating &&
    (name !== suggestedName ||
      startDate !== suggested.startDate ||
      endDate !== suggested.endDate);
  useUnsavedPageInput(() => hasUnsavedValues);

  if (appState.fiscalPeriodsLoaded && !suggestedOverTheList) {
    setSuggestedOverTheList(true);
    if (!hasUnsavedValues) {
      const overTheList = suggestionOver(today, appState.fiscalPeriods);
      setSuggested(overTheList);
      setStartDate(overTheList.startDate);
      setEndDate(overTheList.endDate);
      setName(overTheList.name);
    }
  }

  useEffect(() => {
    if (nameEdited) return;
    const nameForTheEndDate = fiscalPeriodNameForEndDate(endDate);
    if (nameForTheEndDate != null) setName(nameForTheEndDate);
  }, [endDate, nameEdited]);

  const hasRequiredFields =
    name.trim() !== "" && startDate.trim() !== "" && endDate.trim() !== "";
  const dateValidation = useMemo(
    () => validateFiscalPeriodDates(startDate, endDate, null),
    [endDate, startDate],
  );
  const hasOverlap =
    dateValidation.ok &&
    hasActiveFiscalPeriodOverlap(
      { startDate, endDate },
      appState.fiscalPeriods,
      null,
    );
  const periodProblemId = useId();
  const canSubmit =
    hasRequiredFields &&
    dateValidation.ok &&
    !hasOverlap &&
    !editingLocked &&
    !isCreating;

  const handleCreate = async () => {
    if (!canSubmit) return;
    const release = createLock.current.tryAcquire();
    if (release == null) return;
    setIsCreating(true);
    try {
      await appState.createFiscalPeriod({ name, startDate, endDate });
      setScreenError(null);
      router.leaveBackStep(() => {
        if (mounted.current) router.push("/steps");
      });
    } catch (error) {
      const failure = AppError.from(error, {
        fallbackUserMessage: "期間の作成に失敗しました",
        fallbackDeveloperMessage:
          "fiscal-periods/new: createFiscalPeriod failed",
        statusCode: null,
      });
      if (!mounted.current) {
        notices.show({
          tone: "danger",
          message: `「${name}」: ${failure.messageForUser}`,
        });
        return;
      }
      setIsCreating(false);
      setScreenError(failure);
    } finally {
      release();
    }
  };

  return (
    <section style={{ padding: "32px 24px 96px" }}>
      <div style={{ maxWidth: sizes.content.formMaxWidth, margin: "0 auto" }}>
        <FormStyles />
        {leaveDialog}
        {hasUnsavedValues ? <AskBeforeLeavingOnBack /> : null}
        <header style={{ marginBottom: 24 }}>
          <h1
            style={{
              margin: 0,
              fontSize: typography.dialogTitle.fontSize,
              fontWeight: fontWeight.bold,
              color: palette.text,
              letterSpacing: "-0.01em",
            }}
          >
            新しい期間
          </h1>
          <p
            style={{
              margin: "8px 0 0",
              fontSize: fontSize.base,
              lineHeight: 1.7,
              color: palette.textSoft,
            }}
          >
            名称と期間を入力して、期間を新しく作成します。
          </p>
        </header>

        <StepMetaCard>
          <StepFormRow
            label="期間の名称"
            control={
              <FormTextInput
                value={name}
                readOnly={editingLocked}
                onChange={(value) => {
                  setNameEdited(true);
                  setName(value);
                }}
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
                  startReadOnly={editingLocked}
                  endReadOnly={editingLocked}
                />
                {editingLocked ? null : (
                  <FormMessageSlot tone="error" id={periodProblemId}>
                    {!dateValidation.ok
                      ? dateValidation.message
                      : hasOverlap
                        ? "ほかの会計期間と日付が重なっています"
                        : name.trim() === ""
                          ? "名称を入れると作成できます"
                          : null}
                  </FormMessageSlot>
                )}
              </>
            }
            hint={
              editingLocked ? openkkConfig.editingPolicy.lockedNotice : null
            }
          />
        </StepMetaCard>

        <div
          style={{
            marginTop: 20,
            display: "flex",
            justifyContent: "flex-end",
            gap: spacing.s10,
          }}
        >
          <FormSecondaryButton
            onClick={() => {
              if (!createLock.current.isLocked) {
                leavePage(() => router.push("/steps"));
              }
            }}
            disabled={isCreating}
          >
            キャンセル
          </FormSecondaryButton>
          {editingLocked ? (
            <LockButton label="作成する" />
          ) : (
            <FormPrimaryButton
              describedBy={canSubmit ? null : periodProblemId}
              onClick={handleCreate}
              disabled={!canSubmit}
            >
              {isCreating ? "作成中…" : "作成する"}
            </FormPrimaryButton>
          )}
        </div>

        {screenError != null ? (
          <div style={{ marginTop: 16 }}>
            <AppErrorText
              error={screenError}
              style={null}
              fallbackUserMessage={null}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function suggestionOver(
  today: Date,
  fiscalPeriods: Parameters<typeof suggestNewFiscalPeriodDates>[1],
): { startDate: string; endDate: string; name: string } {
  const dates = suggestNewFiscalPeriodDates(today, fiscalPeriods);
  return { ...dates, name: fiscalPeriodNameForEndDate(dates.endDate) ?? "" };
}
