"use client";

import { useId, useRef, useState } from "react";

import {
  formatIsoLocalDate,
  parseIsoLocalDate,
  weekdayJa,
} from "@rubydogjp/openkk-driver";

import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  spacing,
  typography,
  VIEWPORT_HEIGHT,
} from "./design-tokens.js";
import { useOpenkkToday } from "../bindings/index.js";
import { useModalLifecycle } from "./dismissible-layer.js";
import type { IconProps } from "./icons.js";

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

export function formatDateButtonLabel(isoDate: string): string {
  if (parseIsoLocalDate(isoDate) == null) return isoDate || "日付を選択";
  return `${isoDate.replaceAll("-", "/")} (${weekdayJa(isoDate)})`;
}

export function formatSpokenDate(isoDate: string): string {
  const date = parseIsoLocalDate(isoDate);
  if (date == null) return "未選択";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 (${weekdayJa(isoDate)})`;
}

export function DatePickerButton(props: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string | null;
  minDate: string | null;
  maxDate: string | null;
  invalid: boolean;
}) {
  const [open, setOpen] = useState(false);
  const label = formatDateButtonLabel(props.value);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={
          props.ariaLabel == null
            ? undefined
            : `${props.ariaLabel} ${formatSpokenDate(props.value)}`
        }
        aria-invalid={props.invalid || undefined}
        style={{
          height: sizes.field.height,
          padding: `0 ${sizes.field.paddingX}`,
          borderRadius: radii.sm,
          border: `1px solid ${props.invalid ? palette.danger : palette.action}`,
          background: palette.surface,
          display: "inline-flex",
          alignItems: "center",
          gap: spacing.s8,
          cursor: "pointer",
          flexShrink: 0,
          whiteSpace: "nowrap",
          alignSelf: "flex-start",
        }}
      >
        <CalendarIcon size={16} color={palette.action} />
        <span
          style={{
            fontSize: fontSize.base,
            fontWeight: fontWeight.semibold,
            color: palette.action,
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
      </button>
      {open ? (
        <DatePickerDialog
          value={props.value}
          minDate={props.minDate}
          maxDate={props.maxDate}
          onConfirm={(value) => {
            props.onChange(value);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function DatePickerDialog(props: {
  value: string;
  minDate: string | null;
  maxDate: string | null;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const today = useOpenkkToday();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useModalLifecycle<HTMLDivElement>(
    props.onCancel,
    cancelButtonRef,
  );
  const minDate =
    props.minDate == null ? null : parseIsoLocalDate(props.minDate);
  const maxDate =
    props.maxDate == null ? null : parseIsoLocalDate(props.maxDate);
  const initial = clampDateToBounds(
    parseIsoLocalDate(props.value) ?? today,
    minDate,
    maxDate,
  );
  const [selected, setSelected] = useState<Date>(initial);
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);

  const isSelected = (day: number) =>
    selected.getFullYear() === viewYear &&
    selected.getMonth() === viewMonth &&
    selected.getDate() === day;

  const isAllowed = (date: Date) =>
    (minDate == null || date >= minDate) &&
    (maxDate == null || date <= maxDate);

  const canGoToPreviousMonth =
    minDate == null ||
    viewYear > minDate.getFullYear() ||
    (viewYear === minDate.getFullYear() && viewMonth > minDate.getMonth());
  const canGoToNextMonth =
    maxDate == null ||
    viewYear < maxDate.getFullYear() ||
    (viewYear === maxDate.getFullYear() && viewMonth < maxDate.getMonth());

  const goToPreviousMonth = () => {
    if (viewMonth === 0) {
      setViewYear((year) => year - 1);
      setViewMonth(11);
    } else {
      setViewMonth((month) => month - 1);
    }
  };
  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((year) => year + 1);
      setViewMonth(0);
    } else {
      setViewMonth((month) => month + 1);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{
          background: palette.surface,
          borderRadius: 24,
          maxWidth: 460,
          width: "calc(100% - 48px)",
          maxHeight: `calc(${VIEWPORT_HEIGHT} - 48px)`,
          overflowY: "auto",
          boxSizing: "border-box",
          padding: "22px 24px",
          display: "grid",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: 999,
              background: palette.action,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <CalendarIcon size={26} color={palette.surface} />
          </div>
          <div>
            <div
              id={titleId}
              style={{
                fontSize: typography.sectionTitle.fontSize,
                fontWeight: fontWeight.bold,
                color: palette.text,
              }}
            >
              日付を選択
            </div>
            <div
              style={{
                fontSize: fontSize.base,
                color: palette.textSoft,
                marginTop: 2,
              }}
            >
              {formatDateButtonLabel(formatIsoLocalDate(selected))}
            </div>
          </div>
        </div>

        <div
          style={{
            borderRadius: 18,
            border: `1px solid ${palette.borderSubtle}`,
            background: palette.formGroupBg,
            padding: "12px 14px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 10,
            }}
          >
            <button
              type="button"
              onClick={goToPreviousMonth}
              disabled={!canGoToPreviousMonth}
              aria-label="前の月"
              style={{
                ...navButtonStyle,
                opacity: canGoToPreviousMonth ? 1 : 0.35,
                cursor: canGoToPreviousMonth ? "pointer" : "default",
              }}
            >
              ‹
            </button>
            <span
              style={{
                fontSize: fontSize.md,
                fontWeight: fontWeight.bold,
                color: palette.text,
              }}
            >
              {viewYear}年{viewMonth + 1}月
            </span>
            <button
              type="button"
              onClick={goToNextMonth}
              disabled={!canGoToNextMonth}
              aria-label="次の月"
              style={{
                ...navButtonStyle,
                opacity: canGoToNextMonth ? 1 : 0.35,
                cursor: canGoToNextMonth ? "pointer" : "default",
              }}
            >
              ›
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, 1fr)",
              marginBottom: 4,
            }}
          >
            {WEEKDAY_LABELS.map((weekday) => (
              <div
                key={weekday}
                style={{
                  textAlign: "center",
                  fontSize: fontSize.xs,
                  fontWeight: fontWeight.bold,
                  color: palette.textLabel,
                  padding: "4px 0",
                }}
              >
                {weekday}
              </div>
            ))}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, 1fr)",
              gap: 2,
            }}
          >
            {cells.map((day, i) => {
              if (day == null)
                return <div key={`e${i}`} style={{ aspectRatio: "1" }} />;
              const selectedDay = isSelected(day);
              const candidate = new Date(viewYear, viewMonth, day);
              const allowed = isAllowed(candidate);
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelected(candidate)}
                  disabled={!allowed}
                  aria-label={`${viewMonth + 1}月${day}日`}
                  aria-pressed={selectedDay}
                  style={{
                    aspectRatio: "1",
                    borderRadius: 999,
                    border: "none",
                    background: selectedDay ? palette.action : "transparent",
                    color: selectedDay
                      ? palette.surface
                      : allowed
                        ? palette.textSoft
                        : palette.textMuted,
                    fontSize: fontSize.base,
                    fontWeight: selectedDay
                      ? fontWeight.bold
                      : fontWeight.medium,
                    cursor: allowed ? "pointer" : "default",
                    opacity: allowed ? 1 : 0.35,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "100%",
                  }}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={props.onCancel}
            style={cancelButtonStyle}
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => props.onConfirm(formatIsoLocalDate(selected))}
            style={confirmButtonStyle}
          >
            選択する
          </button>
        </div>
      </div>
    </div>
  );
}

function clampDateToBounds(
  date: Date,
  minDate: Date | null,
  maxDate: Date | null,
): Date {
  if (minDate != null && date < minDate) return new Date(minDate);
  if (maxDate != null && date > maxDate) return new Date(maxDate);
  return date;
}

function CalendarIcon(props: IconProps) {
  return (
    <svg
      aria-hidden="true"
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect
        x={3}
        y={4}
        width={18}
        height={18}
        rx={3}
        stroke={props.color}
        strokeWidth={2}
      />
      <path d="M3 9h18" stroke={props.color} strokeWidth={1.5} />
      <path
        d="M8 2v4M16 2v4"
        stroke={props.color}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <rect x={7} y={12} width={3} height={3} rx={0.5} fill={props.color} />
      <rect x={11} y={12} width={3} height={3} rx={0.5} fill={props.color} />
      <rect x={15} y={12} width={3} height={3} rx={0.5} fill={props.color} />
      <rect x={7} y={17} width={3} height={2.5} rx={0.5} fill={props.color} />
      <rect x={11} y={17} width={3} height={2.5} rx={0.5} fill={props.color} />
    </svg>
  );
}

const navButtonStyle = {
  width: 32,
  height: 32,
  borderRadius: 999,
  border: `1px solid ${palette.borderSubtle}`,
  background: palette.surface,
  fontSize: fontSize.xl,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: palette.textSoft,
} as const;

const cancelButtonStyle = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formSecondaryMinWidth,
  padding: "0 16px",
  borderRadius: radii.sm,
  border: `1px solid ${palette.borderStrong}`,
  background: palette.surface,
  color: palette.textSoft,
  ...typography.control,
  cursor: "pointer",
} as const;

const confirmButtonStyle = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formPrimaryMinWidth,
  padding: "0 16px",
  borderRadius: radii.sm,
  border: "none",
  background: palette.action,
  color: palette.surface,
  ...typography.control,
  cursor: "pointer",
} as const;
