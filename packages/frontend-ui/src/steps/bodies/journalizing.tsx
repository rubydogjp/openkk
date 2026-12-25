"use client";

import { useEffect, useRef, useState } from "react";

import {
  AppError,
  cashShortageMessage,
  firstCashShortage,
  fixedAssetPurchaseMismatches,
  fixedAssetPurchaseMismatchMessage,
  isFiscalPeriodUnfinished,
  unfinishedPeriodNotice,
  usualPreClosingTimeOf,
  type StepTrendPoint,
} from "@rubydogjp/openkk-driver";
import { AppErrorText } from "../../shared/app-error-text.js";
import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkCallout,
  useOpenkkClosing,
  useOpenkkConfig,
  useOpenkkEntries,
  useOpenkkToday,
} from "../../bindings/index.js";
import { fontSize, fontWeight, palette } from "../../shared/design-tokens.js";
import { useConfirmDialog } from "../../shared/confirm-dialog.js";
import { LockButton } from "../../shared/locked-action.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import {
  JournalizingNotStartedTrendChart,
  JournalizingCompletedTrendChart,
  JournalizingCurrentTrendChart,
} from "../step-trend-charts.js";
import {
  StepCallout,
  StepPrimaryButton,
  StepSecondaryButton,
  StepSectionLabel,
  StepSpacer,
} from "../step-ui.js";
import { useRouter } from "../../routing/routing.js";
import { usePeriodScopedError } from "../period-scoped-error.js";
import { announce } from "../../shared/announce.js";

const MONTHLY_TREND_HEADING = "月ごとの推移";
const FIXED_ASSETS_SCREEN = "補助 > 固定資産";

