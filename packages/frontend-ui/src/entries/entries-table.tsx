import type { ReactNode, RefObject } from "react";

import {
  formatBusinessRatePercent,
  type BookAccountType,
  type EntryPreviewRow,
} from "@rubydogjp/openkk-driver";
import { AmountText } from "../shared/amount-field.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  spacing,
  listEndRoom,
} from "../shared/design-tokens.js";
import { MaskIcon } from "../shared/icons.js";
import {
  EntryAccountIcon,
  entryAccountPalette,
} from "./entry-account-visual.js";
import { virtualEntryTitle } from "./virtual-entry-text.js";

const entryColors = {
  blue: palette.brand,
  cardBg: palette.surface,
  border: palette.borderSubtle,
  headerBg: palette.formGroupBg,
  headerBorder: palette.borderStrong,
  headerText: palette.text,
  hoverBg: palette.hoverStrong,
  rowText: palette.textSoft,
  text: palette.text,
  softText: palette.textLabel,
  muted: palette.textLabel,
  tagBorder: palette.borderSubtle,
};

const entryColumns = [
  ["日付", "56px"],
  ["借方", "140px"],
  ["借方金額", "98px"],
  ["貸方", "140px"],
  ["貸方金額", "98px"],
  ["摘要", "200px"],
  ["取引先", "168px"],
  ["事業割合 (%)", "96px"],
  ["税区分", "128px"],
  ["事業区分", "128px"],
] as const;

const gridTemplateColumns = entryColumns.map(([, width]) => width).join(" ");
const entriesTableMinimumWidth = 1252;
const rightAlignedColumns = new Set([2, 4]);

