"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  accountNamesHoldingAssetsOutsideTheLedger,
  AppError,
  balanceSheetLayoutOf,
  type BookAccountType,
  buildOpeningAssetLabels,
  buildOpeningLiabilityLabels,
  buildOpeningRowAmounts,
  fixedAssetOpeningGaps,
  formatAmount,
  formatOpeningRowAmount,
  hiddenOpeningLines,
  isOpeningCapitalRow,
  LATEST_MASTER_SET,
  openingAmountsAreWhole,
  openingAmountsDiffer,
  openingAssetRowKey,
  openingLiabilityRowAccountType,
  openingLiabilityRowKey,
  openingLinesToSave,
  openingRowDisplayLabel,
  padOpeningRowLabels,
  sumOpeningBookValuesByAccount,
  sumOpeningSection,
  TOO_LARGE_AMOUNT_MESSAGE,
} from "@rubydogjp/openkk-driver";
import { AppErrorText } from "../../shared/app-error-text.js";
import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkConfig,
} from "../../bindings/index.js";
import { AccountChipCell } from "../../entries/entries-ui.js";
import {
  AmountInput,
  AmountReadOnlyField,
  AmountText,
} from "../../shared/amount-field.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  spacing,
  typography,
} from "../../shared/design-tokens.js";
import { LockButton } from "../../shared/locked-action.js";
import { FormMessageSlot, FormStyles } from "../../shared/form-fields.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import {
  StepCallout,
  StepPrimaryButton,
  StepSecondaryButton,
} from "../step-ui.js";
import {
  DISCARD_PAGE_INPUT_QUESTION,
  useUnsavedPageInput,
} from "../../shared/leave-guard.js";
import { useConfirmDialog } from "../../shared/confirm-dialog.js";
import { useMountedRef } from "../../shared/mounted-ref.js";
import { useOpenkkNotices } from "../../shared/notices/notices.js";
import {
  earlierFiscalPeriods,
  OpeningBsCarryover,
} from "./opening-bs-carryover.js";
import { AskBeforeLeavingOnBack } from "../../shared/ask-before-leaving-on-back.js";

