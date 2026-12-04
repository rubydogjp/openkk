"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import {
  fontSize,
  fontWeight,
  palette,
  radii,
  shadows,
  sizes,
  NOTICE_MIN_HEIGHT_PX,
} from "../design-tokens.js";
import {
  CheckCircleFilledIcon,
  CloseIcon,
  CrossCircleFilledIcon,
  WarningTriangleFilledIcon,
} from "../icons.js";
import type { Notice, NoticeBoard, NoticeTone } from "./notice-board.js";

const NOTICE_ICON_SIZE = 20;
const NOTICE_CLOSE_MARK_SIZE = 16;
const NOTICE_MAX_WIDTH = 560;
const WARNING_ICON_COLORS = {
  fill: "#FACC15",
  edge: "#A16207",
  mark: "#422006",
};
const NO_NOTICES: ReadonlyArray<Notice> = [];
const PAGE_CONTENT_SELECTOR = ".bk-shell-content";
const NOTICE_CLOSE_SELECTOR = ".bk-notice-close";
const OPEN_MODAL_SELECTOR = '[aria-modal="true"]';
const FOCUSABLE_ONLY_NOW = "-1";

export type FocusAfterClosingANotice = "next-close" | "page" | "where-it-is";

export function focusAfterClosingANotice(state: {
  byKeyboard: boolean;
  focusWasInLayer: boolean;
  anotherNoticeCanBeClosed: boolean;
  aModalWindowIsOpen: boolean;
}): FocusAfterClosingANotice {
  if (!state.byKeyboard || !state.focusWasInLayer) return "where-it-is";
  if (state.anotherNoticeCanBeClosed) return "next-close";
  if (state.aModalWindowIsOpen) return "where-it-is";
  return "page";
}

function focusPageContent(): void {
  const content = document.querySelector<HTMLElement>(PAGE_CONTENT_SELECTOR);
  if (content == null) return;
  content.setAttribute("tabindex", FOCUSABLE_ONLY_NOW);
  content.addEventListener("blur", () => content.removeAttribute("tabindex"), {
    once: true,
  });
  content.focus({ preventScroll: true });
}
function NoticeToneIcon(props: { tone: NoticeTone }) {
  switch (props.tone) {
    case "success":
      return (
        <CheckCircleFilledIcon
          size={NOTICE_ICON_SIZE}
          color={palette.success}
          markColor={palette.surface}
        />
      );
    case "warning":
      return (
        <WarningTriangleFilledIcon
          size={NOTICE_ICON_SIZE}
          color={WARNING_ICON_COLORS.fill}
          edgeColor={WARNING_ICON_COLORS.edge}
          markColor={WARNING_ICON_COLORS.mark}
        />
      );
    case "danger":
      return (
        <CrossCircleFilledIcon
          size={NOTICE_ICON_SIZE}
          color={palette.danger}
          markColor={palette.surface}
        />
      );
  }
}

function NoticeCard(props: {
  notice: Notice;
  onDismiss: (byKeyboard: boolean) => void;
  onHold: () => () => void;
}) {
  const { notice } = props;
  const releaseHover = useRef<(() => void) | null>(null);
  const releaseFocus = useRef<(() => void) | null>(null);
  const holdWith = (slot: { current: (() => void) | null }) => {
    if (slot.current == null) slot.current = props.onHold();
  };
  const releaseWith = (slot: { current: (() => void) | null }) => {
    slot.current?.();
    slot.current = null;
  };
  useEffect(
    () => () => {
      releaseWith(releaseHover);
      releaseWith(releaseFocus);
    },
    [],
  );
  const endsWithControl = notice.action != null || notice.closable;
  return (
    <div
      role={notice.tone === "danger" ? "alert" : "status"}
      data-notice-tone={notice.tone}
      onMouseEnter={() => holdWith(releaseHover)}
      onMouseLeave={() => releaseWith(releaseHover)}
      onFocus={() => holdWith(releaseFocus)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          releaseWith(releaseFocus);
        }
      }}
      style={{
        pointerEvents: "auto",
        width: "100%",
        maxWidth: NOTICE_MAX_WIDTH,
        minHeight: NOTICE_MIN_HEIGHT_PX,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: endsWithControl ? "5px 6px 5px 14px" : "5px 14px",
        background: palette.surface,
        color: palette.text,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: radii.sm,
        boxShadow: shadows.popup,
        fontSize: fontSize.md,
        lineHeight: 1.45,
      }}
    >
      <span style={{ flexShrink: 0, display: "flex" }}>
        <NoticeToneIcon tone={notice.tone} />
      </span>
      <span style={{ flex: 1, minWidth: 0, padding: "5px 0" }}>
        {notice.message}
      </span>
      {notice.action != null ? (
        <button
          type="button"
          className="bk-notice-action"
          onClick={notice.action.run}
          style={{
            flexShrink: 0,
            minWidth: sizes.button.compactMinWidth,
            padding: "0 14px",
            borderRadius: radii.sm,
            border: `1px solid ${palette.borderStrong}`,
            color: palette.text,
            fontSize: fontSize.base,
            fontWeight: fontWeight.semibold,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {notice.action.label}
        </button>
      ) : null}
      {notice.closable ? (
        <button
          type="button"
          className="bk-notice-close"
          aria-label="閉じる"
          onClick={(event) => props.onDismiss(event.detail === 0)}
          style={{
            flexShrink: 0,
            display: "grid",
            placeItems: "center",
            padding: 0,
            border: "none",
            borderRadius: radii.sm,
            cursor: "pointer",
          }}
        >
          <CloseIcon size={NOTICE_CLOSE_MARK_SIZE} color={palette.textLabel} />
        </button>
      ) : null}
    </div>
  );
}

export function NoticeStack(props: {
  notices: ReadonlyArray<Notice>;
  onDismiss: (key: string) => void;
  onHold: () => () => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const dismissKeepingFocus = (key: string, byKeyboard: boolean) => {
    const layer = layerRef.current;
    const focusWasInLayer = layer?.contains(document.activeElement) ?? false;
    props.onDismiss(key);
    if (!byKeyboard || !focusWasInLayer) return;
    requestAnimationFrame(() => {
      const nextClose = layer?.querySelector<HTMLElement>(
        NOTICE_CLOSE_SELECTOR,
      );
      const target = focusAfterClosingANotice({
        byKeyboard,
        focusWasInLayer,
        anotherNoticeCanBeClosed: nextClose != null,
        aModalWindowIsOpen: document.querySelector(OPEN_MODAL_SELECTOR) != null,
      });
      if (target === "next-close") nextClose?.focus({ preventScroll: true });
      if (target === "page") focusPageContent();
    });
  };
  return (
    <div ref={layerRef} className="bk-notice-layer" aria-live="polite">
      {props.notices.map((notice) => (
        <NoticeCard
          key={notice.key}
          notice={notice}
          onDismiss={(byKeyboard) =>
            dismissKeepingFocus(notice.key, byKeyboard)
          }
          onHold={props.onHold}
        />
      ))}
    </div>
  );
}

export function NoticeLayer(props: { board: NoticeBoard }) {
  const { board } = props;
  const notices = useSyncExternalStore(
    board.subscribe,
    board.getState,
    () => NO_NOTICES,
  );
  return (
    <NoticeStack
      notices={notices}
      onDismiss={board.dismiss}
      onHold={board.hold}
    />
  );
}