export function EntriesTable(props: {
  rows: EntryPreviewRow[];
  onOpenEntry: ((row: EntryPreviewRow, index: number) => void) | null;
  onAddEntry: (() => void) | null;
  tableRef: RefObject<HTMLDivElement | null> | null;
  activeRecordId: string | null;
  fillHeight: boolean;
  headerTone: "warning" | null;
  loading: boolean;
}) {
  const onOpen = props.onOpenEntry;
  const rows = props.loading ? [] : props.rows;
  const isEmpty = rows.length === 0;
  const { fillHeight } = props;
  const activeRecordId = props.activeRecordId;
  const headerTone = resolveEntriesHeaderTone(props.headerTone);
  const recordHeads = new Map<string, EntryPreviewRow>();
  for (const row of rows) {
    if (!recordHeads.has(row.recordId)) recordHeads.set(row.recordId, row);
  }
  return (
    <div
      style={{
        background: entryColors.cardBg,
        border: `1px solid ${palette.borderEmphasis}`,
        borderRadius: 12,
        overflow: "hidden",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
        height: fillHeight ? "100%" : undefined,
        display: "flex",
        flexDirection: "column",
        minHeight: 320,
        position: "relative",
      }}
    >
      <style>{`
        .bk-entries-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
        .bk-entries-scroll::-webkit-scrollbar-track { background: transparent; }
        .bk-entries-scroll::-webkit-scrollbar-thumb {
          background: #CBD5E1;
          border-radius: 999px;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-entries-scroll::-webkit-scrollbar-thumb:hover {
          background: #94A3B8;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-entries-row { transition: background 80ms ease; }
        .bk-entries-row.is-clickable { cursor: pointer; }
        .bk-entries-row.is-clickable:hover { background: ${entryColors.hoverBg} !important; }
        .bk-entries-row.is-active { background: ${palette.actionBg} !important; }
        .bk-entries-row.is-active.is-clickable:hover { background: #DBEAFE !important; }
      `}</style>
      <div
        className="bk-entries-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
        }}
      >
        <div
          ref={props.tableRef}
          role="table"
          tabIndex={-1}
          aria-label="仕訳"
          aria-rowcount={rows.length + 1}
          style={{
            minWidth: entriesTableMinimumWidth,
            display: "flex",
            flexDirection: "column",
            minHeight: "100%",
          }}
        >
          <div
            role="row"
            style={{
              position: "sticky",
              top: 0,
              zIndex: 1,
              display: "grid",
              gridTemplateColumns,
              alignItems: "center",
              height: sizes.field.height,
              background: headerTone.background,
              borderBottom: `1px solid ${headerTone.border}`,
            }}
          >
            {entryColumns.map(([label], index) => (
              <div
                key={`${label}-${index}`}
                role="columnheader"
                style={{
                  padding: "0 12px",
                  fontSize: fontSize.xs,
                  fontWeight: fontWeight.bold,
                  color: headerTone.color,
                  textAlign: rightAlignedColumns.has(index) ? "right" : "left",
                }}
              >
                {label}
              </div>
            ))}
          </div>

          {!isEmpty ? (
            <>
              {rows.map((row, index) => {
                const isVirtual = row.virtual != null;
                const rowClickable = onOpen != null;
                const isRecordHead =
                  row.isFirstOfRecord ||
                  row.recordId !== rows[index - 1]?.recordId;
                const isRepeat = !isRecordHead;
                const isActive =
                  activeRecordId != null && row.recordId === activeRecordId;
                const head = isRepeat
                  ? (recordHeads.get(row.recordId) ?? row)
                  : row;
                return (
                  <div
                    key={`${row.recordId}-${row.lineIndex}`}
                    className={`bk-entries-row${rowClickable ? " is-clickable" : ""}${isActive ? " is-active" : ""}${isVirtual ? " is-virtual" : ""}`}
                    onClick={
                      rowClickable ? () => onOpen(row, index) : undefined
                    }
                    onKeyDown={
                      rowClickable
                        ? (event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onOpen(row, index);
                            }
                          }
                        : undefined
                    }
                    role="row"
                    aria-current={isActive ? "true" : undefined}
                    tabIndex={rowClickable ? 0 : undefined}
                    style={{
                      display: "grid",
                      gridTemplateColumns,
                      alignItems: "center",
                      height: 52,
                      background: entryColors.cardBg,
                      borderTop:
                        isRecordHead && index > 0
                          ? `1px solid ${entryColors.border}`
                          : undefined,
                      boxShadow: isActive
                        ? `inset 3px 0 0 ${entryColors.blue}`
                        : undefined,
                    }}
                  >
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align={null}
                          spoken={spokenEntryDate(head)}
                        />
                      ) : row.virtual != null ? (
                        <VirtualEntryDateCell
                          title={virtualEntryTitle(row.virtual)}
                        />
                      ) : (
                        <EntryDateVisual
                          dayText={String(Number(row.date.slice(-2)))}
                          weekday={row.weekday}
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      {row.debit.trim() !== "" ? (
                        <AccountChipCell
                          label={row.debit}
                          type={row.debitType}
                        />
                      ) : (
                        <EmptyLineCell align={null} />
                      )}
                    </TableCell>
                    <TableCell>
                      {row.debitAmount.trim() !== "" ? (
                        <TableAmountCell>{row.debitAmount}</TableAmountCell>
                      ) : (
                        <EmptyLineCell align="right" />
                      )}
                    </TableCell>
                    <TableCell>
                      {row.credit.trim() !== "" ? (
                        <AccountChipCell
                          label={row.credit}
                          type={row.creditType}
                        />
                      ) : (
                        <EmptyLineCell align={null} />
                      )}
                    </TableCell>
                    <TableCell>
                      {row.creditAmount.trim() !== "" ? (
                        <TableAmountCell>{row.creditAmount}</TableAmountCell>
                      ) : (
                        <EmptyLineCell align="right" />
                      )}
                    </TableCell>
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align="left"
                          spoken={spokenText(head.description)}
                        />
                      ) : (
                        <div
                          style={{
                            padding: "0 12px",
                            fontSize: fontSize.base,
                            color: entryColors.rowText,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {row.description}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align={null}
                          spoken={spokenText(head.partner)}
                        />
                      ) : (
                        <TableTagCell text={row.partner} align={null} />
                      )}
                    </TableCell>
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align="right"
                          spoken={spokenText(
                            formatBusinessRatePercent(head.businessRate),
                          )}
                        />
                      ) : (
                        <TableTagCell
                          text={formatBusinessRatePercent(row.businessRate)}
                          align="right"
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align={null}
                          spoken={spokenText(head.taxCategory)}
                        />
                      ) : (
                        <TableTagCell text={row.taxCategory} align={null} />
                      )}
                    </TableCell>
                    <TableCell>
                      {isRepeat ? (
                        <RepeatPlaceholderCell
                          align={null}
                          spoken={spokenText(head.businessCategory)}
                        />
                      ) : (
                        <TableTagCell
                          text={row.businessCategory}
                          align={null}
                        />
                      )}
                    </TableCell>
                  </div>
                );
              })}

              <div
                aria-hidden="true"
                style={{
                  flex: "1 1 0",
                  minHeight: listEndRoom,
                  background: palette.formGroupBg,
                  borderTop: `1px solid ${palette.borderStrong}`,
                }}
              />
            </>
          ) : null}
        </div>
      </div>

      {isEmpty ? (
        <EntriesEmptyState
          title={
            props.loading ? "読み込んでいます" : "この月の仕訳はまだありません"
          }
          onAddEntry={props.loading ? null : props.onAddEntry}
        />
      ) : null}
    </div>
  );
}

