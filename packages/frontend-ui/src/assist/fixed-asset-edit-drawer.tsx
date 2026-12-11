"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";

import { AmountInput } from "../shared/amount-field.js";
import { useConfirmDialog } from "../shared/confirm-dialog.js";
import { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import { useBackStep } from "../shared/back-step.js";
import { useModalLifecycle } from "../shared/dismissible-layer.js";
import { DrawerFrame } from "../shared/drawer-frame.js";
import { debugAppError } from "../shared/app-error-text.js";
import { safeUserErrorMessage } from "../shared/safe-error-message.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  sizes,
  typography,
} from "../shared/design-tokens.js";
import {
  FormStyles,
  FormPrimaryButton,
  FormReadOnlyValue,
  FormSecondaryButton,
  FormTextInput,
} from "../shared/form-fields.js";
import {
  type DepreciationSnapshot,
  type EntryRecord,
  FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD,
  FIXED_ASSET_DISPOSAL_PROCEEDS_LABELS,
  FIXED_ASSET_PURCHASE_ENTRY_CHOICES,
  FIXED_ASSET_STATUS_LABELS,
  type FixedAssetAcquisitionPaidFrom,
  type FixedAssetDraft,
  fixedAssetDraftAcquisitionPaidFrom,
  fixedAssetDraftContent,
  fixedAssetDraftDepreciationSnapshot,
  type FixedAssetStatus,
  fixedAssetStatusRequiresDisposal,
  formatAmount,
  formatDepreciationRate,
  formatIsoLocalDate,
  isDepreciatedByTheLedger,
  MAX_FIXED_ASSET_USEFUL_LIFE_YEARS,
  MAX_TEXT_FIELD_LENGTH,
  MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS,
  fixedAssetPurchaseEntryLabel,
  parseAmount,
  parseIsoLocalDate,
  PURCHASE_ENTRY_NOT_FOR_EARLIER_ASSETS,
  PURCHASE_ENTRY_LOOKALIKE_NOTICE,
  PURCHASE_ENTRY_LOOKALIKE_TITLE,
  purchaseEntryLookalikeLines,
  purchaseEntryLookalikes,
  resolveFixedAssetDraftPreviewDate,
  revertFixedAssetDisposalDraft,
  straightLineDepreciationRate,
  validateFixedAssetDraft,
} from "@rubydogjp/openkk-driver";
import {
  DRAWER_CONTENT_BOTTOM_PADDING,
  VALIDATION_CARD_GAP,
  VALIDATION_CARD_MAX_HEIGHT,
  ValidationCard,
} from "../entries/entry-edit-controls.js";

export function fixedAssetDeleteMessage(
  acquisitionDate: string,
  status: FixedAssetStatus,
  periodStartDate: string,
  depreciatedByTheLedger: boolean,
): string {
  return depreciatedByTheLedger &&
    acquisitionDate < periodStartDate &&
    !fixedAssetStatusRequiresDisposal(status)
    ? "前の年からの資産を売った・捨てたときは、削除せずに「売却・廃棄」で記録してください。"
    : "削除すると元に戻せません。";
}

