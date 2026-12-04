"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createOpenkkDriver } from "@rubydogjp/openkk-driver";
import {
  BootFailedScreen,
  BrandConfigProvider,
  hasUnsavedInput,
  OpenkkCalloutsProvider,
  OpenkkDriverProvider,
  OpenkkRoutingProvider,
  StartingScreen,
  WaitingForAnotherTabScreen,
  WorkInProgressProvider,
} from "@rubydogjp/openkk-frontend-ui";
import { browserPlatformAdapter } from "@rubydogjp/openkk-browser-adapter";

import type {
  OpenkkBundleDependencies,
  OpenkkBundleRuntime,
} from "./bundle-runtime.js";
import { nextRouting } from "./next-routing.js";
import { useOfflineCache } from "./offline-cache.js";

const BOOT_PHASE_ATTRIBUTE_NAME = "data-openkk-boot";
const BOOK_STORAGE_ATTRIBUTE_NAME = "data-openkk-storage";

type OpenkkBootPhase =
  "starting" | "waiting-for-another-tab" | "ready" | "failed";

export function OpenkkAppProviders(props: {
  runtime: OpenkkBundleRuntime;
  children: ReactNode;
}) {
  const { runtime } = props;
  const [dependencies, setDependencies] =
    useState<OpenkkBundleDependencies | null>(null);
  const driver = useMemo(
    () =>
      dependencies == null
        ? null
        : createOpenkkDriver(runtime.config, {
            backend: dependencies.backend,
            platform: browserPlatformAdapter,
            createBookFiles: dependencies.createBookFiles,
          }),
    [dependencies, runtime.config],
  );
  const saveTracking = driver?.bookFiles?.saveTracking ?? null;
  const [bootError, setBootError] = useState<unknown>(null);
  const [waitingForAnotherTab, setWaitingForAnotherTab] = useState(false);
  const bootPhase: OpenkkBootPhase =
    bootError != null
      ? "failed"
      : dependencies != null
        ? "ready"
        : waitingForAnotherTab
          ? "waiting-for-another-tab"
          : "starting";

  useEffect(() => {
    document.documentElement.setAttribute(BOOT_PHASE_ATTRIBUTE_NAME, bootPhase);
  }, [bootPhase]);

  useEffect(() => {
    if (dependencies != null) return;

    let cancelled = false;
    void (async () => {
      try {
        const created = await runtime.createDependencies({
          onWaitingForAnotherTab: () => {
            if (!cancelled) setWaitingForAnotherTab(true);
          },
        });
        if (cancelled) return;
        setWaitingForAnotherTab(false);
        setDependencies(created);
      } catch (error) {
        if (cancelled) return;
        console.error("[openkk] backend init failed:", error);
        setBootError(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dependencies, runtime]);

  useOfflineCache(runtime.registerServiceWorker);

  useEffect(() => {
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (
        hasUnsavedInput() ||
        (saveTracking != null && saveTracking.getStorageStatus() !== "saved")
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [saveTracking]);

  useEffect(() => {
    if (saveTracking == null) return;
    const root = document.documentElement;
    const showStatus = () =>
      root.setAttribute(
        BOOK_STORAGE_ATTRIBUTE_NAME,
        saveTracking.getStorageStatus(),
      );
    showStatus();
    const unsubscribe = saveTracking.subscribe(showStatus);
    return () => {
      unsubscribe();
      root.removeAttribute(BOOK_STORAGE_ATTRIBUTE_NAME);
    };
  }, [saveTracking]);

  if (bootError != null) {
    return (
      <BootFailedScreen
        failure={runtime.bootFailureOf?.(bootError) ?? null}
        findBootRescues={runtime.findBootRescues}
      />
    );
  }

  if (waitingForAnotherTab && driver == null) {
    return <WaitingForAnotherTabScreen />;
  }

  if (driver == null) return <StartingScreen />;

  return (
    <OpenkkRoutingProvider routing={nextRouting}>
      <BrandConfigProvider config={runtime.brandConfig}>
        <OpenkkCalloutsProvider slots={runtime.calloutSlots}>
          <OpenkkDriverProvider driver={driver}>
            <WorkInProgressProvider>{props.children}</WorkInProgressProvider>
          </OpenkkDriverProvider>
        </OpenkkCalloutsProvider>
      </BrandConfigProvider>
    </OpenkkRoutingProvider>
  );
}
