"use client";

import { useState, type ReactNode } from "react";

import {
  formatAmount,
  isWholeAmountText,
  normalizeAmountInput,
  startsWithNegativeAmountSign,
} from "@rubydogjp/openkk-driver";

import {
  fontFamily,
  fontWeight,
  palette,
  radii,
  sizes,
  typography,
} from "./design-tokens.js";

const AMOUNT_FONT = {
  ...typography.amount,
  fontFamily: fontFamily.mono,
  fontVariantNumeric: "tabular-nums" as const,
  textAlign: "right" as const,
};

export function AmountText({
  children,
  bold,
}: {
  children: ReactNode;
  bold: boolean;
}) {
  return (
    <span
      style={{
        ...AMOUNT_FONT,
        fontWeight: bold ? fontWeight.bold : fontWeight.semibold,
        color: palette.text,
        display: "inline-block",
      }}
    >
      {children}
    </span>
  );
}

export function AmountInput({
  value,
  onChange,
  ariaLabel,
  signed,
  invalid,
}: {
  value: string;
  onChange: (raw: string) => void;
  ariaLabel: string | null;
  signed: boolean;
  invalid: boolean;
}) {
  const [typedText, setTypedText] = useState<string | null>(null);
  const showsTypedText =
    typedText != null && amountInputValue(typedText) === value;
  const takeTyped = (text: string) => {
    setTypedText(text);
    onChange(amountInputValue(text));
  };
  return (
    <input
      className="bk-amount-input"
      type="text"
      inputMode={signed ? "text" : "numeric"}
      aria-label={ariaLabel ?? undefined}
      aria-invalid={invalid || undefined}
      value={showsTypedText ? typedText : formatAmountText(value, signed)}
      onBlur={() => setTypedText(null)}
      onDoubleClick={(event) => event.currentTarget.select()}
      onCompositionEnd={(event) => takeTyped(event.currentTarget.value)}
      onChange={(event) => takeTyped(event.target.value)}
      style={{
        ...AMOUNT_FONT,
        height: sizes.field.height,
        width: "100%",
        boxSizing: "border-box",
        border: `1px solid ${invalid ? palette.danger : palette.borderInput}`,
        borderRadius: radii.sm,
        background: palette.surface,
        padding: `0 ${sizes.field.paddingX}`,
        color: palette.text,
        outline: "none",
      }}
    />
  );
}

export function AmountReadOnlyField({ value }: { value: string }) {
  return (
    <div
      style={{
        ...AMOUNT_FONT,
        height: sizes.field.height,
        width: "100%",
        boxSizing: "border-box",
        border: `1px solid ${palette.borderSubtle}`,
        borderRadius: radii.sm,
        background: palette.surface,
        padding: `0 ${sizes.field.paddingX}`,
        color: palette.textLabel,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
      }}
    >
      {value}
    </div>
  );
}

export function amountInputValue(raw: string): string {
  return normalizeAmountInput(raw);
}

export function formatAmountText(value: string, signed: boolean): string {
  if (!signed) return formatGrouped(value);
  const text = value.trim();
  const negative = startsWithNegativeAmountSign(text);
  const grouped = formatGrouped(negative ? text.slice(1) : text);
  return negative && grouped !== "" ? `△${grouped}` : grouped;
}

export function formatGrouped(value: string): string {
  if (!isWholeAmountText(value)) return value;
  const digits = value.replaceAll(",", "").trim();
  if (digits === "") return "";
  const amount = Number(digits);
  return Number.isSafeInteger(amount) ? formatAmount(amount) : digits;
}