export function OpeningBsBody({
  onSwitchToStep,
  onStayOnShownStep,
}: {
  onSwitchToStep: (no: number) => void;
  onStayOnShownStep: (stay: boolean) => void;
}) {
  const config = useOpenkkConfig();
  const appState = useOpenkkAppState();
  const assistState = useOpenkkAssist();
  const { confirm, dialog } = useConfirmDialog();
  const mounted = useMountedRef();
  const notices = useOpenkkNotices();
  const [screenError, setScreenError] = useState<unknown>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saveLock = useRef(new ExclusiveActionLock());
  const [isEditingCompleted, setIsEditingCompleted] = useState(false);
  const amountsProblemId = useId();
  const currentFiscalPeriod = appState.currentFiscalPeriod;

  const openingBalanceLines = currentFiscalPeriod?.opening.balanceLines ?? [];
  const savedOpeningBalances = JSON.stringify(openingBalanceLines);
  const balanceSheet = balanceSheetLayoutOf(
    currentFiscalPeriod?.masterSetId ?? LATEST_MASTER_SET.id,
  );
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    buildOpeningRowAmounts(balanceSheet, openingBalanceLines),
  );
  const fixedAssets =
    currentFiscalPeriod == null ||
    !assistState.areFixedAssetsLoaded(currentFiscalPeriod.id)
      ? null
      : assistState.listFixedAssets(currentFiscalPeriod.id);
  const periodStartDate = currentFiscalPeriod?.startDate ?? null;
  const openingBookValuesByAccount = useMemo(
    () =>
      fixedAssets == null || periodStartDate == null
        ? new Map<string, number>()
        : sumOpeningBookValuesByAccount(fixedAssets),
    [fixedAssets, periodStartDate],
  );
  const assetLabels = useMemo(
    () =>
      buildOpeningAssetLabels(balanceSheet, openingBalanceLines, [
        ...openingBookValuesByAccount.keys(),
      ]),
    [balanceSheet, openingBalanceLines, openingBookValuesByAccount],
  );
  const liabilityLabels = useMemo(
    () => buildOpeningLiabilityLabels(balanceSheet, openingBalanceLines),
    [balanceSheet, openingBalanceLines],
  );
  const rowCount = Math.max(assetLabels.length, liabilityLabels.length);
  const preservedUnrenderedLines = useMemo(
    () =>
      hiddenOpeningLines(
        balanceSheet,
        openingBalanceLines,
        assetLabels,
        liabilityLabels,
      ),
    [balanceSheet, openingBalanceLines, assetLabels, liabilityLabels],
  );

  useEffect(() => {
    setAmounts(buildOpeningRowAmounts(balanceSheet, openingBalanceLines));
    setIsEditingCompleted(false);
    setScreenError(null);
  }, [balanceSheet, currentFiscalPeriod?.id, savedOpeningBalances]);

  const assetTotal = useMemo(
    () =>
      sumOpeningSection(
        "asset",
        assetLabels,
        amounts,
        preservedUnrenderedLines,
      ),
    [amounts, assetLabels, preservedUnrenderedLines],
  );
  const liabilityTotal = useMemo(
    () =>
      sumOpeningSection(
        "liability",
        liabilityLabels,
        amounts,
        preservedUnrenderedLines,
      ),
    [amounts, liabilityLabels, preservedUnrenderedLines],
  );

  const hasUnsavedAmounts =
    currentFiscalPeriod != null &&
    currentFiscalPeriod.phase === "journalizing" &&
    !config.editingPolicy.locked &&
    (!currentFiscalPeriod.openingBalancesCompleted || isEditingCompleted) &&
    openingAmountsDiffer(
      amounts,
      buildOpeningRowAmounts(balanceSheet, openingBalanceLines),
    );
  const savedJustNow = useRef(false);
  useEffect(() => {
    savedJustNow.current = false;
  }, [savedOpeningBalances]);
  useUnsavedPageInput(
    () => hasUnsavedAmounts && !savedJustNow.current && !isSaving,
  );

  if (currentFiscalPeriod == null) {
    return (
      <div style={{ color: palette.textLabel }}>期間を選択してください</div>
    );
  }
  const isNotStarted = currentFiscalPeriod.phase === "pre_opening";
  const editingLocked = config.editingPolicy.locked;

  const isPeriodLocked =
    currentFiscalPeriod.phase === "post_closing" ||
    currentFiscalPeriod.phase === "pre_closing";

  const isCompleted = currentFiscalPeriod.openingBalancesCompleted;
  const isEditing =
    !isNotStarted &&
    !isPeriodLocked &&
    !editingLocked &&
    (!isCompleted || isEditingCompleted);
  const canCarryOver =
    currentFiscalPeriod.phase === "journalizing" && !editingLocked;
  const amountsAreWhole = openingAmountsAreWhole(amounts);
  const fixedAssetGaps =
    !isEditing || fixedAssets == null
      ? []
      : fixedAssetOpeningGaps(
          balanceSheet,
          openingBookValuesByAccount,
          accountNamesHoldingAssetsOutsideTheLedger(fixedAssets),
          assetLabels,
          amounts,
          preservedUnrenderedLines,
        );
  const amountsAreSafe = assetTotal != null && liabilityTotal != null;
  const balancesMatch = amountsAreSafe && assetTotal === liabilityTotal;

  const handleSave = async () => {
    if (!balancesMatch) return;
    const release = saveLock.current.tryAcquire();
    if (release == null) return;
    setIsSaving(true);
    try {
      const lines = openingLinesToSave(
        balanceSheet,
        assetLabels,
        liabilityLabels,
        amounts,
        openingBalanceLines,
      );
      const updated = await appState.updateFiscalPeriod(
        currentFiscalPeriod.id,
        () => ({
          openingBalancesCompleted: true,
          openingBalanceLines: lines,
        }),
      );
      if (!updated) return;
      setScreenError(null);
      setIsEditingCompleted(false);
      savedJustNow.current = true;
      if (mounted.current) onSwitchToStep(3);
    } catch (error) {
      const failure = AppError.from(error, {
        fallbackUserMessage: "期首のBSの更新に失敗しました",
        fallbackDeveloperMessage: "steps/opening-bs: updateFiscalPeriod failed",
        statusCode: null,
      });
      if (!mounted.current) {
        notices.show({
          tone: "danger",
          message: `「${currentFiscalPeriod.name}」: ${failure.messageForUser}`,
        });
        return;
      }
      setScreenError(failure);
    } finally {
      setIsSaving(false);
      release();
    }
  };

  return (
    <>
      <FormStyles />
      {dialog}
      {hasUnsavedAmounts ? <AskBeforeLeavingOnBack /> : null}

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 28,
          paddingBottom: 56,
        }}
      >
        {isNotStarted ? (
          <StepCallout tone="warning">
            この手順はまだ進められません。
          </StepCallout>
        ) : null}

        {isPeriodLocked ? (
          <StepCallout tone="info">
            仮締め以降のため変更できません。
          </StepCallout>
        ) : null}

        {!isPeriodLocked && editingLocked ? (
          <StepCallout tone="info">
            {config.editingPolicy.lockedNotice}
          </StepCallout>
        ) : null}

        {!isNotStarted && !isPeriodLocked && !editingLocked ? (
          <OpeningBsSaveNotice
            isSaved={isCompleted}
            isEditing={isEditing}
            canCarryOver={canCarryOver}
            onEdit={() => setIsEditingCompleted(true)}
            onCancel={() => {
              void (async () => {
                if (
                  hasUnsavedAmounts &&
                  !(await confirm(DISCARD_PAGE_INPUT_QUESTION))
                ) {
                  return;
                }
                setAmounts(
                  buildOpeningRowAmounts(balanceSheet, openingBalanceLines),
                );
                setIsEditingCompleted(false);
                setScreenError(null);
              })();
            }}
          />
        ) : null}

        {canCarryOver ? (
          <OpeningBsCarryover
            target={currentFiscalPeriod}
            periods={earlierFiscalPeriods(
              currentFiscalPeriod,
              appState.fiscalPeriods,
            )}
            onStayOnShownStep={onStayOnShownStep}
          />
        ) : null}

        <div className="bk-opening-bs">
          <div className="bk-opening-bs-sections">
            {[
              {
                title: "資産の部",
                labels: padOpeningRowLabels(assetLabels, rowCount),
                key: openingAssetRowKey,
                total: assetTotal,
                accountType: (_label: string): BookAccountType => "asset",
              },
              {
                title: "負債・純資産の部",
                labels: padOpeningRowLabels(liabilityLabels, rowCount),
                key: openingLiabilityRowKey,
                total: liabilityTotal,
                accountType: openingLiabilityRowAccountType,
              },
            ].map((section) => (
              <section key={section.title} aria-label={section.title}>
                <div className="bk-opening-bs-row bk-opening-bs-header">
                  <HeaderCell align="left">{section.title}</HeaderCell>
                  <HeaderCell align="right">金額</HeaderCell>
                </div>
                {section.labels.map((label, index) => {
                  const id = section.key(label);
                  const displayLabel = openingRowDisplayLabel(
                    balanceSheet,
                    label,
                  );
                  return (
                    <div
                      key={index}
                      className={`bk-opening-bs-row${label === "" ? " bk-opening-bs-empty" : ""}`}
                    >
                      <ChipCell
                        label={displayLabel}
                        type={section.accountType(label)}
                      />
                      <AmountCell
                        hasLabel={label !== ""}
                        editable={isEditing}
                        ariaLabel={`${displayLabel} 金額`}
                        rowKey={id}
                        value={amounts[id] ?? ""}
                        onChange={(value) =>
                          setAmounts((previous) => ({
                            ...previous,
                            [id]: value,
                          }))
                        }
                      />
                    </div>
                  );
                })}
                <div className="bk-opening-bs-row bk-opening-bs-total">
                  <TotalLabelCell>合計</TotalLabelCell>
                  <TotalAmountCell>
                    {formatOpeningTotal(section.total)}
                  </TotalAmountCell>
                </div>
              </section>
            ))}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: isNotStarted ? "flex-start" : "flex-end",
          }}
        >
          {isNotStarted ? (
            <StepSecondaryButton onClick={() => onSwitchToStep(1)}>
              前の手順へ
            </StepSecondaryButton>
          ) : editingLocked && !isCompleted ? (
            <LockButton label="保存して次へ" />
          ) : !isEditing ? (
            <StepPrimaryButton
              describedBy={null}
              onClick={() => onSwitchToStep(3)}
              disabled={false}
              variant={null}
              icon={null}
            >
              次の手順へ
            </StepPrimaryButton>
          ) : (
            <StepPrimaryButton
              describedBy={balancesMatch ? null : amountsProblemId}
              onClick={handleSave}
              disabled={isSaving || !balancesMatch}
              variant="success"
              icon={null}
            >
              {isSaving
                ? "保存中…"
                : isCompleted
                  ? "上書き保存"
                  : "保存して次へ"}
            </StepPrimaryButton>
          )}
        </div>

        <FormMessageSlot tone="note" id={null}>
          {!isEditing || fixedAssetGaps.length === 0
            ? null
            : `補助 > 固定資産 では、期首の未償却残高は ${fixedAssetGaps
                .map(
                  ({ label, bookValue }) =>
                    `${openingRowDisplayLabel(balanceSheet, label)} ${formatAmount(bookValue)}`,
                )
                .join("・")} です`}
        </FormMessageSlot>

        <FormMessageSlot tone="error" id={amountsProblemId}>
          {!isEditing
            ? null
            : !amountsAreWhole
              ? "金額は 0 以上の整数で入力してください。元入金はマイナス (△) も入力できます。"
              : !amountsAreSafe
                ? TOO_LARGE_AMOUNT_MESSAGE
                : !balancesMatch
                  ? "資産合計と負債・純資産合計を一致させてください"
                  : null}
        </FormMessageSlot>

        {screenError != null ? (
          <AppErrorText
            error={screenError}
            style={null}
            fallbackUserMessage={null}
          />
        ) : null}
      </div>
    </>
  );
}

