"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import {
  fontSize,
  fontWeight,
  palette,
  sizes,
  typography,
} from "../shared/design-tokens.js";
import { useReportWorkInProgress } from "../shared/work-in-progress.js";
import { normalizePathname } from "../shared/pathname.js";
import { ClosingBody } from "./bodies/closing.js";
import { DocumentReceiveBody } from "./bodies/document-receive.js";
import { FiscalPeriodSettingsBody } from "./bodies/fiscal-period-settings.js";
import { JournalizingBody } from "./bodies/journalizing.js";
import { NextFiscalPeriodBody } from "./bodies/next-fiscal-period.js";
import { OpeningBsBody } from "./bodies/opening-bs.js";
import { type StepItem, type StepTrendPoint } from "@rubydogjp/openkk-driver";
import { StatusChip } from "./step-ui.js";
import { usePathname, useRouter } from "../routing/routing.js";
import { useLeavePage } from "../shared/leave-guard.js";

const STEP_PATHS: Record<number, string> = {
  1: "/steps/fiscal-period-settings",
  2: "/steps/opening-bs",
  3: "/steps/journalizing",
  4: "/steps/closing",
  5: "/steps/document-receive",
  6: "/steps/next-fiscal-period",
};

const URL_TO_STEP_NO: Record<string, number> = Object.fromEntries(
  Object.entries(STEP_PATHS).map(([no, path]) => [path, Number(no)]),
);

export function getStepNoForPathname(pathname: string): number | null {
  return URL_TO_STEP_NO[normalizePathname(pathname)] ?? null;
}

