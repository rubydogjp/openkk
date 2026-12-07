"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import {
  accountMatchesQuery,
  formatAmount,
  MAX_TEXT_FIELD_LENGTH,
  suggestionMatchesQuery,
  type BookAccountType,
} from "@rubydogjp/openkk-driver";
import type { EntryMasterAccountOption } from "@rubydogjp/openkk-driver";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  shadows,
  sizes,
  typography,
} from "../shared/design-tokens.js";
import { usePopoverLifecycle } from "../shared/dismissible-layer.js";
import {
  CheckIcon,
  MinusIcon,
  PlusIcon,
  WarningIcon,
} from "../shared/icons.js";
import {
  EntryAccountIcon,
  entryAccountPalette,
} from "./entry-account-visual.js";
import { ignoringRepeatedClicks } from "../shared/repeated-clicks.js";

export const entryDrawerColors = {
  text: palette.text,
  soft: palette.textSoft,
  muted: palette.textLabel,
  labelText: palette.textLabel,
  border: palette.borderStrong,
  inputBorder: palette.borderInput,
  bg: palette.surface,
  blue: palette.brand,
  red: palette.danger,
  green: palette.success,
};

const accountTypeLabel: Record<BookAccountType, string> = {
  asset: "資産",
  liability: "負債",
  equity: "純資産",
  revenue: "収益",
  cost_of_sales: "売上原価",
  expense: "費用",
};

const UNSELECTED_ACCOUNT_BORDER_WIDTH = 1.5;
const SELECTED_ACCOUNT_BORDER_WIDTH = 1;
const ACCOUNT_BUTTON_INSET = 12;

export function CardDivider() {
  return <div style={{ height: 1, background: palette.borderSubtle }} />;
}

export function StackedField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      <span
        style={{
          marginBottom: 8,
          fontSize: fontSize.base,
          fontWeight: fontWeight.semibold,
          color: entryDrawerColors.labelText,
          letterSpacing: "0.01em",
        }}
      >
        {label}
      </span>
      {children}
    </label>
  );
}

