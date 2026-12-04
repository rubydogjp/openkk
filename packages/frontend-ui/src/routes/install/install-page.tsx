"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { usePlatformAdapter, useOpenkkConfig } from "../../bindings/index.js";

import {
  palette,
  fontSize,
  fontWeight,
  fontFamily,
} from "../../shared/design-tokens.js";
import { ExclusiveActionLock } from "../../shared/exclusive-action-lock.js";
import { useRouter } from "../../routing/routing.js";

const INSTALL_AVAILABILITY_TIMEOUT_MS = 2500;

const INSTALL_DESCRIPTION =
  "PC やスマホのホーム画面に追加すると、アイコンからすぐに開けます (インストールせずにブラウザで使うこともできます)。";
const BROWSER_STORAGE_NOTICE =
  "ブラウザのまま使うと、しばらく開かないときなどにブラウザが帳簿のデータを消すことがあるので、ホーム画面 (Mac では Dock) に追加すると安心です。";
const MOVING_FROM_THE_BROWSER_LABEL = "ブラウザで使っていた帳簿を移すとき";
const MOVING_FROM_THE_BROWSER_STEPS =
  "Safari などでは、追加したアプリからブラウザのデータが見えません。ブラウザで期間ごとに「バックアップ」をしてから、アプリの期間の選択の「開く」で 1 つずつ開いてください。";
const STATUS_LINES_RESERVED = 2;
const STATUS_LINE_HEIGHT = 1.8;

type Phase =
  | "checking"
  | "ready"
  | "installing"
  | "installed"
  | "dismissed"
  | "unsupported";

const phaseMessage: Record<Phase, string> = {
  checking: "ホーム画面に追加できるか確かめています",
  ready: "この環境では、下のボタンからホーム画面に追加できます",
  installing: "ブラウザの案内に沿って、ホーム画面への追加を進めてください",
  installed: "ホーム画面に追加済みです (追加したアイコンから起動できます)",
  dismissed:
    "ホーム画面への追加をキャンセルしました (このままブラウザで使えます)",
  unsupported:
    "ブラウザのメニューの「ホーム画面に追加」や「Dock に追加」から追加できます",
};

const installButtonLabel: Record<Phase, string> = {
  checking: "確認中…",
  ready: "ホーム画面に追加",
  installing: "追加しています…",
  installed: "追加済み",
  dismissed: "ホーム画面に追加",
  unsupported: "ホーム画面に追加",
};

export function InstallPage() {
  return <InstallScreen keepsBooksInBrowser={false} />;
}

export function BrowserStorageInstallPage() {
  return <InstallScreen keepsBooksInBrowser />;
}

function InstallScreen({
  keepsBooksInBrowser,
}: {
  keepsBooksInBrowser: boolean;
}) {
  const router = useRouter();
  const openkkConfig = useOpenkkConfig();
  const appInstall = usePlatformAdapter().appInstall;
  const [phase, setPhase] = useState<Phase>("checking");
  const installLock = useRef(new ExclusiveActionLock());

  useEffect(() => {
    const evaluateInstallAvailability = () => {
      const state = appInstall.getState();
      if (state === "installed") {
        setPhase("installed");
        return;
      }
      if (state === "available") {
        setPhase("ready");
      }
    };
    evaluateInstallAvailability();
    const unsubscribe = appInstall.subscribe(evaluateInstallAvailability);

    const unsupportedDetectionTimer = window.setTimeout(() => {
      setPhase((current) => (current === "checking" ? "unsupported" : current));
    }, INSTALL_AVAILABILITY_TIMEOUT_MS);

    return () => {
      unsubscribe();
      window.clearTimeout(unsupportedDetectionTimer);
    };
  }, [appInstall]);

  const offersInstall =
    phase === "checking" || phase === "ready" || phase === "installing";

  async function handleInstall() {
    if (phase !== "ready") return;
    const release = installLock.current.tryAcquire();
    if (release == null) return;
    setPhase("installing");
    try {
      setPhase(await appInstall.request());
    } finally {
      release();
    }
  }

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
        padding: 24,
        textAlign: "center",
        fontFamily: fontFamily.sans,
        color: palette.text,
      }}
    >
      <h1
        style={{
          margin: 0,
          fontSize: fontSize.xl,
          fontWeight: fontWeight.bold,
        }}
      >
        オープン会計をインストール
      </h1>
      <div style={{ fontSize: fontSize.sm, color: palette.textSoft }}>
        {openkkConfig.bundleLabel}
      </div>

      <p
        style={{
          margin: 0,
          maxWidth: 480,
          lineHeight: 1.8,
          color: palette.textSoft,
        }}
      >
        {INSTALL_DESCRIPTION}
      </p>
      <p
        role="status"
        style={{
          margin: "8px 0",
          maxWidth: 480,
          lineHeight: STATUS_LINE_HEIGHT,
          minHeight: `${STATUS_LINES_RESERVED * STATUS_LINE_HEIGHT}em`,
        }}
      >
        {phaseMessage[phase]}
      </p>

      <InstallButton
        onClick={handleInstall}
        disabled={phase !== "ready"}
        secondary={false}
      >
        {installButtonLabel[phase]}
      </InstallButton>
      <InstallButton
        onClick={() => router.push("/")}
        disabled={phase === "installing"}
        secondary={offersInstall}
      >
        {phase === "installed" ? "アプリを開く" : "ブラウザで開く"}
      </InstallButton>
      {keepsBooksInBrowser ? (
        <div
          aria-hidden={phase === "installed"}
          style={{
            visibility: phase === "installed" ? "hidden" : "visible",
            margin: "8px 0 0",
            maxWidth: 480,
            lineHeight: 1.8,
            fontSize: fontSize.sm,
            color: palette.textLabel,
          }}
        >
          <p style={{ margin: 0 }}>{BROWSER_STORAGE_NOTICE}</p>
          <details style={{ marginTop: 4 }}>
            <summary style={{ cursor: "pointer" }}>
              {MOVING_FROM_THE_BROWSER_LABEL}
            </summary>
            <p style={{ margin: "4px 0 0", textAlign: "left" }}>
              {MOVING_FROM_THE_BROWSER_STEPS}
            </p>
          </details>
        </div>
      ) : null}
    </main>
  );
}

function InstallButton({
  children,
  onClick,
  disabled,
  secondary,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled: boolean;
  secondary: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        height: 48,
        padding: "0 28px",
        borderRadius: 12,
        border: `1px solid ${disabled ? palette.borderStrong : palette.brand}`,
        background: disabled
          ? palette.borderStrong
          : secondary
            ? palette.surface
            : palette.brand,
        color: !disabled && secondary ? palette.brand : palette.surface,
        fontSize: fontSize.md,
        fontWeight: fontWeight.bold,
        cursor: disabled ? "default" : "pointer",
      }}
    >
      {children}
    </button>
  );
}
