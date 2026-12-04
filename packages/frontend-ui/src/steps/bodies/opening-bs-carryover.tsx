"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  AppError,
  FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE,
  fixedAssetsBlockingCarryover,
  fixedAssetsDifferingFromSource,
  fixedAssetsReplacedByCarryover,
  formatAmount,
  isOpeningCarryoverCandidate,
  parseAmount,
  type EntryRecord,
  type FiscalPeriod,
} from "@rubydogjp/openkk-driver";
import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkEntries,
} from "../../bindings/index.js";
import { AppErrorText } from "../../shared/app-error-text.js";
import { useConfirmDialog } from "../../shared/confirm-dialog.js";
import {
  fontSize,
  fontWeight,
  palette,
  typography,
} from "../../shared/design-tokens.js";
import { useBackStep } from "../../shared/back-step.js";
import { useModalLifecycle } from "../../shared/dismissible-layer.js";
import { DrawerFrame } from "../../shared/drawer-frame.js";
import {
  QUICK_GUIDE_CHOICE_STYLES,
  QuickGuideChoice,
  QuickGuideHeader,
} from "../../entries/quick-guide-panel.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import { CarryCheckboxItem, CheckboxStyles } from "../carry-checkbox.js";
import { StepPrimaryButton, StepSecondaryButton } from "../step-ui.js";
import { announce } from "../../shared/announce.js";
import {
  NAMES_SHOWN_IN_A_MESSAGE,
  namesInAMessage,
} from "../../shared/names-in-a-message.js";

export function differingFixedAssetsMessage(
  names: readonly string[] | null,
): string {
  if (names == null) return "内容が異なるものは上書きされます。";
  return `内容が異なるものは上書きされます (${namesInAMessage(names, NAMES_SHOWN_IN_A_MESSAGE)})。`;
}

export type CarryItems = {
  bs: boolean;
  transfer: boolean;
  fixed: boolean;
};

const CARRY_ITEM_LABELS: Record<keyof CarryItems, string> = {
  bs: "期末のBS → 期首のBS",
  transfer: "期末の振替 → 期首の再振替",
  fixed: "固定資産データ",
};

export function carryItemLabel(
  item: keyof CarryItems,
  fixedAssetsBeforeTarget: number | null,
): string {
  return item === "fixed" &&
    fixedAssetsBeforeTarget != null &&
    fixedAssetsBeforeTarget > 0
    ? `${CARRY_ITEM_LABELS.fixed} (今の ${fixedAssetsBeforeTarget} 件を消して入れ替える)`
    : CARRY_ITEM_LABELS[item];
}

export function defaultCarryItems(
  fixedAssetsBeforeTarget: number | null,
  targetHasReversals: boolean,
): CarryItems {
  return {
    bs: true,
    transfer: !targetHasReversals,
    fixed: fixedAssetsBeforeTarget === 0,
  };
}

export function reversalCandidateLabel(entry: EntryRecord): string {
  const lines = entry.lines
    .map(
      (line) =>
        `${line.side === "debit" ? "借" : "貸"}: ${line.accountName} ${formatAmount(parseAmount(line.amount))}円`,
    )
    .join(" / ");
  return `${entry.date} ${entry.description} (${lines})`;
}