export function FixedAssetEditDrawer({
  mode,
  initialDraft: initialDraftProp,
  periodStartDate,
  periodEndDate,
  masterSetId,
  previewAsOf,
  accountOptions,
  savedEntries,
  onClose,
  onSave,
  onDelete,
}: {
  mode: "create" | "edit";
  accountOptions: ReadonlyArray<{ id: string; name: string }>;
  savedEntries: ReadonlyArray<EntryRecord>;
  initialDraft: FixedAssetDraft;
  periodStartDate: string;
  periodEndDate: string;
  masterSetId: string;
  previewAsOf: Date;
  onClose: () => void;
  onSave: (draft: FixedAssetDraft) => Promise<boolean>;
  onDelete: (() => Promise<boolean>) | null;
}) {
  const [initialDraft] = useState(initialDraftProp);
  const [draft, setDraft] = useState<FixedAssetDraft>(initialDraft);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [errorShownCount, setErrorShownCount] = useState(0);
  const showError = (text: string) => {
    setErrorText(text);
    setErrorShownCount((count) => count + 1);
  };
  const mutationLock = useRef(new ExclusiveActionLock());
  const { confirm, dialog } = useConfirmDialog();
  const recordedDisposal = fixedAssetStatusRequiresDisposal(
    initialDraft.status,
  );

  const calculatedPreview = useMemo(
    () =>
      fixedAssetPreviewSnapshot({
        draft,
        periodStartDate,
        periodEndDate,
        previewAsOf,
      }),
    [draft, periodEndDate, periodStartDate, previewAsOf],
  );
  const validationError = validateFixedAssetDraft({
    draft,
    periodStartDate,
    periodEndDate,
    storedUsefulLife: mode === "edit" ? initialDraft.usefulLife : null,
    currentBookValue:
      calculatedPreview?.bookValue ?? parseAmount(draft.acquisitionCost),
  });
  const canSave = validationError == null;

  const [initialDraftContent] = useState(() =>
    fixedAssetDraftContent(initialDraft),
  );
  const requestDismiss = () => {
    if (mutationLock.current.isLocked) return;
    if (fixedAssetDraftContent(draft) === initialDraftContent) {
      onClose();
      return;
    }
    void confirm({
      tone: "danger",
      title: "入力の破棄",
      body: ["入力した内容は保存されません。"],
      confirmLabel: "破棄する",
    }).then((confirmed) => {
      if (confirmed && !mutationLock.current.isLocked) onClose();
    });
  };
  const drawerRef = useModalLifecycle<HTMLElement>(requestDismiss, "layer");
  useBackStep(
    requestDismiss,
    () => fixedAssetDraftContent(draft) !== initialDraftContent,
  );

  const confirmPurchaseEntry = async (): Promise<boolean> => {
    const turnedOn =
      fixedAssetDraftAcquisitionPaidFrom(draft, periodStartDate) != null &&
      fixedAssetDraftAcquisitionPaidFrom(initialDraft, periodStartDate) == null;
    const lookalikes = turnedOn
      ? purchaseEntryLookalikes({
          draft,
          periodStartDate,
          entries: savedEntries,
        })
      : [];
    if (lookalikes.length === 0) return true;
    return confirm({
      tone: "danger",
      title: PURCHASE_ENTRY_LOOKALIKE_TITLE,
      body: [
        PURCHASE_ENTRY_LOOKALIKE_NOTICE,
        ...purchaseEntryLookalikeLines(lookalikes),
      ],
      confirmLabel: "保存する",
    });
  };

  const handleSave = async () => {
    if (!canSave) {
      showError(validationError);
      return;
    }
    const release = mutationLock.current.tryAcquire();
    if (release == null) return;
    if (!(await confirmPurchaseEntry())) {
      release();
      return;
    }
    setSaving(true);
    setErrorText(null);
    if (await saveAndClose(draft)) return;
    setSaving(false);
    release();
  };

  const saveAndClose = async (saved: FixedAssetDraft): Promise<boolean> => {
    try {
      if (await onSave(saved)) {
        onClose();
        return true;
      }
      showError("保存に失敗しました");
    } catch (error) {
      debugAppError(error);
      showError(safeUserErrorMessage(error, "保存に失敗しました"));
    }
    return false;
  };

  const handleUndoDisposal = async () => {
    if (!canSave) {
      showError(validationError);
      return;
    }
    const release = mutationLock.current.tryAcquire();
    if (release == null) return;
    const reverted = revertFixedAssetDisposalDraft(draft, {
      startDate: periodStartDate,
      endDate: periodEndDate,
    });
    const confirmed = await confirm({
      tone: "danger",
      title: "売却・廃棄の取り消し",
      body: [`${FIXED_ASSET_STATUS_LABELS[reverted.status]}に戻します。`],
      confirmLabel: "取り消す",
    });
    if (confirmed) {
      setSaving(true);
      setErrorText(null);
      if (await saveAndClose(reverted)) return;
      setSaving(false);
    }
    release();
  };

  const handleDelete = async () => {
    if (onDelete == null) return;
    const release = mutationLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "danger",
        title: "固定資産の削除",
        body: [
          fixedAssetDeleteMessage(
            initialDraft.acquisitionDate,
            initialDraft.status,
            periodStartDate,
            isDepreciatedByTheLedger(initialDraft),
          ),
        ],
        confirmLabel: "削除する",
      });
      if (!confirmed) return;
      setDeleting(true);
      setErrorText(null);
      try {
        const ok = await onDelete();
        if (!ok) showError("削除に失敗しました");
      } catch (error) {
        debugAppError(error);
        showError(safeUserErrorMessage(error, "削除に失敗しました"));
      } finally {
        setDeleting(false);
      }
    } finally {
      release();
    }
  };

  return (
    <>
      <FormStyles />

      <DrawerFrame
        label={mode === "create" ? "固定資産の追加" : "固定資産の編集"}
        drawerRef={drawerRef}
        onBackdropClick={requestDismiss}
      >
        <header
          style={{
            height: sizes.drawer.headerHeight,
            padding: "0 20px",
            background: palette.surface,
            borderBottom: `1px solid ${palette.borderStrong}`,
            display: "flex",
            alignItems: "center",
            flexShrink: 0,
          }}
        >
          <div
            style={{
              fontSize: fontSize.lg,
              fontWeight: fontWeight.bold,
              color: palette.text,
            }}
          >
            {mode === "create" ? "固定資産の追加" : "固定資産の編集"}
          </div>
        </header>

        <div
          style={{
            flex: 1,
            overflow: "auto",
            padding: `20px 20px calc(${DRAWER_CONTENT_BOTTOM_PADDING + VALIDATION_CARD_GAP}px + ${VALIDATION_CARD_MAX_HEIGHT})`,
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          <Field label="名称">
            <FormTextInput
              value={draft.name}
              onChange={(value) => setDraft({ ...draft, name: value })}
              readOnly={false}
              width={null}
              placeholder={null}
              ariaLabel={null}
            />
          </Field>
          <Field label="勘定科目">
            <AccountField
              value={draft.bookAccountId}
              options={accountOptions}
              onChange={(value) => setDraft({ ...draft, bookAccountId: value })}
            />
          </Field>
          <Field label="取得日">
            <DateInput
              value={draft.acquisitionDate}
              max={periodEndDate}
              onChange={(value) =>
                setDraft({ ...draft, acquisitionDate: value })
              }
              min={FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD}
            />
          </Field>
          <Field label="取得価額">
            <AmountInput
              invalid={false}
              signed={false}
              value={draft.acquisitionCost}
              onChange={(value) =>
                setDraft({ ...draft, acquisitionCost: value })
              }
              ariaLabel={null}
            />
          </Field>
          <Field label="購入の仕訳">
            {draft.acquisitionDate < periodStartDate ? (
              <FormReadOnlyValue width={null}>
                {PURCHASE_ENTRY_NOT_FOR_EARLIER_ASSETS}
              </FormReadOnlyValue>
            ) : (
              <PurchaseEntryField
                value={draft.acquisitionPaidFrom}
                onChange={(value) =>
                  setDraft({ ...draft, acquisitionPaidFrom: value })
                }
              />
            )}
          </Field>
          <Field label="耐用年数 (年)">
            <UsefulLifeInput
              value={draft.usefulLife}
              min={usefulLifeMinimum(
                mode === "edit" ? initialDraft.usefulLife : null,
              )}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  usefulLife: value,
                  depreciationRate:
                    value === initialDraft.usefulLife
                      ? initialDraft.depreciationRate
                      : straightLineDepreciationRate(masterSetId, value),
                })
              }
            />
          </Field>
          <Field label="期首の未償却残高">
            {draft.acquisitionDate < periodStartDate ? (
              <AmountInput
                invalid={false}
                signed={false}
                value={draft.openingBookValue}
                onChange={(value) =>
                  setDraft({ ...draft, openingBookValue: value })
                }
                ariaLabel={null}
              />
            ) : (
              <FormReadOnlyValue width={null}>
                今期に取得した資産にはありません
              </FormReadOnlyValue>
            )}
          </Field>
          <Field label="事業割合 (%)">
            <BusinessRateField
              value={draft.businessRateInput}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  businessRateInput: value,
                  businessRate:
                    value === initialDraft.businessRateInput
                      ? initialDraft.businessRate
                      : null,
                })
              }
            />
          </Field>
          {mode === "edit" && !recordedDisposal ? (
            <Field label="状態">
              <StatusField
                value={draft.status}
                onChange={(value) => setDraft({ ...draft, status: value })}
              />
            </Field>
          ) : null}
          {mode === "edit" && recordedDisposal ? (
            <RecordedDisposal
              draft={initialDraft}
              disabled={saving || deleting}
              onUndo={handleUndoDisposal}
            />
          ) : null}

          <DepreciationPreview
            rate={formatDepreciationRate(draft.depreciationRate)}
            snapshot={calculatedPreview}
          />
        </div>

        <footer
          style={{
            position: "relative",
            padding: "16px 20px",
            borderTop: `1px solid ${palette.borderStrong}`,
            background: palette.surface,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
          }}
        >
          {errorText != null ? (
            <div
              key={errorShownCount}
              style={{
                position: "absolute",
                left: 20,
                right: 20,
                bottom: `calc(100% + ${VALIDATION_CARD_GAP}px)`,
              }}
            >
              <ValidationCard messages={[errorText]} />
            </div>
          ) : null}
          {mode === "edit" && onDelete != null ? (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting || saving}
              style={{
                height: sizes.button.compactHeight,
                minWidth: 86,
                padding: "0 14px",
                borderRadius: radii.sm,
                border: `1px solid ${palette.dangerBorder}`,
                background: palette.dangerBg,
                color: palette.danger,
                fontSize: fontSize.base,
                fontWeight: fontWeight.bold,
                cursor: deleting || saving ? "default" : "pointer",
                opacity: deleting || saving ? 0.5 : 1,
              }}
            >
              {deleting ? "削除中…" : "削除"}
            </button>
          ) : (
            <span />
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <FormSecondaryButton
              onClick={requestDismiss}
              disabled={saving || deleting}
            >
              キャンセル
            </FormSecondaryButton>
            <FormPrimaryButton
              describedBy={null}
              onClick={handleSave}
              disabled={saving || deleting}
            >
              {saving ? "保存中…" : mode === "create" ? "作成" : "保存"}
            </FormPrimaryButton>
          </div>
        </footer>
      </DrawerFrame>
      {dialog}
    </>
  );
}

