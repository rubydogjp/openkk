"use client";

import { fontSize, fontWeight, palette } from "./design-tokens.js";

export function SummaryRow(props: {
  label: string;
  value: string;
  divider: boolean;
}) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "104px 1fr",
        minHeight: 42,
        borderTop: props.divider
          ? `1px solid ${palette.borderSubtle}`
          : undefined,
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          background: palette.headerSurface,
          color: palette.textLabel,
          fontSize: fontSize.sm,
          fontWeight: fontWeight.bold,
        }}
      >
        {props.label}
      </div>
      <div
        style={{
          padding: "10px 12px",
          color: palette.text,
          fontSize: fontSize.base,
          fontWeight: fontWeight.medium,
          overflowWrap: "anywhere",
          minWidth: 0,
        }}
      >
        {props.value}
      </div>
    </div>
  );
}