export function AccountPicker({
  selectedId,
  value,
  accountType,
  onChange,
  options,
  ariaLabel,
  popupAlign,
  invalid,
}: {
  selectedId: string | null;
  value: string;
  accountType: BookAccountType;
  onChange: (option: EntryMasterAccountOption) => void;
  options: EntryMasterAccountOption[];
  ariaLabel: string;
  popupAlign: "left" | "right";
  invalid: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { containerRef, popupRef } = usePopoverLifecycle<
    HTMLDivElement,
    HTMLDivElement
  >({ open, onDismiss: () => setOpen(false) });

  const grouped = useMemo(
    () => groupAccounts(options, query),
    [options, query],
  );
  const accountPalette = entryAccountPalette(accountType);
  const selectedLabel =
    options.find((option) => option.id === selectedId)?.selectionLabel ?? value;
  const unselected = value === "";
  const background = unselected
    ? entryDrawerColors.bg
    : accountPalette.background;
  const foreground = unselected
    ? entryDrawerColors.muted
    : accountPalette.foreground;
  const borderWidth = unselected
    ? UNSELECTED_ACCOUNT_BORDER_WIDTH
    : SELECTED_ACCOUNT_BORDER_WIDTH;
  const borderLine = unselected
    ? `${borderWidth}px dashed ${invalid ? palette.danger : palette.borderStrong}`
    : `${borderWidth}px solid ${invalid ? palette.danger : accountPalette.foreground}`;

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%" }}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${ariaLabel} ${value === "" ? "未選択" : selectedLabel}`}
        aria-invalid={invalid || undefined}
        style={{
          height: sizes.account.tableHeight,
          width: "100%",
          boxSizing: "border-box",
          border: borderLine,
          borderRadius: radii.sm,
          background,
          padding: `0 ${ACCOUNT_BUTTON_INSET - borderWidth}px`,
          fontSize: fontSize.base,
          color: foreground,
          fontWeight: fontWeight.bold,
          textAlign: "left",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        {unselected ? (
          <PlusIcon size={16} color={foreground} />
        ) : (
          <EntryAccountIcon
            type={accountType}
            color={accountPalette.foreground}
            size={16}
          />
        )}
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {unselected ? "選択する" : selectedLabel}
        </span>
      </button>
      {open ? (
        <div
          ref={popupRef}
          role="dialog"
          aria-label="勘定科目を選択"
          tabIndex={-1}
          onClick={(event) => event.preventDefault()}
          style={popupAlign === "right" ? rightAlignedPopupStyle : popupStyle}
        >
          <div
            style={{
              padding: 8,
              borderBottom: `1px solid ${entryDrawerColors.border}`,
            }}
          >
            <input
              className="bk-drawer-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || isImeKeyEvent(event)) return;
                const candidates = grouped.flatMap((group) => group.accounts);
                const only = candidates.length === 1 ? candidates[0] : null;
                if (only == null) return;
                event.preventDefault();
                onChange(only);
                setOpen(false);
                setQuery("");
              }}
              aria-label="勘定科目を検索"
              placeholder="勘定科目を検索"
              style={{
                width: "100%",
                boxSizing: "border-box",
                height: 30,
                padding: "0 10px",
                border: `1px solid ${entryDrawerColors.inputBorder}`,
                borderRadius: 6,
                fontSize: fontSize.sm,
                outline: "none",
              }}
            />
          </div>
          <div style={{ maxHeight: 320, overflow: "auto", padding: "4px 0" }}>
            {grouped.length === 0 ? (
              <EmptyHint>該当する科目がありません</EmptyHint>
            ) : (
              grouped.map((group) => (
                <div key={group.type}>
                  <SectionLabel>{accountTypeLabel[group.type]}</SectionLabel>
                  {group.accounts.map((account) => (
                    <button
                      key={account.id}
                      type="button"
                      className="bk-drawer-menu-item"
                      aria-pressed={account.id === selectedId}
                      onClick={() => {
                        onChange(account);
                        setOpen(false);
                        setQuery("");
                      }}
                      style={menuItemStyle}
                    >
                      <span
                        aria-hidden
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          background: entryAccountPalette(account.accountType)
                            .foreground,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          fontWeight:
                            account.id === selectedId
                              ? fontWeight.bold
                              : fontWeight.medium,
                        }}
                      >
                        {account.selectionLabel}
                      </span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function groupAccounts(
  options: EntryMasterAccountOption[],
  query: string,
): Array<{
  type: BookAccountType;
  accounts: EntryMasterAccountOption[];
}> {
  const order: BookAccountType[] = [
    "asset",
    "liability",
    "equity",
    "revenue",
    "cost_of_sales",
    "expense",
  ];
  const filtered = options.filter((option) =>
    accountMatchesQuery(option, query),
  );
  return order
    .map((type) => ({
      type,
      accounts: filtered.filter((option) => option.accountType === type),
    }))
    .filter((group) => group.accounts.length > 0);
}

const IME_PROCESS_KEY_CODE = 229;

function isImeKeyEvent(event: ReactKeyboardEvent<HTMLElement>): boolean {
  return (
    event.nativeEvent.isComposing || event.keyCode === IME_PROCESS_KEY_CODE
  );
}

export const UNCONFIRMED_INPUT_CLASS = "bk-drawer-input-unconfirmed";
export const CONFIRMS_TYPED_TEXT_ATTRIBUTE = "data-confirms-typed-text";
const NO_SUGGESTION_HINT = "候補はありません。自由に入力してください。";
const AWAITING_CONFIRM_TEXT =
  "まだ確定していません。✓ か Enter、または保存で確定します。";

export function SuggestionInput({
  value,
  onChange,
  onOpen,
  onRestore,
  options,
  placeholder,
  ariaLabel,
  align,
  inputMode,
  typedTextIsValue,
  clearLabel,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  onOpen: () => void;
  onRestore: () => void;
  options: string[];
  placeholder: string;
  ariaLabel: string;
  align: "left" | "right";
  inputMode: "decimal" | null;
  typedTextIsValue: boolean;
  clearLabel: string | null;
  invalid: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const awaitingConfirmId = useId();
  const valueAtOpen = useRef(value);
  const changedSinceOpen = useRef(false);
  const openWhenPressed = useRef(false);
  const openPopover = () => {
    valueAtOpen.current = value;
    changedSinceOpen.current = false;
    onOpen();
    setQuery("");
    setOpen(true);
  };
  const close = () => setOpen(false);
  const restoreValueAtOpen = () => {
    if (changedSinceOpen.current) onRestore();
    changedSinceOpen.current = false;
  };
  const apply = (next: string) => {
    if (next === valueAtOpen.current) {
      restoreValueAtOpen();
    } else if (next !== value) {
      changedSinceOpen.current = true;
      onChange(next);
    }
  };
  const type = (text: string) => {
    setQuery(text);
    const typed = text.trim();
    if (typed !== "" && (typedTextIsValue || options.includes(typed))) {
      apply(typed);
    } else {
      restoreValueAtOpen();
    }
  };
  const commit = (next: string) => {
    apply(next);
    close();
  };
  const typedOrTheOnlyCandidate = (typed: string): string => {
    if (typedTextIsValue || options.includes(typed)) return typed;
    const candidates = options.filter((option) =>
      suggestionMatchesQuery(option, typed),
    );
    const [onlyCandidate] = candidates;
    return candidates.length === 1 && onlyCandidate != null
      ? onlyCandidate
      : typed;
  };
  const commitTyped = () => {
    if (query.trim() === "") close();
    else commit(typedOrTheOnlyCandidate(query.trim()));
  };
  const dismiss = (cause: Element | null) => {
    if (
      query.trim() !== "" &&
      cause?.closest(`[${CONFIRMS_TYPED_TEXT_ATTRIBUTE}]`) != null
    ) {
      commit(typedOrTheOnlyCandidate(query.trim()));
      return;
    }
    close();
  };
  const { containerRef, popupRef } = usePopoverLifecycle<
    HTMLDivElement,
    HTMLDivElement
  >({ open, onDismiss: dismiss });

  const filtered = useMemo(
    () => options.filter((option) => suggestionMatchesQuery(option, query)),
    [options, query],
  );
  const typedText = query.trim();
  const typedTextAwaitsConfirming = typedText !== "" && typedText !== value;
  const confirmedAs = typedTextAwaitsConfirming
    ? typedOrTheOnlyCandidate(typedText)
    : typedText;
  const confirmingPicksACandidate =
    typedTextAwaitsConfirming && confirmedAs !== typedText;

  return (
    <div
      ref={containerRef}
      style={{ position: "relative" }}
      onKeyDownCapture={(event) => {
        if (open && event.key === "Escape" && !isImeKeyEvent(event)) {
          restoreValueAtOpen();
        }
      }}
    >
      <button
        type="button"
        onPointerDown={() => {
          openWhenPressed.current = open;
        }}
        onClick={(event) => {
          const wasOpen = event.detail === 0 ? open : openWhenPressed.current;
          if (wasOpen) close();
          else if (!open) openPopover();
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${ariaLabel} ${value === "" ? "未選択" : value}`}
        aria-invalid={invalid || undefined}
        style={{
          height: 30,
          width: "100%",
          boxSizing: "border-box",
          border: `1px solid ${invalid ? entryDrawerColors.red : value === "" ? entryDrawerColors.inputBorder : entryDrawerColors.blue}`,
          borderRadius: 999,
          background: entryDrawerColors.bg,
          padding: "0 10px",
          fontSize: fontSize.sm,
          color:
            value === "" ? entryDrawerColors.muted : entryDrawerColors.blue,
          fontWeight: fontWeight.regular,
          textAlign: align,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: align === "right" ? "flex-end" : "flex-start",
          fontVariantNumeric: inputMode == null ? undefined : "tabular-nums",
        }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            width: "100%",
            textAlign: align,
          }}
        >
          {value === "" ? placeholder : value}
        </span>
      </button>
      {open ? (
        <div
          ref={popupRef}
          role="dialog"
          aria-label={ariaLabel}
          tabIndex={-1}
          onClick={(event) => event.preventDefault()}
          style={popupStyle}
        >
          <div
            style={{
              padding: 8,
              borderBottom: `1px solid ${entryDrawerColors.border}`,
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <input
              className={
                typedTextAwaitsConfirming
                  ? `bk-drawer-input ${UNCONFIRMED_INPUT_CLASS}`
                  : "bk-drawer-input"
              }
              value={query}
              maxLength={MAX_TEXT_FIELD_LENGTH}
              onChange={(event) => type(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !isImeKeyEvent(event)) {
                  event.preventDefault();
                  commitTyped();
                }
              }}
              inputMode={inputMode ?? undefined}
              aria-label={ariaLabel}
              aria-describedby={
                typedTextAwaitsConfirming ? awaitingConfirmId : undefined
              }
              placeholder={value === "" ? placeholder : value}
              style={{
                flex: 1,
                height: 30,
                padding: "0 10px",
                border: typedTextAwaitsConfirming
                  ? `1px dashed ${palette.warning}`
                  : `1px solid ${entryDrawerColors.inputBorder}`,
                background: typedTextAwaitsConfirming
                  ? palette.warningBg
                  : palette.surface,
                borderRadius: 6,
                fontSize: fontSize.sm,
                outline: "none",
              }}
            />
            <span id={awaitingConfirmId} className="bk-visually-hidden">
              {confirmingPicksACandidate
                ? `確定すると「${confirmedAs}」になります。${AWAITING_CONFIRM_TEXT}`
                : AWAITING_CONFIRM_TEXT}
            </span>
            <button
              type="button"
              onClick={commitTyped}
              aria-label="この値で確定"
              style={{
                width: 30,
                height: 30,
                borderRadius: 6,
                border: "none",
                boxShadow: typedTextAwaitsConfirming
                  ? `0 0 0 2px ${palette.warning}`
                  : "none",
                background: entryDrawerColors.green,
                color: palette.surface,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <CheckIcon size={14} color="currentColor" />
            </button>
          </div>
          <div style={{ maxHeight: 260, overflow: "auto", padding: "4px 0" }}>
            {clearLabel != null && value !== "" && query.trim() === "" ? (
              <button
                type="button"
                className="bk-drawer-menu-item"
                onClick={() => commit("")}
                style={{ ...menuItemStyle, fontWeight: fontWeight.medium }}
              >
                {clearLabel}
              </button>
            ) : null}
            {confirmingPicksACandidate ? (
              <EmptyHint>{`確定すると「${confirmedAs}」になります`}</EmptyHint>
            ) : null}
            {filtered.length === 0 ? (
              <EmptyHint>{NO_SUGGESTION_HINT}</EmptyHint>
            ) : (
              filtered.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="bk-drawer-menu-item"
                  aria-pressed={option === value}
                  onClick={() => commit(option)}
                  style={{
                    ...menuItemStyle,
                    fontWeight:
                      option === value ? fontWeight.bold : fontWeight.medium,
                  }}
                >
                  {option}
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function TextFieldInput({
  value,
  onChange,
  ariaLabel,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  invalid: boolean;
}) {
  return (
    <input
      className="bk-drawer-input"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      value={value}
      maxLength={MAX_TEXT_FIELD_LENGTH}
      onChange={(event) => onChange(event.target.value)}
      style={{
        height: sizes.field.height,
        width: "100%",
        boxSizing: "border-box",
        border: `1px solid ${invalid ? entryDrawerColors.red : entryDrawerColors.inputBorder}`,
        borderRadius: radii.sm,
        background: entryDrawerColors.bg,
        padding: `0 ${sizes.field.paddingX}`,
        ...typography.input,
        color: entryDrawerColors.text,
        outline: "none",
      }}
    />
  );
}

export function BalanceIndicator({
  debitAmount,
  creditAmount,
  amountProblem,
}: {
  debitAmount: number;
  creditAmount: number;
  amountProblem: string | null;
}) {
  if (amountProblem != null) {
    return (
      <div
        style={{
          fontSize: fontSize.sm,
          color: entryDrawerColors.red,
          fontWeight: fontWeight.bold,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        <WarningIcon size={14} color="currentColor" /> {amountProblem}
      </div>
    );
  }
  if (debitAmount === 0 && creditAmount === 0) {
    return (
      <div
        style={{
          fontSize: fontSize.sm,
          color: entryDrawerColors.muted,
          fontWeight: fontWeight.semibold,
        }}
      >
        金額を入力してください
      </div>
    );
  }
  if (debitAmount === creditAmount) {
    return (
      <div
        style={{
          fontSize: fontSize.sm,
          color: entryDrawerColors.green,
          fontWeight: fontWeight.bold,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        <CheckIcon size={14} color="currentColor" /> 貸借一致 ¥
        {formatAmount(debitAmount)}
      </div>
    );
  }
  return (
    <div
      style={{
        fontSize: fontSize.sm,
        color: entryDrawerColors.red,
        fontWeight: fontWeight.bold,
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <WarningIcon size={14} color="currentColor" /> 差額 ¥
      {formatAmount(Math.abs(debitAmount - creditAmount))}
    </div>
  );
}

const VALIDATION_CARD_PADDING_Y = 10;
const VALIDATION_CARD_BORDER_WIDTH = 1;
const VALIDATION_CARD_ROW_GAP = 4;
const VALIDATION_CARD_LINE_HEIGHT = 1.45;
const MESSAGE_LINES_BEFORE_SCROLLING = 2.5;

export const DRAWER_CONTENT_BOTTOM_PADDING = 28;
export const VALIDATION_CARD_GAP = 8;
export const VALIDATION_CARD_MAX_HEIGHT = `calc(${
  2 * (VALIDATION_CARD_PADDING_Y + VALIDATION_CARD_BORDER_WIDTH) +
  VALIDATION_CARD_ROW_GAP
}px + ${
  (1 + MESSAGE_LINES_BEFORE_SCROLLING) * VALIDATION_CARD_LINE_HEIGHT
} * ${fontSize.sm})`;

export function ValidationCard({ messages }: { messages: string[] }) {
  const [first, ...rest] = messages;
  return (
    <div
      role="alert"
      style={{
        width: "100%",
        boxSizing: "border-box",
        maxHeight: VALIDATION_CARD_MAX_HEIGHT,
        borderRadius: radii.sm,
        border: `${VALIDATION_CARD_BORDER_WIDTH}px solid ${palette.dangerBorder}`,
        background: palette.dangerBg,
        padding: `${VALIDATION_CARD_PADDING_Y}px 12px`,
        display: "flex",
        flexDirection: "column",
        gap: VALIDATION_CARD_ROW_GAP,
        fontSize: fontSize.sm,
        lineHeight: VALIDATION_CARD_LINE_HEIGHT,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontWeight: fontWeight.bold,
            color: entryDrawerColors.red,
          }}
        >
          <WarningIcon size={14} color="currentColor" />
          入力内容を確認してください
        </span>
        {rest.length > 0 ? (
          <span
            style={{
              marginLeft: "auto",
              color: entryDrawerColors.soft,
              whiteSpace: "nowrap",
            }}
          >
            ほか {rest.length} 件
          </span>
        ) : null}
      </div>
      {first == null ? null : (
        <div
          style={{
            minHeight: 0,
            overflowX: "hidden",
            overflowY: "auto",
            overflowWrap: "anywhere",
            paddingLeft: 22,
            color: entryDrawerColors.text,
          }}
        >
          ・{first}
        </div>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        padding: "6px 14px 4px",
        fontSize: fontSize.xs,
        fontWeight: fontWeight.bold,
        letterSpacing: "0.06em",
        color: entryDrawerColors.muted,
        textTransform: "uppercase",
      }}
    >
      {children}
    </div>
  );
}

function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        fontSize: fontSize.sm,
        color: entryDrawerColors.muted,
        textAlign: "center",
        lineHeight: 1.6,
      }}
    >
      {children}
    </div>
  );
}

const menuItemStyle: CSSProperties = {
  width: "100%",
  textAlign: "left",
  background: "transparent",
  border: "none",
  padding: "8px 14px",
  fontSize: fontSize.base,
  color: entryDrawerColors.text,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  gap: 10,
};

const popupStyle: CSSProperties = {
  position: "absolute",
  top: 40,
  left: 0,
  right: 0,
  zIndex: 60,
  minWidth: 220,
  background: entryDrawerColors.bg,
  border: `1px solid ${entryDrawerColors.border}`,
  borderRadius: radii.md,
  boxShadow: shadows.popup,
  overflow: "hidden",
};

const rightAlignedPopupStyle: CSSProperties = {
  ...popupStyle,
  left: "auto",
};

export const secondaryButtonStyle: CSSProperties = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formSecondaryMinWidth,
  padding: "0 16px",
  borderRadius: radii.sm,
  border: `1px solid ${entryDrawerColors.border}`,
  background: entryDrawerColors.bg,
  color: entryDrawerColors.text,
  ...typography.control,
  cursor: "pointer",
};

export const primaryButtonStyle: CSSProperties = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formPrimaryMinWidth,
  padding: "0 18px",
  borderRadius: radii.sm,
  border: "none",
  background: entryDrawerColors.blue,
  color: palette.surface,
  ...typography.control,
  fontWeight: fontWeight.bold,
  boxShadow: shadows.primaryButton,
};

export const deleteEntryButtonStyle: CSSProperties = {
  height: sizes.button.formHeight,
  minWidth: sizes.button.formSecondaryMinWidth,
  padding: "0 16px",
  borderRadius: radii.sm,
  border: `1px solid ${palette.dangerBorder}`,
  background: palette.surface,
  color: entryDrawerColors.red,
  ...typography.control,
  fontWeight: fontWeight.bold,
};

export function ActionRowButton({
  variant,
  ariaLabel,
  label,
  enabled,
  onClick,
}: {
  variant: "add" | "delete";
  ariaLabel: string;
  label: string | null;
  enabled: boolean;
  onClick: () => void;
}) {
  const baseColor = variant === "add" ? palette.success : entryDrawerColors.red;
  const color = enabled ? baseColor : entryDrawerColors.muted;
  return (
    <button
      type="button"
      onClick={ignoringRepeatedClicks(onClick)}
      disabled={!enabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      style={{
        background: "transparent",
        border: "none",
        padding: 0,
        cursor: enabled ? "pointer" : "default",
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <span
        aria-hidden
        style={{
          width: 28,
          height: 28,
          borderRadius: 999,
          border: `1.5px solid ${color}`,
          background: entryDrawerColors.bg,
          color,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {variant === "add" ? (
          <PlusIcon size={12} color="currentColor" />
        ) : (
          <MinusIcon size={12} color="currentColor" />
        )}
      </span>
      {label != null ? (
        <span
          style={{
            fontSize: fontSize.base,
            fontWeight: fontWeight.semibold,
            color,
          }}
        >
          {label}
        </span>
      ) : null}
    </button>
  );
}
