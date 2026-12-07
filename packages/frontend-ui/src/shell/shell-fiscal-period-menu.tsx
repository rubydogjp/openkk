"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useOpenkkAppState, useOpenkkBookFiles } from "../bindings/index.js";

import {
  fontSize,
  fontWeight,
  palette,
  shadows,
} from "../shared/design-tokens.js";
import { usePopoverLifecycle } from "../shared/dismissible-layer.js";
import { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import { CheckIcon, ChevronDownIcon, DownloadIcon } from "../shared/icons.js";
import { useOpenkkNotices } from "../shared/notices/notices.js";
import { SHELL_PALETTE } from "./shell-palette.js";
import { useRouter } from "../routing/routing.js";
import { useLeavePage } from "../shared/leave-guard.js";
import { BACKUP_LABEL, backUpTellingTheResult } from "./backup-notices.js";
import { FISCAL_PERIOD_PICKER_PATH } from "./shell-paths.js";

const MENU_ICON_SIZE = 16;
const MENU_BOTTOM_MARGIN = 12;
const MENU_MIN_HEIGHT = 160;

export function ShellFiscalPeriodMenu(props: {
  pathname: string;
  enabled: boolean;
  onNavigate: () => void;
}) {
  const appState = useOpenkkAppState();
  const router = useRouter();
  const { leavePage, dialog: leaveDialog } = useLeavePage();
  const [menuOpen, setMenuOpen] = useState(false);
  const { containerRef, popupRef } = usePopoverLifecycle<
    HTMLDivElement,
    HTMLDivElement
  >({
    open: menuOpen,
    onDismiss: () => setMenuOpen(false),
  });

  useEffect(() => {
    setMenuOpen(false);
  }, [props.pathname]);

  const [menuMaxHeight, setMenuMaxHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const popup = popupRef.current;
    if (popup == null) return;
    const fit = () =>
      setMenuMaxHeight(
        Math.max(
          MENU_MIN_HEIGHT,
          window.innerHeight -
            popup.getBoundingClientRect().top -
            MENU_BOTTOM_MARGIN,
        ),
      );
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [menuOpen, popupRef]);

  const bookFiles = useOpenkkBookFiles();
  const notices = useOpenkkNotices();
  const backupLock = useRef(new ExclusiveActionLock());
  const currentFiscalPeriodId = appState.currentFiscalPeriodId;
  const backsUpFromMenu =
    bookFiles != null &&
    bookFiles.saveTracking == null &&
    currentFiscalPeriodId != null;

  const handleBackup = () => {
    if (bookFiles == null || currentFiscalPeriodId == null) return;
    setMenuOpen(false);
    backUpTellingTheResult({
      bookFiles,
      fiscalPeriodId: currentFiscalPeriodId,
      lock: backupLock.current,
      showNotice: notices.show,
    });
  };

  const fiscalPeriodLabel = appState.currentFiscalPeriod?.name ?? "期間 未選択";

  return (
    <div
      ref={containerRef}
      style={{ padding: "0 8px 8px", position: "relative" }}
    >
      {leaveDialog}
      <button
        type="button"
        className="bk-fiscal-period-trigger"
        disabled={!props.enabled}
        onClick={() => setMenuOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 10px",
          borderRadius: 8,
          border: "none",
          background: menuOpen ? SHELL_PALETTE.navHoverBg : "transparent",
          cursor: props.enabled ? "pointer" : "default",
          opacity: props.enabled ? 1 : 0.55,
          textAlign: "left",
        }}
      >
        <div
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: fontSize.base,
            fontWeight: fontWeight.semibold,
            color: SHELL_PALETTE.titleColor,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {fiscalPeriodLabel}
        </div>
        {props.enabled ? (
          <ChevronDownIcon size={12} color={SHELL_PALETTE.subtitleColor} />
        ) : null}
      </button>

      {menuOpen ? (
        <div
          ref={popupRef}
          role="menu"
          tabIndex={-1}
          style={{
            position: "absolute",
            left: 8,
            right: 8,
            top: "100%",
            background: palette.surface,
            border: `1px solid ${SHELL_PALETTE.menuBorder}`,
            borderRadius: 12,
            boxShadow: shadows.popup,
            zIndex: 100,
            maxHeight: menuMaxHeight ?? undefined,
            overflowY: "auto",
            overscrollBehavior: "contain",
          }}
        >
          <div
            style={{
              padding: "10px 14px 6px",
              fontSize: fontSize.xs,
              fontWeight: fontWeight.bold,
              color: palette.textLabel,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            期間
          </div>
          {appState.fiscalPeriods.length === 0 ? (
            <div
              style={{
                padding: "8px 14px 12px",
                fontSize: fontSize.sm,
                color: palette.textLabel,
                lineHeight: 1.6,
              }}
            >
              {!appState.fiscalPeriodsLoaded
                ? "期間を読み込んでいます"
                : appState.fiscalPeriodLoadError != null
                  ? "期間を読み込めませんでした。画面を再読み込みしてください。"
                  : "期間がまだありません。下の「期間の選択を開く」から作成してください。"}
            </div>
          ) : (
            <div style={{ padding: "0 0 4px" }}>
              {appState.fiscalPeriods.map((period) => {
                const isCurrent = period.id === appState.currentFiscalPeriodId;
                return (
                  <button
                    key={period.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isCurrent}
                    className="bk-menu-item"
                    onClick={() => {
                      const choose = () => {
                        appState.selectFiscalPeriod(period.id);
                        setMenuOpen(false);
                        props.onNavigate();
                        router.push("/steps");
                      };
                      leavePage(choose);
                    }}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "8px 14px",
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span
                      style={{
                        fontSize: fontSize.base,
                        fontWeight: isCurrent
                          ? fontWeight.bold
                          : fontWeight.medium,
                        color: palette.text,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      {period.name}
                    </span>
                    {isCurrent ? (
                      <CheckIcon size={14} color={palette.brand} />
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
          <div
            style={{
              borderTop: `1px solid ${SHELL_PALETTE.menuDivider}`,
              padding: "4px 0 6px",
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="bk-menu-item"
              onClick={() =>
                leavePage(() => {
                  setMenuOpen(false);
                  props.onNavigate();
                  router.push(FISCAL_PERIOD_PICKER_PATH);
                })
              }
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 14px",
                border: "none",
                background: "transparent",
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <span
                style={{
                  fontSize: fontSize.base,
                  fontWeight: fontWeight.semibold,
                  color: palette.brand,
                }}
              >
                期間の選択を開く
              </span>
            </button>
            {backsUpFromMenu ? (
              <button
                type="button"
                role="menuitem"
                className="bk-menu-item"
                onClick={handleBackup}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 14px",
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <DownloadIcon size={MENU_ICON_SIZE} color={palette.brand} />
                <span
                  style={{
                    fontSize: fontSize.base,
                    fontWeight: fontWeight.semibold,
                    color: palette.brand,
                  }}
                >
                  {BACKUP_LABEL}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