export function isDayBefore(endDate: string, startDate: string): boolean {
  const next = new Date(`${endDate}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10) === startDate;
}

export function earlierFiscalPeriods(
  target: FiscalPeriod,
  periods: FiscalPeriod[],
): FiscalPeriod[] {
  return periods
    .filter(
      (period) => period.id !== target.id && period.endDate < target.startDate,
    )
    .sort((left, right) => right.endDate.localeCompare(left.endDate));
}

export function carryoverRefusal(
  source: FiscalPeriod,
  target: FiscalPeriod,
): string | null {
  if (!isDayBefore(source.endDate, target.startDate)) {
    return `「${source.name}」はすぐ前の期間ではないので、引き継げません`;
  }
  if (source.archiveStatus === "purged") {
    return `「${source.name}」はデータを消した期間なので、引き継げません`;
  }
  if (source.phase !== "post_closing") {
    return `「${source.name}」はまだ本締めしていないので、引き継げません`;
  }
  if (!source.documentsReceivedCompleted) {
    return `「${source.name}」は書類の受け取りが済んでいないので、引き継げません`;
  }
  return null;
}

export type ReversalSourceEntries =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "loaded"; entries: EntryRecord[] };

const LOADING_REVERSAL_SOURCE: ReversalSourceEntries = { kind: "loading" };

export function reversalCandidatesMessage(
  source: ReversalSourceEntries,
  candidateCount: number,
): string | null {
  switch (source.kind) {
    case "loading":
      return "候補の仕訳を読み込んでいます";
    case "failed":
      return "候補の仕訳を読み込めませんでした";
    case "loaded":
      return candidateCount === 0 ? "候補の仕訳はありません" : null;
  }
}

export function canApplyCarryover(
  items: CarryItems,
  source: ReversalSourceEntries,
): boolean {
  const hasSelection = items.bs || items.transfer || items.fixed;
  return hasSelection && (!items.transfer || source.kind === "loaded");
}

export function OpeningBsCarryover({
  target,
  periods,
  onStayOnShownStep,
}: {
  target: FiscalPeriod;
  periods: FiscalPeriod[];
  onStayOnShownStep: (stay: boolean) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <StepSecondaryButton onClick={() => setIsOpen(true)}>
        前の期間から引き継ぐ
      </StepSecondaryButton>
      {isOpen ? (
        <OpeningBsCarryoverDrawer
          target={target}
          periods={periods}
          onStayOnShownStep={onStayOnShownStep}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </div>
  );
}

type CarryoverDrawerStep = "source" | "items";

function OpeningBsCarryoverDrawer({
  target,
  periods,
  onStayOnShownStep,
  onClose,
}: {
  target: FiscalPeriod;
  periods: FiscalPeriod[];
  onStayOnShownStep: (stay: boolean) => void;
  onClose: () => void;
}) {
  const appState = useOpenkkAppState();
  const entriesState = useOpenkkEntries();
  const assist = useOpenkkAssist();
  const { confirm, dialog } = useConfirmDialog();
  const [step, setStep] = useState<CarryoverDrawerStep>("source");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const fixedAssetsBeforeTarget =
    assist.loadError == null && assist.areFixedAssetsLoaded(target.id)
      ? fixedAssetsReplacedByCarryover(
          assist.listFixedAssets(target.id),
          target,
        ).length
      : null;
  const choseFixedAssets = useRef(false);
  const targetHasReversals = target.opening.journals.length > 0;
  const [items, setItems] = useState<CarryItems>(() =>
    defaultCarryItems(fixedAssetsBeforeTarget, targetHasReversals),
  );
  const [reversalEntryIds, setReversalEntryIds] = useState<string[]>([]);
  const [sourceEntries, setSourceEntries] = useState<ReversalSourceEntries>(
    LOADING_REVERSAL_SOURCE,
  );
  const [isApplying, setIsApplying] = useState(false);
  const [screenError, setScreenError] = useState<unknown>(null);
  const applyLock = useRef(new ExclusiveActionLock());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const source = periods.find((period) => period.id === sourceId) ?? null;
  const choosingSource = step === "source" || source == null;
  const loadFiscalPeriodEntries = entriesState.loadFiscalPeriodEntries;
  const journalMaster = entriesState.journalTableMaster;

  const requestDismiss = () => {
    if (applyLock.current.isLocked) return;
    onClose();
  };
  const drawerRef = useModalLifecycle<HTMLElement>(requestDismiss, "layer");
  useBackStep(requestDismiss, () => false);

  useEffect(() => {
    titleRef.current?.focus();
  }, [choosingSource]);

  useEffect(() => {
    if (choseFixedAssets.current) return;
    setItems((current) => ({
      ...current,
      fixed: defaultCarryItems(fixedAssetsBeforeTarget, targetHasReversals)
        .fixed,
    }));
  }, [fixedAssetsBeforeTarget]);

  useEffect(() => {
    setReversalEntryIds([]);
    setSourceEntries(LOADING_REVERSAL_SOURCE);
  }, [sourceId]);

  useEffect(() => {
    if (sourceId == null) return;
    const loadingSourceId = sourceId;
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await loadFiscalPeriodEntries(loadingSourceId);
        if (!cancelled) setSourceEntries({ kind: "loaded", entries: loaded });
      } catch (error) {
        if (cancelled) return;
        setSourceEntries({ kind: "failed" });
        setScreenError(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sourceId, loadFiscalPeriodEntries, journalMaster]);

  const reversalCandidates = useMemo(
    () =>
      sourceEntries.kind === "loaded" && source != null
        ? sourceEntries.entries.filter((entry) =>
            isOpeningCarryoverCandidate(entry, source),
          )
        : [],
    [sourceEntries, source],
  );
  const canApply = canApplyCarryover(items, sourceEntries);
  const candidatesMessage = reversalCandidatesMessage(
    sourceEntries,
    reversalCandidates.length,
  );

  const handleApply = async () => {
    if (source == null || !canApply) return;
    const release = applyLock.current.tryAcquire();
    if (release == null) return;
    try {
      if (
        items.fixed &&
        fixedAssetsBlockingCarryover(assist.listFixedAssets(target.id), target)
          .length > 0
      ) {
        setScreenError(
          new AppError({
            messageForDeveloper:
              "steps/opening-bs-carryover: a disposal recorded in the period blocks carrying fixed assets",
            messageForUser: FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE,
            originalMessage: null,
            statusCode: null,
            code: null,
          }),
        );
        return;
      }
      const differingNames = !items.fixed
        ? []
        : !assist.areFixedAssetsLoaded(target.id)
          ? null
          : await assist.readCarriedFixedAssetsOf(source).then(
              (sourceAssets) =>
                fixedAssetsDifferingFromSource(
                  assist.listFixedAssets(target.id),
                  target,
                  sourceAssets,
                ).map((asset) => asset.name),
              () => null,
            );
      const confirmed = await confirm({
        tone: "danger",
        title: "前の期間からの引き継ぎ",
        body: [
          `「${source.name}」の内容で上書きします。`,
          ...(differingNames == null || differingNames.length > 0
            ? [differingFixedAssetsMessage(differingNames)]
            : []),
        ],
        confirmLabel: "上書きする",
      });
      if (!confirmed) return;
      setIsApplying(true);
      onStayOnShownStep(true);
      await appState.applyCarryoverToFiscalPeriod(target.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: items.bs,
        reversalEntryIds: items.transfer ? reversalEntryIds : null,
        carryFixedAssets: items.fixed,
      });
      setScreenError(null);
      onClose();
      announce(`「${source.name}」から引き継ぎました`);
    } catch (error) {
      onStayOnShownStep(false);
      setScreenError(
        AppError.from(error, {
          fallbackUserMessage: "前の期間からの引き継ぎに失敗しました",
          fallbackDeveloperMessage:
            "steps/opening-bs-carryover: applyCarryover failed",
          statusCode: null,
        }),
      );
    } finally {
      setIsApplying(false);
      release();
    }
  };

  return (
    <>
      {dialog}
      <CheckboxStyles />
      <DrawerFrame
        label="前の期間から引き継ぐ"
        drawerRef={drawerRef}
        onBackdropClick={requestDismiss}
      >
        <style>{QUICK_GUIDE_CHOICE_STYLES}</style>
        <div
          style={{
            flex: 1,
            overflow: "auto",
            padding: "20px 20px 28px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            style={{
              fontSize: fontSize.sm,
              fontWeight: fontWeight.semibold,
              color: palette.textLabel,
            }}
          >
            前の期間から引き継ぐ　{target.name}
          </div>
          <QuickGuideHeader
            title={
              choosingSource
                ? "どの期間から引き継ぎますか？"
                : `「${source.name}」から何を引き継ぎますか？`
            }
            titleRef={titleRef}
            canGoBack={!choosingSource && !isApplying}
            onBack={() => {
              setScreenError(null);
              setStep("source");
            }}
            onClose={requestDismiss}
          />
          {choosingSource ? (
            periods.length === 0 ? (
              <p style={{ margin: 0, color: palette.textSoft }}>
                前の期間がありません
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {periods.map((period) => {
                  const refusal = carryoverRefusal(period, target);
                  return (
                    <QuickGuideChoice
                      key={period.id}
                      title={period.name}
                      subtitle={
                        refusal ?? `${period.startDate} 〜 ${period.endDate}`
                      }
                      disabled={refusal != null}
                      onClick={() => {
                        setSourceId(period.id);
                        setScreenError(null);
                        setStep("items");
                      }}
                    />
                  );
                })}
              </div>
            )
          ) : (
            <>
              <CarrySection
                label="引き継ぎ項目"
                hint="選んだ項目は、今の内容を上書きします。選ばなかった項目はそのまま残ります。"
              >
                {(
                  Object.keys(CARRY_ITEM_LABELS) as Array<keyof CarryItems>
                ).map((key) => (
                  <CarryCheckboxItem
                    key={key}
                    inputId={`opening-carry-${key}`}
                    checked={items[key]}
                    onChange={() => {
                      if (key === "fixed") choseFixedAssets.current = true;
                      setItems((current) => ({
                        ...current,
                        [key]: !current[key],
                      }));
                    }}
                    label={carryItemLabel(key, fixedAssetsBeforeTarget)}
                    disabled={isApplying}
                  />
                ))}
              </CarrySection>
              <CarrySection
                label="再振替する仕訳"
                hint="何も選ばずに引き継ぐと、今の再振替は空になります。"
              >
                {reversalCandidates.map((entry) => (
                  <CarryCheckboxItem
                    key={entry.id}
                    inputId={`opening-reversal-${entry.id}`}
                    checked={reversalEntryIds.includes(entry.id)}
                    onChange={() =>
                      setReversalEntryIds((ids) =>
                        ids.includes(entry.id)
                          ? ids.filter((id) => id !== entry.id)
                          : [...ids, entry.id],
                      )
                    }
                    label={reversalCandidateLabel(entry)}
                    disabled={isApplying || !items.transfer}
                  />
                ))}
                {candidatesMessage}
              </CarrySection>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <StepPrimaryButton
                  describedBy={null}
                  onClick={handleApply}
                  disabled={isApplying || !canApply}
                  variant={null}
                  icon={null}
                >
                  {isApplying ? "引き継ぎ中…" : "引き継いで上書き"}
                </StepPrimaryButton>
              </div>
            </>
          )}
          {screenError != null ? (
            <AppErrorText
              error={screenError}
              style={null}
              fallbackUserMessage={null}
            />
          ) : null}
        </div>
      </DrawerFrame>
    </>
  );
}

function CarrySection({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      style={{ display: "flex", flexDirection: "column", gap: 4 }}
    >
      <div
        style={{
          fontSize: fontSize.sm,
          fontWeight: fontWeight.semibold,
          color: palette.textLabel,
        }}
      >
        {label}
      </div>
      {children}
      <div style={{ ...typography.helper, color: palette.textSoft }}>
        {hint}
      </div>
    </section>
  );
}