export function StepsPageScreen({
  items,
  trendPoints,
  fiscalPeriodId,
}: {
  items: StepItem[];
  trendPoints: StepTrendPoint[];
  fiscalPeriodId: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { leavePage, dialog: leaveDialog } = useLeavePage();

  const currentStepNumber = useMemo<number>(
    () =>
      items.find((step) => step.status === "doing")?.no ??
      items[items.length - 1]?.no ??
      1,
    [items],
  );
  const urlActiveStep = useMemo<number | null>(
    () => getStepNoForPathname(pathname),
    [pathname],
  );
  const activeStepNo = urlActiveStep ?? currentStepNumber;

  const previousCurrentStepRef = useRef<number | null>(null);
  const periodOfPreviousStepRef = useRef<string | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownStepRef = useRef<number | null>(null);
  const stayOnStepRef = useRef<number | null>(null);
  const stayOnShownStep = (stay: boolean) => {
    stayOnStepRef.current = stay ? activeStepNo : null;
  };
  const landingRef = useRef<{ fiscalPeriodId: string; stepNo: number } | null>(
    null,
  );
  const landOnStepWhenOpened = (
    openedFiscalPeriodId: string,
    stepNo: number,
  ) => {
    landingRef.current = { fiscalPeriodId: openedFiscalPeriodId, stepNo };
  };

  useEffect(() => {
    if (stayOnStepRef.current !== urlActiveStep) stayOnStepRef.current = null;
  }, [urlActiveStep]);

  const [bodyBusy, setBodyBusy] = useState(false);
  useReportWorkInProgress(bodyBusy);
  useEffect(() => {
    setBodyBusy(false);
    stayOnStepRef.current = null;
  }, [fiscalPeriodId]);

  useEffect(() => {
    const landing = landingRef.current;
    if (landing?.fiscalPeriodId === fiscalPeriodId && !bodyBusy) {
      landingRef.current = null;
      stayOnStepRef.current = null;
      previousCurrentStepRef.current = currentStepNumber;
      periodOfPreviousStepRef.current = fiscalPeriodId;
      const path = STEP_PATHS[landing.stepNo];
      if (urlActiveStep !== landing.stepNo && path != null) {
        router.replaceKeepingScroll(path);
      }
      return;
    }
    const previousCurrentStep = previousCurrentStepRef.current;
    if (previousCurrentStep === currentStepNumber) return;
    const isFirstSync = previousCurrentStep === null;
    const samePeriod = periodOfPreviousStepRef.current === fiscalPeriodId;
    previousCurrentStepRef.current = currentStepNumber;
    periodOfPreviousStepRef.current = fiscalPeriodId;
    if (isFirstSync) return;
    if (bodyBusy) return;
    const stayingOn = stayOnStepRef.current;
    stayOnStepRef.current = null;
    if (stayingOn != null && stayingOn === urlActiveStep) return;
    const viewsTheStepThatWasCurrent =
      !samePeriod || urlActiveStep === previousCurrentStep;
    if (
      urlActiveStep != null &&
      urlActiveStep !== currentStepNumber &&
      viewsTheStepThatWasCurrent
    ) {
      const path = STEP_PATHS[currentStepNumber];
      if (path != null) router.replaceKeepingScroll(path);
    }
  }, [currentStepNumber, bodyBusy, urlActiveStep, router, fiscalPeriodId]);

  useEffect(() => {
    if (urlActiveStep != null) return;
    const path = STEP_PATHS[currentStepNumber];
    if (path != null) router.replaceKeepingScroll(path);
  }, [urlActiveStep, currentStepNumber, router]);

  useEffect(() => {
    const isFirstShown = shownStepRef.current === null;
    shownStepRef.current = activeStepNo;
    if (!isFirstShown) titleRef.current?.focus({ preventScroll: true });
    let element: HTMLElement | null = mainRef.current?.parentElement ?? null;
    while (element != null) {
      if (element.scrollHeight > element.clientHeight) {
        element.scrollTop = 0;
        return;
      }
      element = element.parentElement;
    }
    window.scrollTo({ top: 0 });
  }, [activeStepNo]);

  const active = items.find((step) => step.no === activeStepNo) ?? items[0];

  function navigateToStep(no: number) {
    const path = STEP_PATHS[no];
    if (path == null) return;
    if (no === activeStepNo) {
      router.replaceKeepingScroll(path);
      return;
    }
    leavePage(() => router.replaceKeepingScroll(path));
  }

  if (active == null) return null;

  return (
    <div ref={mainRef} style={{ minHeight: "100%" }}>
      {leaveDialog}
      <StepperBar
        steps={items}
        activeNo={activeStepNo}
        onSelect={navigateToStep}
      />

      <div
        style={{
          maxWidth: sizes.content.readingMaxWidth,
          margin: "0 auto",
          padding: "24px 24px 96px",
        }}
      >
        <header style={{ marginBottom: 32 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "0 0 10px",
              borderBottom: `1px solid ${palette.hairline}`,
            }}
          >
            <h1
              ref={titleRef}
              tabIndex={-1}
              style={{
                margin: 0,
                outline: "none",
                fontSize: typography.pageTitle.fontSize,
                fontWeight: fontWeight.bold,
                color: palette.text,
                letterSpacing: "-0.01em",
                lineHeight: 1.3,
              }}
            >
              {active.title}
            </h1>
            <StepTitleStatusChip status={active.status} />
          </div>
          <p
            style={{
              margin: "10px 0 0",
              fontSize: fontSize.md,
              color: palette.textSoft,
              lineHeight: 1.7,
            }}
          >
            {active.subtitle}
          </p>
        </header>

        <StepBody
          key={fiscalPeriodId}
          activeStepNo={active.no}
          onSwitchToStep={navigateToStep}
          onBusyChange={setBodyBusy}
          onStayOnShownStep={stayOnShownStep}
          onLandOnStepWhenOpened={landOnStepWhenOpened}
          trendPoints={trendPoints}
        />
      </div>
    </div>
  );
}

function StepTitleStatusChip({ status }: { status: StepItem["status"] }) {
  if (status === "done") return <StatusChip label="完了" tone="success" />;
  if (status === "todo") return <StatusChip label="未着手" tone="muted" />;
  return null;
}

function StepBody({
  activeStepNo,
  onSwitchToStep,
  onBusyChange,
  onStayOnShownStep,
  onLandOnStepWhenOpened,
  trendPoints,
}: {
  activeStepNo: number;
  onSwitchToStep: (no: number) => void;
  onBusyChange: (busy: boolean) => void;
  onStayOnShownStep: (stay: boolean) => void;
  onLandOnStepWhenOpened: (fiscalPeriodId: string, stepNo: number) => void;
  trendPoints: StepTrendPoint[];
}) {
  switch (activeStepNo) {
    case 1:
      return (
        <FiscalPeriodSettingsBody
          onSwitchToStep={onSwitchToStep}
          onStayOnShownStep={onStayOnShownStep}
        />
      );
    case 2:
      return (
        <OpeningBsBody
          onSwitchToStep={onSwitchToStep}
          onStayOnShownStep={onStayOnShownStep}
        />
      );
    case 3:
      return (
        <JournalizingBody
          onSwitchToStep={onSwitchToStep}
          onBusyChange={onBusyChange}
          trendPoints={trendPoints}
        />
      );
    case 4:
      return (
        <ClosingBody
          onSwitchToStep={onSwitchToStep}
          onBusyChange={onBusyChange}
        />
      );
    case 5:
      return <DocumentReceiveBody onSwitchToStep={onSwitchToStep} />;
    case 6:
      return (
        <NextFiscalPeriodBody
          onSwitchToStep={onSwitchToStep}
          onLandOnStepWhenOpened={onLandOnStepWhenOpened}
        />
      );
    default:
      return null;
  }
}

export function StepperBar({
  steps,
  activeNo,
  onSelect,
}: {
  steps: StepItem[];
  activeNo: number;
  onSelect: (no: number) => void;
}) {
  return (
    <div
      className="bk-stepper-bar"
      style={{
        background: palette.surface,
        borderBottom: `1px solid ${palette.borderHeavy}`,
        padding: "16px 24px 19px",
      }}
    >
      <div
        style={{
          maxWidth: sizes.content.controlBarMaxWidth,
          margin: "0 auto",
          display: "grid",
          gridTemplateColumns: "1fr auto",
          alignItems: "center",
          gap: 16,
        }}
      >
        <div
          style={{
            fontSize: typography.dialogTitle.fontSize,
            fontWeight: fontWeight.regular,
            color: palette.text,
            letterSpacing: "0.02em",
            lineHeight: "26px",
            minWidth: 0,
            whiteSpace: "nowrap",
          }}
        >
          手順 {activeNo}
        </div>

        <div className="bk-stepper-dots-full">
          {steps.map((step, index) => (
            <Fragment key={step.no}>
              <StepperDot
                step={step}
                active={step.no === activeNo}
                onClick={() => onSelect(step.no)}
              />
              {index < steps.length - 1 ? <StepperConnector /> : null}
            </Fragment>
          ))}
        </div>
        <div className="bk-stepper-dots-windowed">
          <WindowedStepperDots
            steps={steps}
            activeNo={activeNo}
            onSelect={onSelect}
          />
        </div>
      </div>
    </div>
  );
}

const DOT_GRAY = "#C8C8C8";
const STEP_NUMBER_BACKGROUND = palette.textLabel;
const STEP_STATUS_LABELS: Record<StepItem["status"], string> = {
  done: "完了",
  doing: "作業中",
  todo: "未着手",
};
function StepperDot({
  step,
  active,
  onClick,
}: {
  step: StepItem;
  active: boolean;
  onClick: () => void;
}) {
  const isDoing = step.status === "doing";
  const isDone = step.status === "done";
  const background = isDoing ? palette.text : STEP_NUMBER_BACKGROUND;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`手順 ${step.no} ${step.title} (${STEP_STATUS_LABELS[step.status]})`}
      aria-current={active ? "step" : undefined}
      title={step.title}
      style={{
        position: "relative",
        width: 26,
        height: 26,
        borderRadius: 999,
        background,
        color: palette.surface,
        display: "grid",
        placeItems: "center",
        fontSize: fontSize.sm,
        fontWeight: fontWeight.bold,
        border: "none",
        cursor: "pointer",
        padding: 0,
        flexShrink: 0,
      }}
    >
      {isDone ? <DotCheckIcon /> : step.no}

      {active ? (
        <span
          aria-hidden
          style={{
            position: "absolute",
            top: "calc(100% + 16px)",
            left: "50%",
            transform: "translateX(-50%)",
            width: 26,
            height: 3,
            background: palette.text,
          }}
        />
      ) : null}
    </button>
  );
}

