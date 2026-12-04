"use client";

import { useEffect, useRef } from "react";

const BACK_STEP_KEY = "openkkBackStep";
const OWN_BACK_GIVE_UP_MS = 1000;

let nextBackStepNumber = 0;
let ownBackInFlight = false;
let ownBackLanded = false;
let stepWhereOwnBackLanded: string | null = null;
const stepsOwnBacksLeft = new Set<string>();
let ownBackGiveUp: ReturnType<typeof setTimeout> | null = null;
let afterLeaving: (() => void)[] = [];
const ownBackEvents = new WeakSet<Event>();
const mountedBackSteps = new Set<string>();

function newBackStepId(): string {
  nextBackStepNumber += 1;
  return `${Date.now()}-${nextBackStepNumber}`;
}

function stateObject(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null
    ? (state as Record<string, unknown>)
    : {};
}

function currentBackStepId(): string | null {
  const id = stateObject()[BACK_STEP_KEY];
  return typeof id === "string" ? id : null;
}

function markCurrentEntry(id: string, push: boolean): void {
  const state = { ...stateObject(), [BACK_STEP_KEY]: id };
  if (push) window.history.pushState(state, "", window.location.href);
  else window.history.replaceState(state, "", window.location.href);
}

function stillOnTheLeftOverStepItLanded(landedStep: string | null): boolean {
  return (
    landedStep != null &&
    !mountedBackSteps.has(landedStep) &&
    currentBackStepId() === landedStep
  );
}

function finishOwnBack(): void {
  if (!ownBackInFlight) return;
  if (ownBackGiveUp != null) clearTimeout(ownBackGiveUp);
  ownBackGiveUp = null;
  ownBackInFlight = false;
  const landedStep = stepWhereOwnBackLanded;
  stepWhereOwnBackLanded = null;
  if (stillOnTheLeftOverStepItLanded(landedStep)) {
    goBackOnce();
    return;
  }
  stepsOwnBacksLeft.clear();
  const waiting = afterLeaving;
  afterLeaving = [];
  for (const then of waiting) then();
}

function goBackOnce(): void {
  if (ownBackInFlight) return;
  ownBackInFlight = true;
  ownBackLanded = false;
  const leaving = currentBackStepId();
  if (leaving != null) stepsOwnBacksLeft.add(leaving);
  ownBackGiveUp = setTimeout(finishOwnBack, OWN_BACK_GIVE_UP_MS);
  window.history.back();
}

type HistoryUrl = Parameters<History["replaceState"]>[2];

function samePath(url: HistoryUrl): boolean {
  if (url == null) return true;
  return (
    new URL(url, window.location.href).pathname === window.location.pathname
  );
}

let historyWatched = false;

function watchHistoryOnce(): void {
  if (historyWatched || typeof window === "undefined") return;
  historyWatched = true;
  window.addEventListener("popstate", (event) => {
    if (!ownBackInFlight || ownBackLanded) return;
    const landed = currentBackStepId();
    if (landed != null && stepsOwnBacksLeft.has(landed)) return;
    ownBackLanded = true;
    stepWhereOwnBackLanded = landed;
    ownBackEvents.add(event);
    setTimeout(finishOwnBack, 0);
  });
  const replaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = (state: unknown, unused: string, url) => {
    const id = currentBackStepId();
    const keeping =
      id != null &&
      mountedBackSteps.has(id) &&
      samePath(url) &&
      (state == null || typeof state === "object");
    replaceState(
      keeping ? { ...((state ?? {}) as object), [BACK_STEP_KEY]: id } : state,
      unused,
      url,
    );
  };
}

export function leaveNextBackStep(then: () => void): void {
  watchHistoryOnce();
  const id = currentBackStepId();
  const leavingAnOpenWindow = id != null && mountedBackSteps.has(id);
  if (!ownBackInFlight && !leavingAnOpenWindow) {
    then();
    return;
  }
  afterLeaving.push(then);
  goBackOnce();
}

export function useNextBackStep(onBack: () => void): void {
  watchHistoryOnce();
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const idRef = useRef<string | null>(null);
  idRef.current ??= newBackStepId();

  useEffect(() => {
    const id = idRef.current;
    if (id == null) return;
    mountedBackSteps.add(id);
    const pathnameWhereOpened = window.location.pathname;
    const markEntryOfThisStep = () => {
      if (!mountedBackSteps.has(id)) return;
      const current = currentBackStepId();
      if (current === id) return;
      const takingOverALeftOverStep =
        current != null && !mountedBackSteps.has(current);
      markCurrentEntry(id, !takingOverALeftOverStep);
    };
    if (ownBackInFlight) afterLeaving.push(markEntryOfThisStep);
    else markEntryOfThisStep();
    const handlePopState = (event: PopStateEvent) => {
      if (ownBackEvents.has(event)) return;
      if (currentBackStepId() === id) return;
      if (window.location.pathname !== pathnameWhereOpened) return;
      markCurrentEntry(id, true);
      onBackRef.current();
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      mountedBackSteps.delete(id);
      queueMicrotask(() => {
        if (!mountedBackSteps.has(id) && currentBackStepId() === id) {
          goBackOnce();
        }
      });
    };
  }, []);
}