export function laterIsoDate(left: string, right: string): string {
  if (parseIsoLocalDate(left) == null) return right;
  if (parseIsoLocalDate(right) == null) return left;
  return left > right ? left : right;
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
      }}
    >
      <span
        style={{
          marginBottom: 8,
          fontSize: fontSize.base,
          fontWeight: fontWeight.semibold,
          color: palette.textLabel,
        }}
      >
        {label}
      </span>
      {children}
    </label>
  );
}

const controlStyle = {
  height: sizes.field.height,
  boxSizing: "border-box" as const,
  border: `1px solid ${palette.borderInput}`,
  borderRadius: radii.sm,
  background: palette.surface,
  padding: `0 ${sizes.field.paddingX}`,
  ...typography.input,
  color: palette.text,
  outline: "none",
  fontFamily: "inherit" as const,
};

export function DateInput({
  value,
  min,
  max,
  onChange,
}: {
  value: string;
  min: string | null;
  max: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="date"
      value={value}
      min={min ?? undefined}
      max={max ?? undefined}
      onChange={(event) => onChange(event.target.value)}
      style={{ ...controlStyle, width: "100%" }}
    />
  );
}

function usefulLifeMinimum(storedUsefulLife: number | null): number {
  return storedUsefulLife != null &&
    storedUsefulLife < MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS
    ? storedUsefulLife
    : MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS;
}