function formatOpeningTotal(value: number | null): string {
  return value == null ? "—" : formatAmount(value);
}

function saveNoticeTitle(isSaved: boolean, isEditing: boolean): string {
  if (!isSaved) return "未保存";
  return isEditing ? "編集中" : "保存済み";
}

function saveNoticeText(isSaved: boolean, canCarryOver: boolean): string {
  if (!isSaved) {
    return canCarryOver
      ? "金額を入れて「保存して次へ」を押すか、前の期間から引き継ぐと保存されます。"
      : "金額を入れて「保存して次へ」を押すと保存されます。";
  }
  return canCarryOver
    ? "仮締めまでの間は、いつでも金額を編集したり、前の期間から引き継ぎ直したりできます。"
    : "仮締めまでの間は、いつでも金額を編集できます。";
}

function OpeningBsSaveNotice({
  isSaved,
  isEditing,
  canCarryOver,
  onEdit,
  onCancel,
}: {
  isSaved: boolean;
  isEditing: boolean;
  canCarryOver: boolean;
  onEdit: () => void;
  onCancel: () => void;
}) {
  return (
    <StepCallout tone={isSaved && !isEditing ? "info" : "action"}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div
          style={{
            fontSize: fontSize.base,
            fontWeight: fontWeight.bold,
            color: palette.text,
            lineHeight: 1.5,
          }}
        >
          {saveNoticeTitle(isSaved, isEditing)}
        </div>
        <div
          style={{
            fontSize: fontSize.base,
            color: palette.textSoft,
            lineHeight: 1.6,
          }}
        >
          {saveNoticeText(isSaved, canCarryOver)}
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: 4,
          }}
        >
          <button
            type="button"
            onClick={isEditing ? onCancel : onEdit}
            aria-hidden={isSaved ? undefined : true}
            tabIndex={isSaved ? undefined : -1}
            style={{
              visibility: isSaved ? "visible" : "hidden",
              height: sizes.button.compactHeight,
              minWidth: sizes.button.compactMinWidth,
              padding: "0 14px",
              borderRadius: radii.sm,
              border: `1px solid ${palette.brand}`,
              background: palette.surface,
              color: palette.brand,
              ...typography.control,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: spacing.s8,
            }}
          >
            <span>{isEditing ? "キャンセル" : "編集する"}</span>
          </button>
        </div>
      </div>
    </StepCallout>
  );
}

