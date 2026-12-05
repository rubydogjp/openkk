"use client";

import type { RefObject } from "react";

import { AddButton } from "../shared/add-button.js";
import { ClosedPeriodLock } from "../shared/closed-period-lock.js";
import { useDismissibleLayer } from "../shared/dismissible-layer.js";
import { DrawerFrame } from "../shared/drawer-frame.js";
import { AssistIcon, BorderAllIcon } from "../shared/icons.js";
import { CompactLockButton } from "../shared/locked-action.js";
import { EntriesTable } from "./entries-table.js";
import { virtualEntryNote, virtualEntryTitle } from "./virtual-entry-text.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  spacing,
} from "../shared/design-tokens.js";
import {
  formatAmount,
  JOURNAL_TABLE_HEADERS,
  parseAmount,
  type EntryPreviewRow,
  type JournalTableRow,
  type PeriodLockMessage,
} from "@rubydogjp/openkk-driver";
import { useBackStep } from "../shared/back-step.js";
import { SummaryRow } from "../shared/summary-row.js";

export { AccountChipCell, EntriesTable } from "./entries-table.js";
export type { EntryFileKind } from "./entry-file-actions.js";

function EntriesMonthSwitcher(props: {
  label: string;
  canGoPrevious: boolean;
  canGoNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const switcherBorder = palette.borderHeavy;
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        height: sizes.button.compactHeight,
        background: palette.surface,
        border: `1px solid ${switcherBorder}`,
        borderRadius: radii.sm,
        overflow: "hidden",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.03)",
      }}
    >
      <style>{`
        .bk-month-nav { transition: background 80ms ease; }
        .bk-month-nav:hover:not([aria-disabled="true"]) { background: #F1F5F9; }
        .bk-month-nav:active:not([aria-disabled="true"]) { background: #E2E8F0; }
      `}</style>
      <MonthNavButton
        direction="previous"
        enabled={props.canGoPrevious}
        onClick={props.onPrevious}
      />
      <div
        className="bk-month-label"
        aria-live="polite"
        style={{
          minWidth: 140,
          padding: "0 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: fontSize.md,
          fontWeight: fontWeight.bold,
          color: palette.text,
          letterSpacing: "0.01em",
          borderLeft: `1px solid ${switcherBorder}`,
          borderRight: `1px solid ${switcherBorder}`,
          background: palette.surface,
        }}
      >
        {props.label}
      </div>
      <MonthNavButton
        direction="next"
        enabled={props.canGoNext}
        onClick={props.onNext}
      />
    </div>
  );
}

function MonthNavButton(props: {
  direction: "previous" | "next";
  enabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="bk-month-nav"
      onClick={() => {
        if (props.enabled) props.onClick();
      }}
      aria-disabled={!props.enabled}
      aria-label={props.direction === "previous" ? "前の月" : "次の月"}
      style={{
        width: 40,
        height: "100%",
        borderRadius: 0,
        border: "none",
        background: "transparent",
        color: props.enabled ? palette.text : palette.textMuted,
        cursor: props.enabled ? "pointer" : "default",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
      }}
    >
      <ChevronSmall direction={props.direction} />
    </button>
  );
}

