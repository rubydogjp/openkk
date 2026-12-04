"use client";

import type { ReactNode } from "react";

import { fontSize, fontWeight } from "../shared/design-tokens.js";
import {
  AssistIcon,
  JournalIcon,
  StepsIcon,
  type IconProps,
} from "../shared/icons.js";
import { SHELL_PALETTE } from "./shell-palette.js";
import { Link, useRouter } from "../routing/routing.js";
import { hasUnsavedPageInput, useLeavePage } from "../shared/leave-guard.js";

type NavEntry = {
  href: string;
  label: string;
  Icon: (props: IconProps) => ReactNode;
};

const navItems: NavEntry[] = [
  { href: "/steps", label: "手順", Icon: StepsIcon },
  { href: "/entries", label: "仕訳", Icon: JournalIcon },
  { href: "/assist", label: "補助", Icon: AssistIcon },
];

export function ShellNav(props: {
  pathname: string;
  enabled: boolean;
  onNavigate: () => void;
}) {
  const { pathname, enabled } = props;
  const router = useRouter();
  const { leavePage, dialog } = useLeavePage();
  return (
    <div style={{ padding: "6px 8px 0", display: "grid", gap: 2 }}>
      {dialog}
      {navItems.map((item) => {
        const selected =
          enabled &&
          (pathname === item.href || pathname.startsWith(`${item.href}/`));
        const commonStyle = {
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          borderRadius: 8,
          background: selected ? SHELL_PALETTE.navActiveBg : "transparent",
          color: selected ? SHELL_PALETTE.navActiveText : SHELL_PALETTE.navText,
          fontSize: fontSize.base,
          fontWeight: selected ? fontWeight.bold : fontWeight.medium,
          textDecoration: "none",
          opacity: enabled ? 1 : 0.45,
        };
        if (!enabled) {
          return (
            <span
              key={item.href}
              role="link"
              aria-disabled="true"
              style={{ ...commonStyle, cursor: "default" }}
            >
              <item.Icon size={16} color={SHELL_PALETTE.navIcon} />
              <span>{item.label}</span>
            </span>
          );
        }
        return (
          <div
            key={item.href}
            onClick={props.onNavigate}
            onClickCapture={(event) => {
              if (pathname === item.href || !hasUnsavedPageInput()) return;
              event.preventDefault();
              event.stopPropagation();
              leavePage(() => {
                props.onNavigate();
                router.push(item.href);
              });
            }}
          >
            <Link
              href={item.href}
              ariaCurrent={selected ? "page" : null}
              className={selected ? "bk-nav-item-active" : "bk-nav-item"}
              style={{ ...commonStyle, cursor: "pointer" }}
            >
              <item.Icon
                size={16}
                color={
                  selected ? SHELL_PALETTE.navIconActive : SHELL_PALETTE.navIcon
                }
              />
              <span>{item.label}</span>
            </Link>
          </div>
        );
      })}
    </div>
  );
}
