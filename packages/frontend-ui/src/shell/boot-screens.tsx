"use client";

import { useEffect, useState } from "react";

import { palette, VIEWPORT_HEIGHT } from "../shared/design-tokens.js";

export type OpenkkBootRescueResult = {
  saved: boolean;
  unreadableCount: number;
};

export type OpenkkBootRescue = {
  label: string;
  run: (onWaitingForAnotherTab: () => void) => Promise<OpenkkBootRescueResult>;
};

const SAVED_MESSAGE = "保存しました";
const NOTHING_TO_SAVE_MESSAGE = "保存するデータがありませんでした";
const FAILED_MESSAGE = "保存できませんでした";
const WAITING_FOR_ANOTHER_TAB_MESSAGE =
  "このアプリを開いている別のタブを閉じると、保存します";

const BOOT_RESCUE_ATTRIBUTE_NAME = "data-openkk-boot-rescue";

function bootRescueResultMessage(result: OpenkkBootRescueResult): string {
  if (!result.saved) return NOTHING_TO_SAVE_MESSAGE;
  if (result.unreadableCount === 0) return SAVED_MESSAGE;
  return `${SAVED_MESSAGE}。${result.unreadableCount} 冊は読み出せなかったので入っていません。`;
}

function BootRescues(props: {
  findBootRescues: (() => Promise<OpenkkBootRescue[]>) | null;
}) {
  const { findBootRescues } = props;
  const [rescues, setRescues] = useState<OpenkkBootRescue[]>([]);

  useEffect(() => {
    if (findBootRescues == null) return;
    let cancelled = false;
    document.documentElement.setAttribute(
      BOOT_RESCUE_ATTRIBUTE_NAME,
      "looking",
    );
    findBootRescues().then(
      (found) => {
        if (cancelled) return;
        setRescues(found);
        document.documentElement.setAttribute(
          BOOT_RESCUE_ATTRIBUTE_NAME,
          found.length === 0 ? "none" : "offered",
        );
      },
      (error: unknown) => {
        if (!cancelled) {
          document.documentElement.setAttribute(
            BOOT_RESCUE_ATTRIBUTE_NAME,
            "none",
          );
        }
        console.error(
          "[openkk] the way out of the failed start was not found:",
          error,
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [findBootRescues]);

  if (rescues.length === 0) return null;
  return (
    <div
      style={{
        marginTop: 16,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 12,
      }}
    >
      {rescues.map((rescue) => (
        <BootRescueButton key={rescue.label} rescue={rescue} />
      ))}
    </div>
  );
}

function BootRescueButton(props: { rescue: OpenkkBootRescue }) {
  const { rescue } = props;
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
      }}
    >
      <button
        type="button"
        disabled={running}
        onClick={() => {
          setRunning(true);
          setResult(null);
          rescue
            .run(() => setResult(WAITING_FOR_ANOTHER_TAB_MESSAGE))
            .then(
              (outcome) => {
                setResult(bootRescueResultMessage(outcome));
                setRunning(false);
              },
              (error: unknown) => {
                console.error(
                  "[openkk] the rescue after the failed start failed:",
                  error,
                );
                setResult(FAILED_MESSAGE);
                setRunning(false);
              },
            );
        }}
        style={{
          height: 36,
          padding: "0 14px",
          borderRadius: 6,
          border: "1px solid #994636",
          background: "#ffffff",
          color: "#994636",
          fontSize: 14,
          whiteSpace: "nowrap",
          cursor: running ? "default" : "pointer",
        }}
      >
        {rescue.label}
      </button>
      <span role="status" style={{ minHeight: "1lh" }}>
        {result}
      </span>
    </div>
  );
}

export type BootFailure = "storage_blocked_in_this_window" | "insecure_address";

const BOOT_FAILURE_MESSAGES: Record<BootFailure, string> = {
  storage_blocked_in_this_window:
    "このウィンドウでは帳簿を保存できません。プライベートでない、ふつうのウィンドウで開いてください。",
  insecure_address:
    "このアドレスでは帳簿を保存できません。https のアドレスで開いてください。",
};
const UNKNOWN_BOOT_FAILURE_MESSAGE =
  "データを準備できませんでした。画面を再読み込みしてください。";

export function BootFailedScreen(props: {
  failure: BootFailure | null;
  findBootRescues: (() => Promise<OpenkkBootRescue[]>) | null;
}) {
  return (
    <div style={{ padding: 24, fontSize: 14, color: "#994636" }}>
      <div role="alert">
        {props.failure == null
          ? UNKNOWN_BOOT_FAILURE_MESSAGE
          : BOOT_FAILURE_MESSAGES[props.failure]}
      </div>
      <BootRescues findBootRescues={props.findBootRescues} />
    </div>
  );
}

export function WaitingForAnotherTabScreen() {
  return (
    <div
      role="status"
      style={{ padding: 24, fontSize: 14, color: "#6b7280", lineHeight: 1.8 }}
    >
      このアプリは別のタブで開いています。そのタブを閉じると、ここで自動的に開きます。
    </div>
  );
}

const STARTING_TEXT = "起動しています…";

export function StartingScreen() {
  return (
    <main
      style={{
        minHeight: VIEWPORT_HEIGHT,
        display: "grid",
        placeItems: "center",
        color: palette.textLabel,
      }}
    >
      {STARTING_TEXT}
    </main>
  );
}