function resolveEntriesHeaderTone(tone: "warning" | null): {
  background: string;
  color: string;
  border: string;
} {
  return tone === "warning"
    ? {
        background: palette.warningBg,
        color: entryColors.headerText,
        border: palette.warningBorder,
      }
    : {
        background: entryColors.headerBg,
        color: entryColors.headerText,
        border: entryColors.headerBorder,
      };
}

function EntriesEmptyState(props: {
  title: string;
  onAddEntry: (() => void) | null;
}) {
  return (
    <div
      style={{
        position: "absolute",
        top: sizes.field.height,
        left: 0,
        right: 0,
        bottom: 0,
        display: "grid",
        placeItems: "center",
        padding: 32,
        background: palette.formGroupBg,
        borderTop: `1px solid ${palette.borderStrong}`,
      }}
    >
      <div style={{ textAlign: "center", maxWidth: 380 }}>
        <div
          style={{
            width: 56,
            height: 56,
            margin: "0 auto",
            borderRadius: 14,
            background: palette.surface,
            border: `1px solid ${palette.borderStrong}`,
            display: "grid",
            placeItems: "center",
            color: entryColors.softText,
          }}
        >
          <EmptyTableIcon />
        </div>
        <div
          style={{
            marginTop: 14,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            color: entryColors.text,
          }}
        >
          {props.title}
        </div>
        {props.onAddEntry != null ? (
          <button
            type="button"
            onClick={props.onAddEntry}
            style={{
              marginTop: 18,
              height: sizes.button.compactHeight,
              padding: "0 16px",
              border: "none",
              borderRadius: radii.sm,
              background: palette.brand,
              color: palette.surface,
              fontSize: fontSize.base,
              fontWeight: fontWeight.bold,
              cursor: "pointer",
            }}
          >
            最初の仕訳を作成
          </button>
        ) : null}
      </div>
    </div>
  );
}