function UsefulLifeInput({
  value,
  min,
  onChange,
}: {
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      type="number"
      min={min}
      max={MAX_FIXED_ASSET_USEFUL_LIFE_YEARS}
      step={1}
      inputMode="numeric"
      value={Number.isFinite(value) && value > 0 ? value : ""}
      onChange={(event) => {
        const next = parseInt(event.target.value, 10);
        onChange(Number.isNaN(next) ? 0 : next);
      }}
      style={{ ...controlStyle, width: "100%" }}
    />
  );
}

const BUSINESS_RATE_PLACEHOLDER = "100";

function BusinessRateField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="text"
      inputMode="decimal"
      value={value}
      maxLength={MAX_TEXT_FIELD_LENGTH}
      placeholder={BUSINESS_RATE_PLACEHOLDER}
      onChange={(event) => onChange(event.target.value.trim())}
      style={{ ...controlStyle, width: "100%" }}
    />
  );
}

export function fixedAssetPreviewSnapshot(input: {
  draft: FixedAssetDraft;
  periodStartDate: string;
  periodEndDate: string;
  previewAsOf: Date;
}): DepreciationSnapshot | null {
  const asOf = resolveFixedAssetDraftPreviewDate(
    input.previewAsOf,
    input.draft.status,
    input.draft.disposalDate,
    parseIsoLocalDate(input.periodEndDate) ?? input.previewAsOf,
  );
  return fixedAssetDraftDepreciationSnapshot({
    draft: input.draft,
    periodStartDate: input.periodStartDate,
    asOf: formatIsoLocalDate(asOf),
  });
}

