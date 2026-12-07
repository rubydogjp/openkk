"use client";

import { useMemo, type ReactNode } from "react";

import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkEntries,
  useOpenkkToday,
} from "../../bindings/index.js";
import {
  deriveSteps,
  buildAnalyticsEntries,
  buildStepTrendPoints,
  type FiscalPeriodPhase,
  type StepItem,
} from "@rubydogjp/openkk-driver";
import { palette } from "../../shared/design-tokens.js";
import { normalizePathname } from "../../shared/pathname.js";
import { StepsPageScreen } from "../../steps/step-page-screen.js";
import { usePathname } from "../../routing/routing.js";

const STEPPER_PASSTHROUGH_PATHS = new Set<string>([
  "/steps/journalizing/analytics",
]);

export function StepsLayout({ children }: { children: ReactNode }) {
  const pathname = normalizePathname(usePathname());
  if (STEPPER_PASSTHROUGH_PATHS.has(pathname)) {
    return <>{children}</>;
  }

  return <StepsStepperHost />;
}

function StepsStepperHost() {
  const appState = useOpenkkAppState();
  const currentFiscalPeriod = appState.currentFiscalPeriod;

  if (currentFiscalPeriod == null) {
    return (
      <section style={{ padding: 24 }}>
        <div style={{ color: palette.textLabel }}>
          {!appState.fiscalPeriodsLoaded
            ? "期間を読み込んでいます"
            : appState.fiscalPeriodLoadError != null
              ? "期間を読み込めませんでした。画面を再読み込みしてください。"
              : "期間を選択してください"}
        </div>
      </section>
    );
  }

  const steps = deriveSteps({
    started: currentFiscalPeriod.phase !== "pre_opening",
    openingBalancesCompleted: currentFiscalPeriod.openingBalancesCompleted,
    hasAnyClosing:
      currentFiscalPeriod.phase === "pre_closing" ||
      currentFiscalPeriod.phase === "post_closing",
    hasFinalClosing: currentFiscalPeriod.phase === "post_closing",
    hasReceivedDocuments: currentFiscalPeriod.documentsReceivedCompleted,
  });

  return (
    <StepsPageScreenWithChart
      steps={steps}
      currentFiscalPeriodId={currentFiscalPeriod.id}
      currentMasterSetId={currentFiscalPeriod.masterSetId}
      currentPhase={currentFiscalPeriod.phase}
      currentStartDate={currentFiscalPeriod.startDate}
      currentEndDate={currentFiscalPeriod.endDate}
    />
  );
}

function StepsPageScreenWithChart({
  steps,
  currentFiscalPeriodId,
  currentMasterSetId,
  currentPhase,
  currentStartDate,
  currentEndDate,
}: {
  steps: StepItem[];
  currentFiscalPeriodId: string;
  currentMasterSetId: string;
  currentPhase: FiscalPeriodPhase;
  currentStartDate: string;
  currentEndDate: string;
}) {
  const entriesState = useOpenkkEntries();
  const assistState = useOpenkkAssist();
  const today = useOpenkkToday();
  const recordsLoaded =
    entriesState.loadError == null &&
    assistState.loadError == null &&
    entriesState.isFiscalPeriodLoaded(currentFiscalPeriodId) &&
    assistState.areFixedAssetsLoaded(currentFiscalPeriodId);
  const trendPoints = useMemo(
    () =>
      buildStepTrendPoints({
        entries: recordsLoaded
          ? buildAnalyticsEntries({
              fiscalPeriodId: currentFiscalPeriodId,
              masterSetId: currentMasterSetId,
              phase: currentPhase,
              periodStartDate: currentStartDate,
              periodEndDate: currentEndDate,
              entries: entriesState.listFiscalPeriodEntries(
                currentFiscalPeriodId,
              ),
              assets: assistState.listFixedAssets(currentFiscalPeriodId),
              carryovers: assistState.listOpeningCarryovers(
                currentFiscalPeriodId,
              ),
            })
          : [],
        startDate: currentStartDate,
        endDate: currentEndDate,
        today,
      }),
    [
      recordsLoaded,
      entriesState,
      assistState,
      today,
      currentFiscalPeriodId,
      currentMasterSetId,
      currentPhase,
      currentStartDate,
      currentEndDate,
    ],
  );
  return (
    <StepsPageScreen
      items={steps}
      trendPoints={trendPoints}
      fiscalPeriodId={currentFiscalPeriodId}
    />
  );
}