function HeaderCell({
  children,
  align,
}: {
  children: ReactNode;
  align: "left" | "right";
}) {
  return (
    <div
      style={{
        fontSize: fontSize.xs,
        fontWeight: fontWeight.bold,
        color: palette.text,
        letterSpacing: "0.02em",
        textAlign: align,
      }}
    >
      {children}
    </div>
  );
}

function ChipCell({ label, type }: { label: string; type: BookAccountType }) {
  if (label === "") {
    return <div />;
  }

  return (
    <div>
      <AccountChipCell label={label} type={type} />
    </div>
  );
}

function AmountCell({
  hasLabel,
  editable,
  ariaLabel,
  rowKey,
  value,
  onChange,
}: {
  hasLabel: boolean;
  editable: boolean;
  ariaLabel: string;
  rowKey: string;
  value: string;
  onChange: (raw: string) => void;
}) {
  if (!hasLabel) {
    return <div />;
  }

  return (
    <div style={{ minWidth: 0 }}>
      {editable ? (
        <AmountInput
          invalid={false}
          value={value}
          onChange={onChange}
          ariaLabel={ariaLabel}
          signed={isOpeningCapitalRow(rowKey)}
        />
      ) : (
        <AmountReadOnlyField value={formatOpeningRowAmount(rowKey, value)} />
      )}
    </div>
  );
}

function TotalLabelCell({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        fontSize: fontSize.base,
        fontWeight: fontWeight.bold,
        color: palette.text,
      }}
    >
      {children}
    </div>
  );
}

function TotalAmountCell({ children }: { children: ReactNode }) {
  return (
    <div style={{ minWidth: 0, textAlign: "right" }}>
      <AmountText bold>{children}</AmountText>
    </div>
  );
}