function EmptyTableIcon() {
  return (
    <svg
      aria-hidden="true"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect
        x="3"
        y="5"
        width="18"
        height="14"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1="3"
        y1="10"
        x2="21"
        y2="10"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1="9"
        y1="5"
        x2="9"
        y2="19"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function TableCell({ children }: { children: ReactNode }) {
  return (
    <div role="cell" style={{ minWidth: 0 }}>
      {children}
    </div>
  );
}

const EMPTY_SPOKEN_VALUE = "なし";

function spokenText(value: string): string {
  return value.trim() === "" ? EMPTY_SPOKEN_VALUE : value;
}

function spokenEntryDate(row: EntryPreviewRow): string {
  if (row.virtual != null) return row.virtual.label;
  return `${Number(row.date.slice(-2))}日 (${row.weekday})`;
}

function RepeatPlaceholderCell({
  align,
  spoken,
}: {
  align: "left" | "right" | null;
  spoken: string;
}) {
  return (
    <div
      style={{
        padding: "0 12px",
        fontSize: fontSize.base,
        color: entryColors.muted,
        textAlign: align ?? "center",
      }}
    >
      <span aria-hidden>〃</span>
      <span className="bk-visually-hidden">{spoken}</span>
    </div>
  );
}

function EmptyLineCell({ align }: { align: "right" | null }) {
  return (
    <div
      style={{
        padding: "0 12px",
        fontSize: fontSize.base,
        color: entryColors.muted,
        textAlign: align ?? "center",
      }}
    >
      -
    </div>
  );
}

function EntryDateVisual(props: { dayText: string; weekday: string }) {
  return (
    <div
      style={{
        padding: "0 12px",
        display: "grid",
        justifyItems: "center",
        gap: 2,
      }}
    >
      <div
        style={{
          fontSize: fontSize.base,
          fontWeight: fontWeight.bold,
          color: entryColors.text,
          lineHeight: 1.1,
        }}
      >
        {props.dayText}
      </div>
      <div
        style={{
          fontSize: fontSize.micro,
          fontWeight: fontWeight.semibold,
          color: entryColors.softText,
        }}
      >
        {props.weekday}
      </div>
    </div>
  );
}

function VirtualEntryDateCell({ title }: { title: string }) {
  return (
    <div
      title={title}
      style={{
        padding: "0 12px",
        display: "grid",
        placeItems: "center",
      }}
    >
      <MaskIcon
        src="/icons/assist-filled.svg"
        size={24}
        color={palette.warning}
      />
      <span className="bk-visually-hidden">{title}</span>
    </div>
  );
}

export function AccountChipCell(props: {
  label: string;
  type: BookAccountType;
}) {
  const accountPalette = entryAccountPalette(props.type);
  return (
    <div style={{ padding: "0 2px" }}>
      <div
        style={{
          width: sizes.account.tableWidth,
          height: sizes.account.tableHeight,
          borderRadius: radii.sm,
          padding: "0 11px",
          display: "flex",
          alignItems: "center",
          gap: spacing.s8,
          background: accountPalette.background,
          border: `1px solid ${accountPalette.foreground}`,
          color: accountPalette.foreground,
          fontSize: fontSize.base,
          fontWeight: fontWeight.bold,
          overflow: "hidden",
        }}
      >
        <EntryAccountIcon
          type={props.type}
          color={accountPalette.foreground}
          size={16}
        />
        <span
          style={{
            display: "block",
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {props.label}
        </span>
      </div>
    </div>
  );
}

function TableAmountCell(props: { children: ReactNode }) {
  return (
    <div style={{ padding: "0 12px", textAlign: "right" }}>
      <AmountText bold={false}>{props.children}</AmountText>
    </div>
  );
}

function TableTagCell(props: { text: string; align: "right" | null }) {
  const isEmpty = props.text.trim() === "";
  return (
    <div style={{ padding: "0 8px" }}>
      <div
        style={{
          height: sizes.chip.height,
          padding: "0 10px",
          borderRadius: radii.pill,
          background: entryColors.cardBg,
          border: `1px solid ${isEmpty ? entryColors.tagBorder : entryColors.blue}`,
          color: isEmpty ? entryColors.muted : entryColors.blue,
          display: "flex",
          alignItems: "center",
          justifyContent: props.align === "right" ? "flex-end" : "flex-start",
          width: "100%",
          boxSizing: "border-box",
          overflow: "hidden",
          fontSize: fontSize.sm,
          fontWeight: fontWeight.regular,
        }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {isEmpty ? "−" : props.text}
        </span>
      </div>
    </div>
  );
}
