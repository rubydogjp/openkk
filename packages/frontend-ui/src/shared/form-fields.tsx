"use client";

import type { CSSProperties, ReactNode } from "react";

import { MAX_TEXT_FIELD_LENGTH } from "@rubydogjp/openkk-driver";
import {
  fontWeight,
  palette,
  radii,
  rings,
  shadows,
  sizes,
  spacing,
  typography,
} from "./design-tokens.js";
import { DatePickerButton, formatDateButtonLabel } from "./date-picker.js";

const START_DATE_LABEL = "開始日";
const END_DATE_LABEL = "終了日";

const inputClassName = "bk-form-input";

const formInputStyles = `
  .${inputClassName} { box-shadow: ${shadows.inputInset}; transition: border-color 80ms ease; }
  .${inputClassName}:focus { border-color: ${palette.brand} !important; box-shadow: 0 0 0 1px ${palette.brand}, ${rings.brandFocus}, ${shadows.inputInset}; }
`;

export function FormStyles() {
  return <style>{formInputStyles}</style>;
}

export function FormTextInput({
  value,
  onChange,
  readOnly,
  width,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  width: number | null;
  placeholder: string | null;
  ariaLabel: string | null;
}) {
  return (
    <input
      className={inputClassName}
      aria-label={ariaLabel ?? undefined}
      value={value}
      readOnly={readOnly}
      maxLength={MAX_TEXT_FIELD_LENGTH}
      placeholder={placeholder ?? undefined}
      onChange={(event) => onChange(event.target.value)}
      style={{
        height: sizes.field.height,
        width: width ?? "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        border: `1px solid ${readOnly ? palette.borderSubtle : palette.borderInput}`,
        borderRadius: radii.sm,
        background: readOnly ? palette.pageBg : palette.surface,
        color: readOnly ? palette.textLabel : palette.text,
        padding: `0 ${sizes.field.paddingX}`,
        ...typography.input,
        outline: "none",
      }}
    />
  );
}

export function FormReadOnlyValue({
  children,
  width,
}: {
  children: ReactNode;
  width: number | null;
}) {
  return (
    <div
      style={{
        height: sizes.field.height,
        width: width ?? "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        border: `1px solid ${palette.borderSubtle}`,
        borderRadius: radii.sm,
        background: palette.pageBg,
        color: palette.textLabel,
        padding: `0 ${sizes.field.paddingX}`,
        display: "flex",
        alignItems: "center",
        ...typography.input,
      }}
    >
      {children}
    </div>
  );
}

export function FormDatePair({
  start,
  end,
  onChangeStart,
  onChangeEnd,
  startReadOnly,
  endReadOnly,
}: {
  start: string;
  end: string;
  onChangeStart: (value: string) => void;
  onChangeEnd: (value: string) => void;
  startReadOnly: boolean;
  endReadOnly: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: spacing.s10,
        rowGap: spacing.s8,
      }}
    >
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: spacing.s10,
        }}
      >
        {startReadOnly ? (
          <ReadOnlyDate label={START_DATE_LABEL} value={start} />
        ) : (
          <DatePickerButton
            invalid={false}
            value={start}
            onChange={onChangeStart}
            ariaLabel={START_DATE_LABEL}
            minDate={null}
            maxDate={null}
          />
        )}
        <span
          aria-hidden
          style={{ color: palette.textLabel, ...typography.control }}
        >
          〜
        </span>
      </span>
      {endReadOnly ? (
        <ReadOnlyDate label={END_DATE_LABEL} value={end} />
      ) : (
        <DatePickerButton
          invalid={false}
          value={end}
          onChange={onChangeEnd}
          ariaLabel={END_DATE_LABEL}
          minDate={null}
          maxDate={null}
        />
      )}
    </div>
  );
}

function ReadOnlyDate({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        height: sizes.field.height,
        borderRadius: radii.sm,
        border: `1px solid ${palette.borderSubtle}`,
        background: palette.pageBg,
        padding: `0 ${sizes.field.paddingX}`,
        display: "inline-flex",
        alignItems: "center",
        color: palette.textLabel,
        ...typography.control,
      }}
    >
      <span className="bk-visually-hidden">{label} </span>
      {formatDateButtonLabel(value)}
    </div>
  );
}

export type FormMessageTone = "error" | "note";

export function FormMessageSlot({
  tone,
  id,
  children,
}: {
  tone: FormMessageTone;
  id: string | null;
  children: ReactNode | null;
}) {
  return (
    <p
      id={id ?? undefined}
      role="status"
      style={{
        margin: `${spacing.s12} 0 0`,
        minHeight: "1lh",
        color: tone === "error" ? palette.danger : palette.textSoft,
        ...typography.helper,
        fontWeight: fontWeight.semibold,
      }}
    >
      {children}
    </p>
  );
}

const baseButtonStyle: CSSProperties = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formPrimaryMinWidth,
  padding: "0 18px",
  borderRadius: radii.sm,
  cursor: "pointer",
  border: "none",
  ...typography.control,
  fontWeight: fontWeight.bold,
};

export function FormPrimaryButton({
  children,
  onClick,
  disabled,
  describedBy,
}: {
  children: ReactNode;
  onClick: (() => void) | null;
  disabled: boolean;
  describedBy: string | null;
}) {
  return (
    <button
      type="button"
      onClick={onClick ?? undefined}
      disabled={disabled}
      aria-describedby={describedBy ?? undefined}
      style={{
        ...baseButtonStyle,
        background: palette.brand,
        color: palette.surface,
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "default" : "pointer",
        boxShadow: disabled ? "none" : shadows.primaryButton,
      }}
    >
      {children}
    </button>
  );
}

export function FormSecondaryButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: (() => void) | null;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick ?? undefined}
      disabled={disabled}
      style={{
        ...baseButtonStyle,
        minWidth: sizes.button.formSecondaryMinWidth,
        background: palette.surface,
        color: palette.text,
        border: `1px solid ${palette.borderStrong}`,
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "default" : "pointer",
      }}
    >
      {children}
    </button>
  );
}