function ChevronSmall({ direction }: { direction: "previous" | "next" }) {
  const points =
    direction === "previous" ? "13 6 7 12 13 18" : "11 6 17 12 11 18";
  return (
    <svg
      aria-hidden="true"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
    >
      <polyline
        points={points}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SheetButton(props: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="bk-entries-sheet-button bk-narrow-icon-only"
      onClick={props.onClick}
      aria-label="シート"
      style={{
        flexShrink: 0,
        height: sizes.button.compactHeight,
        padding: "0 14px",
        borderRadius: radii.sm,
        border: `1px solid ${palette.borderStrong}`,
        color: palette.text,
        fontSize: fontSize.base,
        fontWeight: fontWeight.semibold,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: spacing.s6,
        whiteSpace: "nowrap",
      }}
    >
      <BorderAllIcon size={18} color="currentColor" />
      <span className="bk-button-label">シート</span>
    </button>
  );
}

export function EntriesScreen(props: {
  onOpenSheet: () => void;
  monthLabel: string;
  rows: EntryPreviewRow[];
  canGoPrevious: boolean;
  canGoNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  readOnly: boolean;
  readOnlyLabel: string;
  onAddEntry: (() => void) | null;
  onOpenEntry: ((row: EntryPreviewRow, index: number) => void) | null;
  activeRecordId: string | null;
  lockedMessage: PeriodLockMessage | null;
  tableRef: RefObject<HTMLDivElement | null>;
  loading: boolean;
}) {
  if (props.lockedMessage != null) {
    return (
      <section style={{ padding: spacing.s24 }}>
        <div style={{ maxWidth: sizes.content.dataMaxWidth, margin: "0 auto" }}>
          <ClosedPeriodLock
            title={props.lockedMessage.title}
            description={props.lockedMessage.description}
          />
        </div>
      </section>
    );
  }

  const isReadOnly = props.readOnly;

  return (
    <section
      style={{
        padding: spacing.s24,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          maxWidth: sizes.content.dataMaxWidth,
          width: "100%",
          margin: "0 auto",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 14,
          }}
        >
          <EntriesMonthSwitcher
            label={props.monthLabel}
            canGoPrevious={props.canGoPrevious}
            canGoNext={props.canGoNext}
            onPrevious={props.onPrevious}
            onNext={props.onNext}
          />
          <div
            style={{
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <SheetButton onClick={props.onOpenSheet} />
            {isReadOnly ? (
              <CompactLockButton label={props.readOnlyLabel} />
            ) : props.onAddEntry != null ? (
              <AddButton label="追加" onClick={props.onAddEntry} />
            ) : null}
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 320 }}>
          <EntriesTable
            rows={props.rows}
            onOpenEntry={props.onOpenEntry}
            tableRef={props.tableRef}
            onAddEntry={isReadOnly ? null : props.onAddEntry}
            activeRecordId={isReadOnly ? null : props.activeRecordId}
            fillHeight
            headerTone={null}
            loading={props.loading}
          />
        </div>
      </div>
    </section>
  );
}

export function VirtualEntryDrawer(props: {
  row: EntryPreviewRow;
  rows: EntryPreviewRow[];
  onClose: () => void;
  onOpenAssist: (href: string) => void;
}) {
  const virtual = props.row.virtual;
  const drawerRef = useDismissibleLayer<HTMLElement>({
    open: virtual != null,
    onDismiss: props.onClose,
    initialFocus: "layer",
    restoreFocus: true,
    trapFocus: true,
  });
  useBackStep(props.onClose, () => false);
  if (virtual == null) return null;
  const rows = props.rows.length === 0 ? [props.row] : props.rows;
  const assistHref = virtual.assistHref;
  return (
    <DrawerFrame
      label={virtualEntryTitle(virtual)}
      drawerRef={drawerRef}
      onBackdropClick={props.onClose}
    >
      <header
        style={{
          height: sizes.drawer.headerHeight,
          padding: "0 20px",
          borderBottom: `1px solid ${palette.borderStrong}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            color: palette.text,
          }}
        >
          <AssistIcon size={18} color={palette.text} />
          {virtualEntryTitle(virtual)}
        </div>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="閉じる"
          className="bk-phone-tap-target"
          style={{
            width: 32,
            height: 32,
            borderRadius: radii.sm,
            border: `1px solid ${palette.borderStrong}`,
            background: palette.surface,
            color: palette.text,
            cursor: "pointer",
            fontSize: fontSize.lg,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      </header>
      <div
        style={{
          flex: 1,
          overflow: "auto",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <div
          style={{
            border: `1px solid ${palette.actionBorder}`,
            background: palette.actionBg,
            borderRadius: radii.md,
            padding: "14px 16px",
            color: palette.text,
            fontSize: fontSize.base,
            lineHeight: 1.7,
          }}
        >
          {virtualEntryNote(virtual)}
        </div>
        <div
          style={{
            border: `1px solid ${palette.borderStrong}`,
            borderRadius: radii.md,
            overflow: "hidden",
          }}
        >
          <SummaryRow
            label="摘要"
            value={props.row.description}
            divider={false}
          />
          {rows.map((row, index) => {
            const suffix = rows.length > 1 ? ` ${index + 1}` : "";
            return (
              <div key={`${row.recordId}-${index}`}>
                <SummaryRow label={`借方${suffix}`} value={row.debit} divider />
                <SummaryRow
                  label={`借方金額${suffix}`}
                  value={row.debitAmount}
                  divider
                />
                <SummaryRow
                  label={`貸方${suffix}`}
                  value={row.credit}
                  divider
                />
                <SummaryRow
                  label={`貸方金額${suffix}`}
                  value={row.creditAmount}
                  divider
                />
              </div>
            );
          })}
        </div>
        {assistHref != null ? (
          <button
            type="button"
            onClick={() => props.onOpenAssist(assistHref)}
            style={{
              height: sizes.button.ctaHeight,
              borderRadius: radii.sm,
              border: "none",
              background: palette.action,
              color: palette.surface,
              fontSize: fontSize.base,
              fontWeight: fontWeight.bold,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: spacing.s8,
            }}
          >
            <AssistIcon size={18} color={palette.surface} />
            補助 / {virtual.label}画面へ
          </button>
        ) : null}
      </div>
    </DrawerFrame>
  );
}

const ENTRY_COMMON_FIELDS = [
  "entryNumber",
  "date",
  "description",
  "partner",
  "businessRate",
  "taxCategory",
  "businessCategory",
] as const satisfies ReadonlyArray<keyof JournalTableRow>;

const ENTRY_LINE_FIELDS = [
  "debitAccount",
  "debitAmount",
  "creditAccount",
  "creditAmount",
] as const satisfies ReadonlyArray<keyof JournalTableRow>;

const AMOUNT_FIELDS: ReadonlySet<keyof JournalTableRow> = new Set([
  "debitAmount",
  "creditAmount",
]);

export function readOnlyEntryValue(
  field: keyof JournalTableRow,
  value: string,
): string {
  if (!AMOUNT_FIELDS.has(field) || value === "") return value;
  return formatAmount(parseAmount(value));
}

export function EntryReadOnlyDrawer(props: {
  lines: JournalTableRow[];
  notice: string | null;
  onClose: () => void;
}) {
  const drawerRef = useDismissibleLayer<HTMLElement>({
    open: true,
    onDismiss: props.onClose,
    initialFocus: "layer",
    restoreFocus: true,
    trapFocus: true,
  });
  useBackStep(props.onClose, () => false);
  const first = props.lines[0];
  if (first == null) return null;
  const numbered = props.lines.length > 1;
  return (
    <DrawerFrame
      label="仕訳の内容"
      drawerRef={drawerRef}
      onBackdropClick={props.onClose}
    >
      <header
        style={{
          height: sizes.drawer.headerHeight,
          padding: "0 20px",
          borderBottom: `1px solid ${palette.borderStrong}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            color: palette.text,
          }}
        >
          仕訳の内容
        </h2>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="閉じる"
          className="bk-phone-tap-target"
          style={{
            width: 32,
            height: 32,
            borderRadius: radii.sm,
            border: `1px solid ${palette.borderStrong}`,
            background: palette.surface,
            color: palette.text,
            cursor: "pointer",
            fontSize: fontSize.lg,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      </header>
      <div
        style={{
          flex: 1,
          overflow: "auto",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {props.notice == null ? null : (
          <p
            style={{
              margin: 0,
              fontSize: fontSize.base,
              color: palette.textSoft,
              lineHeight: 1.6,
            }}
          >
            {props.notice}
          </p>
        )}
        <div
          style={{
            border: `1px solid ${palette.borderStrong}`,
            borderRadius: radii.md,
            overflow: "hidden",
          }}
        >
          {ENTRY_COMMON_FIELDS.map((field, index) => (
            <SummaryRow
              key={field}
              label={JOURNAL_TABLE_HEADERS[field]}
              value={first[field]}
              divider={index > 0}
            />
          ))}
          {props.lines.map((line, lineIndex) =>
            ENTRY_LINE_FIELDS.map((field) => (
              <SummaryRow
                key={`${lineIndex}-${field}`}
                label={`${JOURNAL_TABLE_HEADERS[field]}${numbered ? ` ${lineIndex + 1}` : ""}`}
                value={readOnlyEntryValue(field, line[field])}
                divider
              />
            )),
          )}
        </div>
      </div>
    </DrawerFrame>
  );
}