export function JournalizingBody({
  onSwitchToStep,
  onBusyChange,
  trendPoints,
}: {
  onSwitchToStep: (no: number) => void;
  onBusyChange: (busy: boolean) => void;
  trendPoints: StepTrendPoint[];
}) {
  const router = useRouter();
  const config = useOpenkkConfig();
  const today = useOpenkkToday();
  const appState = useOpenkkAppState();
  const closingApi = useOpenkkClosing();
  const preClosingHint = useOpenkkCallout("stepJournalizingPreClosingHint");
  const entriesState = useOpenkkEntries();
  const assistState = useOpenkkAssist();
  const currentFiscalPeriod = appState.currentFiscalPeriod;
  const records =
    currentFiscalPeriod == null ||
    !entriesState.isFiscalPeriodLoaded(currentFiscalPeriod.id) ||
    !assistState.areFixedAssetsLoaded(currentFiscalPeriod.id)
      ? null
      : {
          fiscalPeriod: currentFiscalPeriod,
          entries: entriesState.listFiscalPeriodEntries(currentFiscalPeriod.id),
          assets: assistState.listFixedAssets(currentFiscalPeriod.id),
          carryovers: assistState.listOpeningCarryovers(currentFiscalPeriod.id),
        };
  const purchaseMismatchNotice =
    records == null
      ? []
      : fixedAssetPurchaseMismatchMessage(
          fixedAssetPurchaseMismatches({
            assets: records.assets,
            entries: records.entries,
            periodStartDate: records.fiscalPeriod.startDate,
          }),
          FIXED_ASSETS_SCREEN,
        );
  const cashShortage = records == null ? null : firstCashShortage(records);
  const [screenError, setScreenError] = usePeriodScopedError(
    currentFiscalPeriod?.id ?? null,
  );

  const isPreClosed =
    currentFiscalPeriod?.phase === "pre_closing" ||
    currentFiscalPeriod?.phase === "post_closing";
  const preClosedSectionRef = useRef<HTMLElement>(null);
  const [preClosedFocusPending, setPreClosedFocusPending] = useState(false);
  useEffect(() => {
    if (!isPreClosed || !preClosedFocusPending) return;
    preClosedSectionRef.current?.focus();
    setPreClosedFocusPending(false);
  }, [isPreClosed, preClosedFocusPending]);
  useEffect(() => {
    if (isPreClosed) onBusyChange(false);
  }, [isPreClosed, onBusyChange]);
  useEffect(() => {
    return () => onBusyChange(false);
  }, [onBusyChange]);
  const { confirm, dialog } = useConfirmDialog();
  const preClosingLock = useRef(new ExclusiveActionLock());
  const editingLocked = config.editingPolicy.locked;

  if (currentFiscalPeriod == null) {
    return (
      <div style={{ color: palette.textLabel }}>期間を選択してください</div>
    );
  }

  if (
    currentFiscalPeriod.phase === "pre_opening" ||
    !currentFiscalPeriod.openingBalancesCompleted
  ) {
    return (
      <>
        <StepCallout tone="warning">この手順はまだ進められません。</StepCallout>
        <StepSpacer height={null} />
        <section>
          <StepSectionLabel>{MONTHLY_TREND_HEADING}</StepSectionLabel>
          <JournalizingNotStartedTrendChart points={trendPoints} />
        </section>
        <div
          style={{
            marginTop: 16,
            display: "flex",
            justifyContent: "flex-start",
          }}
        >
          <StepSecondaryButton onClick={() => onSwitchToStep(2)}>
            前の手順へ
          </StepSecondaryButton>
        </div>
      </>
    );
  }

  const isUnfinished = isFiscalPeriodUnfinished(
    currentFiscalPeriod.endDate,
    today,
  );
  const usualPreClosingTime = usualPreClosingTimeOf(
    currentFiscalPeriod.endDate,
  );

  const handleRunPreClosing = async () => {
    const release = preClosingLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "success",
        title: "仮締め",
        body: ["今期の取引記録をロックします (あとで解除できます)。"],
        confirmLabel: "実行する",
      });
      if (!confirmed) return;
      if (isUnfinished) {
        const forceConfirmed = await confirm({
          tone: "danger",
          title: "終わる前の仮締め",
          body: [unfinishedPeriodNotice(currentFiscalPeriod.endDate)],
          confirmLabel: "終わる前に仮締めする",
        });
        if (!forceConfirmed) return;
      }
      onBusyChange(true);
      try {
        await closingApi.runPreClosing(currentFiscalPeriod.id);
        setScreenError(null);
        setPreClosedFocusPending(true);
        announce("仮締めしました");
      } catch (error) {
        onBusyChange(false);
        setScreenError(
          AppError.from(error, {
            fallbackUserMessage: "仮締めできませんでした",
            fallbackDeveloperMessage: "steps/journalizing: pre-closing failed",
            statusCode: null,
          }),
        );
      }
    } finally {
      release();
    }
  };

  return (
    <>
      {dialog}

      {isPreClosed ? (
        <section
          ref={preClosedSectionRef}
          tabIndex={-1}
          aria-label="記録終了"
          style={{ outline: "none" }}
        >
          <StepSectionLabel>記録終了</StepSectionLabel>
          {trendPoints.length > 0 ? (
            <JournalizingCompletedTrendChart points={trendPoints} />
          ) : null}
          <div
            style={{
              marginTop: 16,
              display: "flex",
              justifyContent: "flex-end",
            }}
          >
            <StepPrimaryButton
              describedBy={null}
              onClick={() => onSwitchToStep(4)}
              disabled={false}
              variant={null}
              icon={null}
            >
              次の手順へ
            </StepPrimaryButton>
          </div>
        </section>
      ) : (
        <>
          <StepCallout tone="action">
            <div style={{ fontWeight: fontWeight.bold, color: palette.text }}>
              ヒント
            </div>
            <div>
              {editingLocked
                ? "記録された取引を「仕訳」で確認できます。"
                : "この期間の取引を「仕訳」で入力してください。"}
            </div>
          </StepCallout>

          {trendPoints.length > 0 ? (
            <>
              <StepSpacer height={null} />
              <section>
                <StepSectionLabel>{MONTHLY_TREND_HEADING}</StepSectionLabel>
                <JournalizingCurrentTrendChart points={trendPoints} />
              </section>
            </>
          ) : null}

          <div
            style={{
              marginTop: 16,
              display: "flex",
              justifyContent: "flex-end",
            }}
          >
            <StepPrimaryButton
              describedBy={null}
              onClick={() => router.push("/entries")}
              disabled={false}
              variant={null}
              icon={null}
            >
              仕訳へ移動
            </StepPrimaryButton>
          </div>

          <StepSpacer height={null} />
          <section>
            <StepSectionLabel>記録を終了</StepSectionLabel>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {!editingLocked ? (
                <div
                  style={{
                    fontSize: fontSize.base,
                    color: palette.textSoft,
                    lineHeight: 1.75,
                  }}
                >
                  {`${usualPreClosingTime}に今期の取引が全て確定したら仮締めを実行してください。`}
                </div>
              ) : null}
              {!editingLocked && purchaseMismatchNotice.length > 0 ? (
                <StepCallout tone="warning">
                  {purchaseMismatchNotice.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </StepCallout>
              ) : null}
              {!editingLocked && cashShortage != null ? (
                <StepCallout tone="warning">
                  {cashShortageMessage(cashShortage)}
                </StepCallout>
              ) : null}
              {preClosingHint != null ? (
                <StepCallout tone="info">{preClosingHint}</StepCallout>
              ) : null}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                {editingLocked ? (
                  <LockButton label="仮締めを実行" />
                ) : isUnfinished ? (
                  <StepSecondaryButton onClick={handleRunPreClosing}>
                    仮締めを実行
                  </StepSecondaryButton>
                ) : (
                  <StepPrimaryButton
                    describedBy={null}
                    onClick={handleRunPreClosing}
                    disabled={false}
                    variant="success"
                    icon={null}
                  >
                    仮締めを実行
                  </StepPrimaryButton>
                )}
              </div>
            </div>
          </section>
        </>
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