function DotCheckIcon() {
  return (
    <svg
      aria-hidden="true"
      width={12}
      height={12}
      viewBox="0 0 24 24"
      fill="none"
    >
      <polyline
        points="5 12 10 17 19 7"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepperConnector() {
  return (
    <div
      className="bk-stepper-connector"
      style={{
        width: 24,
        height: 2,
        borderRadius: 999,
        background: DOT_GRAY,
        margin: "0 4px",
      }}
    />
  );
}

function WindowedStepperDots({
  steps,
  activeNo,
  onSelect,
}: {
  steps: StepItem[];
  activeNo: number;
  onSelect: (no: number) => void;
}) {
  const activeIndex = steps.findIndex((step) => step.no === activeNo);
  if (activeIndex < 0) return null;
  const previous = activeIndex > 0 ? steps[activeIndex - 1] : null;
  const current = steps[activeIndex];
  const next = activeIndex < steps.length - 1 ? steps[activeIndex + 1] : null;

  const hasMorePrevious = activeIndex > 1;
  const hasMoreNext = activeIndex < steps.length - 2;

  if (current == null) return null;

  return (
    <>
      {hasMorePrevious ? <OverflowMarker /> : null}
      {previous != null ? (
        <StepperDot
          step={previous}
          active={false}
          onClick={() => onSelect(previous.no)}
        />
      ) : (
        <EmptySlot />
      )}
      {previous != null ? <StepperConnector /> : null}
      <StepperDot step={current} active onClick={() => onSelect(current.no)} />
      {next != null ? <StepperConnector /> : null}
      {next != null ? (
        <StepperDot
          step={next}
          active={false}
          onClick={() => onSelect(next.no)}
        />
      ) : (
        <EmptySlot />
      )}
      {hasMoreNext ? <OverflowMarker /> : null}
    </>
  );
}

function EmptySlot() {
  return <div style={{ width: 26, height: 26, flexShrink: 0 }} />;
}

function OverflowMarker() {
  return (
    <div
      style={{
        width: 16,
        height: 2,
        borderRadius: 999,
        background: DOT_GRAY,
        flexShrink: 0,
      }}
    />
  );
}
