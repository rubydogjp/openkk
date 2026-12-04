"use client";

import type { ReactNode, RefObject } from "react";

import { palette, shadows, sizes, VIEWPORT_HEIGHT } from "./design-tokens.js";
import { ignoringRepeatedClicks } from "./repeated-clicks.js";

export const DRAWER_SLIDE_IN_ANIMATION =
  "bk-drawer-slide-in 220ms cubic-bezier(0.2, 0, 0, 1)";

export const DRAWER_SLIDE_IN_KEYFRAMES = `
  @keyframes bk-drawer-slide-in {
    from { transform: translateX(100%); }
    to { transform: translateX(0); }
  }
`;

const DRAWER_BACKDROP_Z_INDEX = 9000;
const DRAWER_Z_INDEX = 9002;

export function DrawerFrame(props: {
  label: string;
  drawerRef: RefObject<HTMLElement | null>;
  onBackdropClick: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <div
        onClick={ignoringRepeatedClicks(props.onBackdropClick)}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(15, 23, 42, 0.32)",
          zIndex: DRAWER_BACKDROP_Z_INDEX,
        }}
      />
      <aside
        ref={props.drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        tabIndex={-1}
        className="bk-drawer"
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          width: sizes.drawer.width,
          maxWidth: "100vw",
          height: VIEWPORT_HEIGHT,
          background: palette.surface,
          zIndex: DRAWER_Z_INDEX,
          boxShadow: shadows.drawer,
          outline: "none",
          display: "flex",
          flexDirection: "column",
          animation: DRAWER_SLIDE_IN_ANIMATION,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <style>{DRAWER_SLIDE_IN_KEYFRAMES}</style>
        {props.children}
      </aside>
    </>
  );
}
