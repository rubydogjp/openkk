"use client";

import { Fragment, useEffect, useRef, useState } from "react";

import { StepFormRow } from "../steps/step-ui.js";
import { AmountInput } from "../shared/amount-field.js";
import { DatePickerButton } from "../shared/date-picker.js";
import { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import { useBackStep } from "../shared/back-step.js";
import { useModalLifecycle } from "../shared/dismissible-layer.js";
import { useConfirmDialog } from "../shared/confirm-dialog.js";
import {
  DRAWER_SLIDE_IN_ANIMATION,
  DRAWER_SLIDE_IN_KEYFRAMES,
} from "../shared/drawer-frame.js";
import { debugAppError } from "../shared/app-error-text.js";
import { safeUserErrorMessage } from "../shared/safe-error-message.js";
import {
  fontSize,
  fontWeight,
  palette,
  radii,
  rings,
  shadows,
  sizes,
} from "../shared/design-tokens.js";
import {
  entryLineValueDifferences,
  resolveGuideBookAccount,
  type QuickGuideOption,
  type QuickGuidePage,
  type QuickGuideTemplate,
  MAX_ENTRY_LINES,
  formatAmount,
  isWholeAmountText,
  parseAmount,
} from "@rubydogjp/openkk-driver";
import {
  QuickGuidePanel,
  QuickGuideTriggerButton,
} from "./quick-guide-panel.js";
import {
  entryFormContent,
  entryFormStateToEntryDraft,
  entryToFormState,
  newEntryLinePair,
  type EntryFormState,
  type EntryLinePair,
} from "./entry-edit-model.js";
import {
  AccountPicker,
  ActionRowButton,
  BalanceIndicator,
  CardDivider,
  CONFIRMS_TYPED_TEXT_ATTRIBUTE,
  deleteEntryButtonStyle,
  entryDrawerColors,
  primaryButtonStyle,
  secondaryButtonStyle,
  StackedField,
  SuggestionInput,
  TextFieldInput,
  UNCONFIRMED_INPUT_CLASS,
  DRAWER_CONTENT_BOTTOM_PADDING,
  VALIDATION_CARD_GAP,
  VALIDATION_CARD_MAX_HEIGHT,
  ValidationCard,
} from "./entry-edit-controls.js";
import { CloseIcon } from "../shared/icons.js";
import type {
  EntrySharedLineField,
  EntryDraft,
  EntryMasterAccountOption,
  EntryMasterCategoryOption,
  EntrySuggestions,
} from "@rubydogjp/openkk-driver";
import {
  WHOLE_AMOUNT_MESSAGE,
  validateEntryAmounts,
  entryRowProblems,
  validateBusinessRate,
  validateEntryDate,
  validateEntryLineCount,
} from "./entry-edit-validation.js";
import { ignoringRepeatedClicks } from "../shared/repeated-clicks.js";

const BUSINESS_RATE_PRESETS = [
  "100",
  "90",
  "80",
  "70",
  "60",
  "50",
  "40",
  "30",
  "20",
  "10",
  "0",
];

function lineValueDifferencesMessage(
  fields: readonly EntrySharedLineField[],
): string {
  return `この仕訳は、行ごとに${fields.join("・")}が違います。保存すると、どの行もここの値にそろいます。`;
}

export function EntryEditDrawer(props: {
  entry: EntryDraft;
  accountOptions: EntryMasterAccountOption[];
  taxCategoryOptions: EntryMasterCategoryOption[];
  businessCategoryOptions: EntryMasterCategoryOption[];
  suggestions: EntrySuggestions;
  mode: "create" | "edit";
  minDate: string | null;
  maxDate: string | null;
  onSave: (draft: EntryDraft) => Promise<void> | void;
  onDelete: (() => Promise<void> | void) | null;
  onClose: () => void;
}) {
  const linePairIdSequence = useRef(0);
  const nextLinePairId = () => {
    linePairIdSequence.current += 1;
    return `row-${linePairIdSequence.current}`;
  };
  const [draft, setDraft] = useState<EntryFormState>(() =>
    entryToFormState(props.entry, nextLinePairId),
  );
  const [storedLineValueDifferences] = useState(() =>
    entryLineValueDifferences(props.entry),
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [triedSave, setTriedSave] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const mutationLock = useRef(new ExclusiveActionLock());

  const [guideStack, setGuideStack] = useState<QuickGuidePage[]>([]);

  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [initialDraft] = useState(draft);
  const [initialDraftContent] = useState(() => entryFormContent(draft));
  const hasEnteredLines =
    props.mode === "edit" ||
    draft.pairs.length > 1 ||
    draft.pairs.some(
      (pair) =>
        pair.debitAmount.trim() !== "" || pair.creditAmount.trim() !== "",
    );

  const requestDismiss = () => {
    if (mutationLock.current.isLocked) return;
    if (entryFormContent(draft) === initialDraftContent) {
      props.onClose();
      return;
    }
    void confirm({
      tone: "danger",
      title: "入力の破棄",
      body: ["入力した内容は保存されません。"],
      confirmLabel: "破棄する",
    }).then((confirmed) => {
      if (confirmed && !mutationLock.current.isLocked) props.onClose();
    });
  };
  const drawerRef = useModalLifecycle<HTMLElement>(requestDismiss, "layer");
  useBackStep(
    requestDismiss,
    () => entryFormContent(draft) !== initialDraftContent,
  );

  const update = (patch: Partial<EntryFormState>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const draftWhenFieldOpened = useRef<EntryFormState>(draft);
  const rememberDraft = () => {
    draftWhenFieldOpened.current = draft;
  };
  const restoreDraftFields = (fields: Array<keyof EntryFormState>) => () =>
    update(
      Object.fromEntries(
        fields.map((field) => [field, draftWhenFieldOpened.current[field]]),
      ),
    );

  const updatePartner = (value: string) => update({ partner: value });

  const updateTaxCategory = (value: string) =>
    update({
      taxCategory: value,
      storedTaxCategoryId:
        value === initialDraft.taxCategory
          ? initialDraft.storedTaxCategoryId
          : null,
    });

  const updateBusinessCategory = (value: string) =>
    update({
      businessCategory: value,
      storedBusinessCategoryId:
        value === initialDraft.businessCategory
          ? initialDraft.storedBusinessCategoryId
          : null,
    });

  const updateRow = (index: number, patch: Partial<EntryLinePair>) => {
    setDraft((current) => ({
      ...current,
      pairs: current.pairs.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    }));
  };

  const addRow = () => {
    const defaultDebit =
      props.accountOptions.find(
        (account) => account.accountType === "expense",
      ) ??
      props.accountOptions[0] ??
      null;
    const defaultCredit =
      props.accountOptions.find((account) => account.accountType === "asset") ??
      props.accountOptions[0] ??
      null;
    setDraft((current) => ({
      ...current,
      pairs: [
        ...current.pairs,
        newEntryLinePair(nextLinePairId(), defaultDebit, defaultCredit),
      ],
    }));
  };

  const removeRow = (index: number) => {
    setDraft((current) => ({
      ...current,
      pairs: current.pairs.filter((_, i) => i !== index),
    }));
  };

  const guideTriggerRef = useRef<HTMLButtonElement>(null);
  const guideWasOpenRef = useRef(false);
  const guideOpen = guideStack.length > 0;
  useEffect(() => {
    if (guideWasOpenRef.current && !guideOpen) guideTriggerRef.current?.focus();
    guideWasOpenRef.current = guideOpen;
  }, [guideOpen]);

  const openGuide = () => setGuideStack(["top"]);
  const closeGuide = () => setGuideStack([]);
  const pushGuide = (next: QuickGuidePage) =>
    setGuideStack((current) => [...current, next]);
  const popGuide = () =>
    setGuideStack((current) =>
      current.length <= 1 ? [] : current.slice(0, -1),
    );

  const findAccountByName = (name: string): EntryMasterAccountOption | null =>
    resolveGuideBookAccount(name, props.accountOptions);

  const applyGuideTemplate = (template: QuickGuideTemplate) => {
    const debit = findAccountByName(template.debitAccountName);
    const credit = findAccountByName(template.creditAccountName);
    const withheldTax =
      template.withheldTaxAccountName == null
        ? null
        : findAccountByName(template.withheldTaxAccountName);
    const missingName =
      debit == null
        ? template.debitAccountName
        : credit == null
          ? template.creditAccountName
          : template.withheldTaxAccountName != null && withheldTax == null
            ? template.withheldTaxAccountName
            : null;
    if (debit == null || credit == null || missingName != null) {
      setErrorText(`勘定科目「${missingName}」が見つかりません`);
      return;
    }
    setDraft((current) => {
      const templateDescription = template.description?.trim() ?? "";
      const shouldSetDescription =
        templateDescription !== "" && current.description.trim() === "";
      const newDescription = shouldSetDescription
        ? templateDescription
        : current.description;
      const templateRatePercent = template.businessRatePercent;
      return {
        ...current,
        description: newDescription,
        businessRateInput:
          templateRatePercent == null
            ? current.businessRateInput
            : String(Math.max(0, Math.min(100, templateRatePercent))),
        businessRate: templateRatePercent == null ? current.businessRate : null,
        pairs: [
          newEntryLinePair(nextLinePairId(), debit, credit),
          ...(withheldTax == null
            ? []
            : [newEntryLinePair(nextLinePairId(), withheldTax, null)]),
        ],
      };
    });
    setErrorText(null);
    closeGuide();
  };

  const handleGuideSelectOption = (option: QuickGuideOption) => {
    const template = option.template;
    if (template != null) {
      if (!hasEnteredLines) {
        applyGuideTemplate(template);
        return;
      }
      void confirm({
        tone: "danger",
        title: "テンプレートの適用",
        body: ["入力した行は消えます。"],
        confirmLabel: "適用する",
      }).then((confirmed) => {
        if (confirmed) applyGuideTemplate(template);
      });
      return;
    }
    if (option.nextPage != null) {
      pushGuide(option.nextPage);
      return;
    }
    if (option.close) {
      closeGuide();
    }
  };

  const debitTotal = draft.pairs.reduce(
    (sum, row) => sum + parseAmount(row.debitAmount),
    0,
  );
  const creditTotal = draft.pairs.reduce(
    (sum, row) => sum + parseAmount(row.creditAmount),
    0,
  );
  const amountProblem = draft.pairs
    .flatMap((row) => [row.debitAmount, row.creditAmount])
    .every(isWholeAmountText)
    ? null
    : WHOLE_AMOUNT_MESSAGE;
  const isBalanced =
    Number.isSafeInteger(debitTotal) &&
    Number.isSafeInteger(creditTotal) &&
    debitTotal === creditTotal &&
    debitTotal > 0;
  const hasDescription = draft.description.trim() !== "";
  const allRowsValid = draft.pairs.every((row) => {
    const hasDebit = parseAmount(row.debitAmount) > 0;
    const hasCredit = parseAmount(row.creditAmount) > 0;
    if (!hasDebit && !hasCredit) return false;
    const debitValid = !hasDebit || row.debitAccountName.trim() !== "";
    const creditValid = !hasCredit || row.creditAccountName.trim() !== "";
    return debitValid && creditValid;
  });

  const validationMessages: string[] = [];
  const dateValidationMessage = validateEntryDate(
    draft.date,
    props.minDate,
    props.maxDate,
  );
  if (dateValidationMessage != null)
    validationMessages.push(dateValidationMessage);
  const amountValidationMessage = validateEntryAmounts(
    draft.pairs.map((row) => row.debitAmount),
    draft.pairs.map((row) => row.creditAmount),
  );
  if (amountValidationMessage != null)
    validationMessages.push(amountValidationMessage);
  const businessRateValidationMessage = validateBusinessRate(
    draft.businessRateInput,
    props.mode === "edit" ? initialDraft.businessRateInput : null,
  );
  if (businessRateValidationMessage != null) {
    validationMessages.push(businessRateValidationMessage);
  }
  const entryLineCount = draft.pairs.reduce(
    (count, row) =>
      count +
      (parseAmount(row.debitAmount) > 0 ? 1 : 0) +
      (parseAmount(row.creditAmount) > 0 ? 1 : 0),
    0,
  );
  const lineCountValidationMessage = validateEntryLineCount(entryLineCount);
  if (lineCountValidationMessage != null)
    validationMessages.push(lineCountValidationMessage);
  if (!hasDescription) validationMessages.push("摘要を入力してください");
  const hasZeroAmountLine = draft.pairs.some((row) =>
    [row.debitAmount, row.creditAmount].some(
      (amount) =>
        amount.trim() !== "" &&
        isWholeAmountText(amount) &&
        parseAmount(amount) === 0,
    ),
  );
  if (hasZeroAmountLine) {
    validationMessages.push(
      "金額が 0 円の行は保存できません。金額を入れるか、その行を消してください (前の版で入れた 0 円の行も同じです)",
    );
  } else if (!allRowsValid) {
    validationMessages.push(
      "入力した行の勘定科目と金額をすべて入力してください",
    );
  }
  if (!isBalanced && amountValidationMessage == null)
    validationMessages.push(
      `借方金額と貸方金額の合計を一致させてください。差額: ¥${formatAmount(
        Math.abs(debitTotal - creditTotal),
      )}`,
    );

  const rowProblems = triedSave ? entryRowProblems(draft.pairs) : [];

  const handleSave = async () => {
    setTriedSave(true);
    if (validationMessages.length > 0) return;
    const release = mutationLock.current.tryAcquire();
    if (release == null) return;
    setSaving(true);
    setErrorText(null);
    try {
      await props.onSave(
        entryFormStateToEntryDraft(draft, props.accountOptions),
      );
    } catch (error) {
      debugAppError(error);
      setErrorText(safeUserErrorMessage(error, "保存に失敗しました"));
      setSaving(false);
      release();
    }
  };

  const handleDelete = async () => {
    if (props.onDelete == null) return;
    const release = mutationLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "danger",
        title: "仕訳の削除",
        body: ["削除すると元に戻せません。"],
        confirmLabel: "削除する",
      });
      if (!confirmed) return;
      setDeleting(true);
      setErrorText(null);
      try {
        await props.onDelete();
      } catch (error) {
        debugAppError(error);
        setErrorText(safeUserErrorMessage(error, "削除に失敗しました"));
      } finally {
        setDeleting(false);
      }
    } finally {
      release();
    }
  };

  const footerMessages =
    triedSave && validationMessages.length > 0
      ? validationMessages
      : errorText != null
        ? [errorText]
        : [];

  return (
    <>
      <div
        onClick={ignoringRepeatedClicks(requestDismiss)}
        aria-hidden="true"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 49,
          background: "transparent",
        }}
      />
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={props.mode === "create" ? "仕訳の新規作成" : "仕訳の編集"}
        tabIndex={-1}
        className="bk-entry-drawer bk-drawer"
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: sizes.drawer.width,
          maxWidth: "100vw",
          background: entryDrawerColors.bg,
          boxShadow: shadows.drawer,
          borderLeft: `1px solid ${entryDrawerColors.border}`,
          zIndex: 51,
          display: "flex",
          flexDirection: "column",
          animation: DRAWER_SLIDE_IN_ANIMATION,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <style>{`
          ${DRAWER_SLIDE_IN_KEYFRAMES}
          .bk-drawer-input { box-shadow: ${shadows.inputInset}; }
          .bk-drawer-input:focus {
            border-color: ${entryDrawerColors.blue} !important;
            box-shadow: 0 0 0 1px ${entryDrawerColors.blue}, ${rings.brandFocus}, ${shadows.inputInset};
          }
          .${UNCONFIRMED_INPUT_CLASS}:focus {
            border-color: ${palette.warning} !important;
            box-shadow: 0 0 0 1px ${palette.warning}, ${shadows.inputInset};
          }
          .bk-drawer-menu-item { transition: background 80ms ease; }
          .bk-drawer-menu-item:hover { background: #F1F5F9; }
        `}</style>

        <header
          style={{
            height: sizes.drawer.headerHeight,
            padding: "0 20px",
            background: entryDrawerColors.bg,
            borderBottom: `1px solid ${entryDrawerColors.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              fontSize: fontSize.lg,
              fontWeight: fontWeight.bold,
              color: entryDrawerColors.text,
            }}
          >
            {props.mode === "create" ? "仕訳の新規作成" : "仕訳の編集"}
          </div>
          <button
            type="button"
            aria-label="閉じる"
            className="bk-phone-tap-target"
            onClick={requestDismiss}
            disabled={saving || deleting}
            style={{
              width: 32,
              height: 32,
              border: "none",
              background: "transparent",
              cursor: saving || deleting ? "default" : "pointer",
              opacity: saving || deleting ? 0.5 : 1,
              color: entryDrawerColors.soft,
              borderRadius: radii.sm,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              flexShrink: 0,
            }}
          >
            <CloseIcon size={18} color="currentColor" />
          </button>
        </header>

        <div
          style={{
            flex: 1,
            overflow: "auto",
            padding: `20px 20px calc(${DRAWER_CONTENT_BOTTOM_PADDING + VALIDATION_CARD_GAP}px + ${VALIDATION_CARD_MAX_HEIGHT})`,
            display: "flex",
            flexDirection: "column",
            gap: 16,
            background: palette.formGroupBg,
          }}
        >
          {guideStack.length > 0 ? (
            <QuickGuidePanel
              page={guideStack[guideStack.length - 1]!}
              canGoBack={guideStack.length > 1}
              onBack={popGuide}
              onClose={closeGuide}
              onSelectOption={handleGuideSelectOption}
            />
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <QuickGuideTriggerButton
                  onClick={openGuide}
                  buttonRef={guideTriggerRef}
                />
              </div>

              <StepFormRow
                label="日付"
                control={
                  <DatePickerButton
                    invalid={triedSave && dateValidationMessage != null}
                    ariaLabel="日付"
                    value={draft.date}
                    minDate={props.minDate}
                    maxDate={props.maxDate}
                    onChange={(value) => update({ date: value })}
                  />
                }
                hint={null}
                divider={false}
              />

              <div
                style={{
                  background: entryDrawerColors.bg,
                  border: `1px solid ${palette.borderEmphasis}`,
                  borderRadius: 12,
                  flexShrink: 0,
                }}
              >
                {draft.pairs.map((row, index) => (
                  <Fragment key={row.id}>
                    {index > 0 ? <CardDivider /> : null}
                    <div
                      style={{
                        padding: 18,
                        display: "flex",
                        flexDirection: "column",
                        gap: 12,
                      }}
                    >
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          columnGap: 16,
                          rowGap: 12,
                        }}
                      >
                        <StackedField label="借方科目">
                          <AccountPicker
                            invalid={rowProblems[index]?.debitAccount === true}
                            ariaLabel="借方科目"
                            popupAlign="left"
                            selectedId={row.debitAccountId}
                            value={row.debitAccountName}
                            accountType={row.debitAccountType}
                            onChange={(option) =>
                              updateRow(index, {
                                debitAccountId: option.id,
                                debitAccountName: option.name,
                                debitAccountType: option.accountType,
                              })
                            }
                            options={props.accountOptions}
                          />
                        </StackedField>
                        <StackedField label="貸方科目">
                          <AccountPicker
                            invalid={rowProblems[index]?.creditAccount === true}
                            ariaLabel="貸方科目"
                            popupAlign="right"
                            selectedId={row.creditAccountId}
                            value={row.creditAccountName}
                            accountType={row.creditAccountType}
                            onChange={(option) =>
                              updateRow(index, {
                                creditAccountId: option.id,
                                creditAccountName: option.name,
                                creditAccountType: option.accountType,
                              })
                            }
                            options={props.accountOptions}
                          />
                        </StackedField>
                        <StackedField label="借方金額">
                          <AmountInput
                            invalid={rowProblems[index]?.debitAmount === true}
                            signed={false}
                            value={row.debitAmount}
                            onChange={(value) =>
                              updateRow(index, { debitAmount: value })
                            }
                            ariaLabel={null}
                          />
                        </StackedField>
                        <StackedField label="貸方金額">
                          <AmountInput
                            invalid={rowProblems[index]?.creditAmount === true}
                            signed={false}
                            value={row.creditAmount}
                            onChange={(value) =>
                              updateRow(index, { creditAmount: value })
                            }
                            ariaLabel={null}
                          />
                        </StackedField>
                      </div>

                      <div
                        style={{
                          marginTop: 4,
                          display: "flex",
                          justifyContent: "flex-end",
                        }}
                      >
                        <ActionRowButton
                          variant="delete"
                          ariaLabel="この行を削除"
                          enabled={draft.pairs.length > 1}
                          onClick={() => removeRow(index)}
                          label={null}
                        />
                      </div>
                    </div>
                  </Fragment>
                ))}
                <CardDivider />

                <div
                  style={{
                    padding: 18,
                    display: "flex",
                    justifyContent: "flex-end",
                  }}
                >
                  <ActionRowButton
                    variant="add"
                    ariaLabel="行を追加"
                    label="行を追加"
                    enabled={draft.pairs.length < MAX_ENTRY_LINES / 2}
                    onClick={addRow}
                  />
                </div>
              </div>

              <StepFormRow
                label="摘要"
                control={
                  <div style={{ width: 320, maxWidth: "100%" }}>
                    <TextFieldInput
                      invalid={triedSave && !hasDescription}
                      ariaLabel="摘要"
                      value={draft.description}
                      onChange={(value) => update({ description: value })}
                    />
                  </div>
                }
                hint={null}
                divider={false}
              />
              <StepFormRow
                label="取引先"
                control={
                  <div style={{ width: 200, maxWidth: "100%" }}>
                    <SuggestionInput
                      invalid={false}
                      value={draft.partner}
                      onChange={updatePartner}
                      options={props.suggestions.partner}
                      ariaLabel="取引先"
                      onOpen={rememberDraft}
                      onRestore={restoreDraftFields(["partner"])}
                      typedTextIsValue={true}
                      clearLabel={"取引先なし"}
                      placeholder="取引先を入力"
                      align="left"
                      inputMode={null}
                    />
                  </div>
                }
                hint={null}
                divider={false}
              />
              <StepFormRow
                label="事業割合 (%)"
                control={
                  <div style={{ width: 120 }}>
                    <SuggestionInput
                      invalid={
                        triedSave && businessRateValidationMessage != null
                      }
                      value={draft.businessRateInput}
                      onChange={(next) =>
                        update({
                          businessRateInput: next.trim(),
                          businessRate:
                            next.trim() === initialDraft.businessRateInput
                              ? initialDraft.businessRate
                              : null,
                        })
                      }
                      options={BUSINESS_RATE_PRESETS}
                      ariaLabel="事業割合 (%)"
                      onOpen={rememberDraft}
                      onRestore={restoreDraftFields([
                        "businessRateInput",
                        "businessRate",
                      ])}
                      typedTextIsValue={true}
                      clearLabel={null}
                      placeholder="100"
                      align="right"
                      inputMode="decimal"
                    />
                  </div>
                }
                hint={null}
                divider={false}
              />
              <StepFormRow
                label="税区分"
                control={
                  <div style={{ width: 120 }}>
                    <SuggestionInput
                      invalid={false}
                      value={draft.taxCategory}
                      onChange={updateTaxCategory}
                      options={mergeOptions(
                        props.taxCategoryOptions.map((option) => option.name),
                        props.suggestions.taxCategory,
                      )}
                      ariaLabel="税区分"
                      onOpen={rememberDraft}
                      onRestore={restoreDraftFields([
                        "taxCategory",
                        "storedTaxCategoryId",
                      ])}
                      typedTextIsValue={false}
                      clearLabel={null}
                      placeholder="未選択"
                      align="left"
                      inputMode={null}
                    />
                  </div>
                }
                hint={null}
                divider={false}
              />
              <StepFormRow
                label="事業区分"
                control={
                  <div style={{ width: 120 }}>
                    <SuggestionInput
                      invalid={false}
                      value={draft.businessCategory}
                      onChange={updateBusinessCategory}
                      options={mergeOptions(
                        props.businessCategoryOptions.map(
                          (option) => option.name,
                        ),
                        props.suggestions.businessCategory,
                      )}
                      ariaLabel="事業区分"
                      onOpen={rememberDraft}
                      onRestore={restoreDraftFields([
                        "businessCategory",
                        "storedBusinessCategoryId",
                      ])}
                      typedTextIsValue={false}
                      clearLabel={null}
                      placeholder="未選択"
                      align="left"
                      inputMode={null}
                    />
                  </div>
                }
                hint={null}
                divider={false}
              />
              {storedLineValueDifferences.length > 0 ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: fontSize.sm,
                    color: palette.textLabel,
                    lineHeight: 1.5,
                  }}
                >
                  {lineValueDifferencesMessage(storedLineValueDifferences)}
                </p>
              ) : null}
            </>
          )}
        </div>

        <footer
          style={{
            position: "relative",
            padding: "16px 20px",
            borderTop: `1px solid ${entryDrawerColors.border}`,
            background: entryDrawerColors.bg,
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
          }}
        >
          {footerMessages.length > 0 ? (
            <div
              style={{
                position: "absolute",
                left: 20,
                right: 20,
                bottom: `calc(100% + ${VALIDATION_CARD_GAP}px)`,
              }}
            >
              <ValidationCard messages={footerMessages} />
            </div>
          ) : null}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              width: "100%",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                minWidth: 0,
              }}
            >
              {props.mode === "edit" && props.onDelete != null ? (
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleting || saving}
                  style={{
                    ...deleteEntryButtonStyle,
                    opacity: deleting || saving ? 0.5 : 1,
                    cursor: deleting || saving ? "default" : "pointer",
                  }}
                >
                  {deleting ? "削除中…" : "削除"}
                </button>
              ) : null}
              <BalanceIndicator
                debitAmount={debitTotal}
                creditAmount={creditTotal}
                amountProblem={amountProblem}
              />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                onClick={requestDismiss}
                disabled={saving || deleting}
                style={{
                  ...secondaryButtonStyle,
                  opacity: saving || deleting ? 0.5 : 1,
                  cursor: saving || deleting ? "default" : "pointer",
                }}
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || deleting}
                {...{ [CONFIRMS_TYPED_TEXT_ATTRIBUTE]: "" }}
                style={{
                  ...primaryButtonStyle,
                  opacity: saving || deleting ? 0.5 : 1,
                  cursor: saving || deleting ? "default" : "pointer",
                }}
              >
                {saving ? "保存中…" : props.mode === "create" ? "作成" : "保存"}
              </button>
            </div>
          </div>
        </footer>
        {confirmDialog}
      </aside>
    </>
  );
}

function mergeOptions(
  primary: Iterable<string>,
  secondary: Iterable<string>,
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const option of [...primary, ...secondary]) {
    const trimmed = option.trim();
    if (trimmed === "" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    merged.push(trimmed);
  }
  return merged;
}