export function DepreciationPreview({
  rate,
  snapshot,
}: {
  rate: string;
  snapshot: DepreciationSnapshot | null;
}) {
  return (
    <div
      style={{
        display: "grid",
        gap: 6,
        padding: 16,
        background: palette.surfaceTint,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: radii.sm,
      }}
    >
      <div
        style={{
          fontSize: fontSize.sm,
          fontWeight: fontWeight.semibold,
          color: palette.textLabel,
        }}
      >
        償却の自動計算 (定額法)
      </div>
      <PreviewRow label="償却率" value={rate} />
      <PreviewRow label="償却期間" value={snapshot?.periodLabel || "—"} />
      <PreviewRow
        label="進捗"
        value={
          snapshot == null
            ? "—"
            : `${Math.round(snapshot.progress * 100)}% (${snapshot.remainingLabel})`
        }
      />
      <PreviewRow
        label="帳簿価額"
        value={
          snapshot == null ? "—" : `${formatAmount(snapshot.bookValue)} 円`
        }
      />
      <PreviewRow
        label="当期償却費"
        value={
          snapshot == null ? "—" : `${formatAmount(snapshot.depreciation)} 円`
        }
      />
    </div>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span style={{ fontSize: fontSize.sm, color: palette.textLabel }}>
        {label}
      </span>
      <span
        style={{
          fontSize: fontSize.sm,
          color: palette.text,
          fontWeight: fontWeight.semibold,
        }}
      >
        {value}
      </span>
    </div>
  );
}

function AccountField({
  value,
  options,
  onChange,
}: {
  value: string | null;
  options: ReadonlyArray<{ id: string; name: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <select
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
      style={{ ...controlStyle, width: "100%" }}
    >
      {value == null ? (
        <option value="" disabled>
          選んでください
        </option>
      ) : null}
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </select>
  );
}

const NO_PURCHASE_ENTRY_VALUE = "";

function PurchaseEntryField({
  value,
  onChange,
}: {
  value: FixedAssetAcquisitionPaidFrom | null;
  onChange: (value: FixedAssetAcquisitionPaidFrom | null) => void;
}) {
  return (
    <select
      value={value ?? NO_PURCHASE_ENTRY_VALUE}
      onChange={(event) =>
        onChange(
          FIXED_ASSET_PURCHASE_ENTRY_CHOICES.find(
            (choice) =>
              (choice ?? NO_PURCHASE_ENTRY_VALUE) === event.target.value,
          ) ?? null,
        )
      }
      style={{ ...controlStyle, width: "100%" }}
    >
      {FIXED_ASSET_PURCHASE_ENTRY_CHOICES.map((choice) => (
        <option
          key={choice ?? NO_PURCHASE_ENTRY_VALUE}
          value={choice ?? NO_PURCHASE_ENTRY_VALUE}
        >
          {fixedAssetPurchaseEntryLabel(choice)}
        </option>
      ))}
    </select>
  );
}

function RecordedDisposal({
  draft,
  disabled,
  onUndo,
}: {
  draft: FixedAssetDraft;
  disabled: boolean;
  onUndo: () => void;
}) {
  const rows: Array<[string, string]> = [
    ["状態", FIXED_ASSET_STATUS_LABELS[draft.status]],
    ["処分日", draft.disposalDate ?? ""],
    ...(draft.status === "sold"
      ? ([["売却額", `${draft.disposalPrice ?? "0"} 円`]] as Array<
          [string, string]
        >)
      : []),
    ...(draft.status === "sold" && parseAmount(draft.disposalPrice ?? "0") > 0
      ? ([
          [
            "代金の入った先",
            FIXED_ASSET_DISPOSAL_PROCEEDS_LABELS[
              draft.disposalProceedsTo ?? "bank"
            ],
          ],
        ] as Array<[string, string]>)
      : []),
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {rows.map(([label, value]) => (
        <Field key={label} label={label}>
          <FormReadOnlyValue width={null}>{value}</FormReadOnlyValue>
        </Field>
      ))}
      <div>
        <FormSecondaryButton onClick={onUndo} disabled={disabled}>
          売却・廃棄の取り消し
        </FormSecondaryButton>
      </div>
    </div>
  );
}

function StatusField({
  value,
  onChange,
}: {
  value: FixedAssetStatus;
  onChange: (value: FixedAssetStatus) => void;
}) {
  const options: FixedAssetStatus[] = ["active", "retired"];
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value as FixedAssetStatus)}
      style={controlStyle}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {FIXED_ASSET_STATUS_LABELS[option]}
        </option>
      ))}
    </select>
  );
}
