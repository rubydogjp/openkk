"use client";

import { useEffect, useState } from "react";

import { usePopoverLifecycle } from "../shared/dismissible-layer.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  shadows,
} from "../shared/design-tokens.js";

export const FISCAL_PERIOD_ROW_MENU_LABEL = "その他の操作";

export type FiscalPeriodRowMenuItem = {
  label: string;
  tone: "normal" | "danger";
  run: () => void;
};

const MENU_WIDTH = 200;
const MENU_GAP = 6;
const MENU_PADDING = 6;
const MENU_ITEM_HEIGHT = 38;
const MENU_BORDER = 1;
const VIEWPORT_MARGIN = 8;
const BUTTON_SIZE = 32;

type MenuPlace = { left: number; top: number };

function menuPlaceBeside(anchor: DOMRect, itemCount: number): MenuPlace {
  const height =
    itemCount * MENU_ITEM_HEIGHT + 2 * (MENU_PADDING + MENU_BORDER);
  const below = anchor.bottom + MENU_GAP;
  const fitsBelow = below + height <= window.innerHeight - VIEWPORT_MARGIN;
  return {
    left: Math.max(VIEWPORT_MARGIN, anchor.right - MENU_WIDTH),
    top: fitsBelow
      ? below
      : Math.max(VIEWPORT_MARGIN, anchor.top - MENU_GAP - height),
  };
}

export function FiscalPeriodRowMenu(props: {
  items: readonly FiscalPeriodRowMenuItem[];
}) {
  const [place, setPlace] = useState<MenuPlace | null>(null);
  const open = place != null;
  const { containerRef, popupRef } = usePopoverLifecycle<
    HTMLDivElement,
    HTMLDivElement
  >({
    open,
    onDismiss: () => setPlace(null),
  });

  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      onClick={(event) => event.stopPropagation()}
      style={{ flexShrink: 0, display: "flex" }}
    >
      <button
        type="button"
        aria-label={FISCAL_PERIOD_ROW_MENU_LABEL}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          if (open) {
            setPlace(null);
            return;
          }
          setPlace(
            menuPlaceBeside(
              event.currentTarget.getBoundingClientRect(),
              props.items.length,
            ),
          );
        }}
        style={{
          width: BUTTON_SIZE,
          height: BUTTON_SIZE,
          padding: 0,
          borderRadius: radii.sm,
          border: `1px solid ${palette.borderInput}`,
          background: open ? palette.hoverStrong : palette.surface,
          color: palette.text,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
        }}
      >
        <MoreIcon />
      </button>
      {place != null ? (
        <div
          ref={popupRef}
          role="menu"
          tabIndex={-1}
          style={{
            position: "fixed",
            left: place.left,
            top: place.top,
            zIndex: 60,
            width: MENU_WIDTH,
            boxSizing: "border-box",
            padding: MENU_PADDING,
            borderRadius: radii.md,
            border: `${MENU_BORDER}px solid ${palette.borderStrong}`,
            background: palette.surface,
            boxShadow: shadows.popup,
          }}
        >
          {props.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className="bk-fiscal-period-row-menu-item"
              onClick={() => {
                setPlace(null);
                item.run();
              }}
              style={{
                width: "100%",
                height: MENU_ITEM_HEIGHT,
                padding: "0 10px",
                border: "none",
                borderRadius: radii.sm,
                background: "transparent",
                color: item.tone === "danger" ? palette.danger : palette.text,
                fontSize: fontSize.base,
                fontWeight: fontWeight.bold,
                textAlign: "left",
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MoreIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx={3} cy={8} r={1.5} fill="currentColor" />
      <circle cx={8} cy={8} r={1.5} fill="currentColor" />
      <circle cx={13} cy={8} r={1.5} fill="currentColor" />
    </svg>
  );
}
