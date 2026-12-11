"use client";

import { useMemo, useRef, useState } from "react";

import {
  FIXED_ASSET_DISPOSAL_PROCEEDS_LABELS,
  FIXED_ASSET_STATUS_LABELS,
  fixedAssetPurchaseEntryLabel,
  fixedAssetStatusRequiresDisposal,
  fixedAssetToDraft,
  formatAmount,
  formatBusinessRatePercent,
  formatDepreciationRate,
  isDepreciatedByTheLedger,
  PURCHASE_ENTRY_NOT_FOR_EARLIER_ASSETS,
  type FixedAsset,
} from "@rubydogjp/openkk-driver";

import {
  VALIDATION_CARD_GAP,
  ValidationCard,
} from "../entries/entry-edit-controls.js";
import { useBackStep } from "../shared/back-step.js";
import { useConfirmDialog } from "../shared/confirm-dialog.js";
import { ExclusiveActionLock } from "../shared/exclusive-action-lock.js";
import { safeUserErrorMessage } from "../shared/safe-error-message.js";
import {
  fontSize,
  palette,
  radii,
  sizes,
  fontWeight,
} from "../shared/design-tokens.js";
import { useDismissibleLayer } from "../shared/dismissible-layer.js";
import { DrawerFrame } from "../shared/drawer-frame.js";
import { SummaryRow } from "../shared/summary-row.js";
import {
  DepreciationPreview,
  fixedAssetDeleteMessage,
  fixedAssetPreviewSnapshot,
} from "./fixed-asset-edit-drawer.js";

const READ_ONLY_TITLE = "固定資産の内容";
const DELETE_FAILED_MESSAGE = "削除に失敗しました";
const NO_OPENING_BOOK_VALUE = "今期に取得した資産にはありません";

function yen(amount: number): string {
  return `${formatAmount(amount)} 円`;
}

function assetRows(
  asset: FixedAsset,
  periodStartDate: string,
): Array<{ label: string; value: string }> {
  const rows = [
    { label: "名称", value: asset.name },
    { label: "勘定科目", value: asset.accountName },
    { label: "取得日", value: asset.acquisitionDate },
    { label: "取得価額", value: yen(asset.acquisitionCost) },
    {
      label: "購入の仕訳",
      value:
        asset.acquisitionDate < periodStartDate
          ? PURCHASE_ENTRY_NOT_FOR_EARLIER_ASSETS
          : fixedAssetPurchaseEntryLabel(asset.acquisitionPaidFrom),
    },
    { label: "耐用年数", value: `${asset.usefulLife} 年` },
    {
      label: "期首の未償却残高",
      value:
        asset.acquisitionDate >= periodStartDate ||
        asset.openingBookValue == null
          ? NO_OPENING_BOOK_VALUE
          : yen(asset.openingBookValue),
    },
    {
      label: "事業割合",
      value: `${formatBusinessRatePercent(asset.businessRate)}%`,
    },
    { label: "状態", value: FIXED_ASSET_STATUS_LABELS[asset.status] },
  ];
  if (!fixedAssetStatusRequiresDisposal(asset.status)) return rows;
  return [
    ...rows,
    { label: "処分日", value: asset.disposalDate ?? "" },
    ...(asset.status === "sold"
      ? [
          { label: "売却額", value: yen(asset.disposalPrice ?? 0) },
          {
            label: "代金の入った先",
            value:
              asset.disposalProceedsTo == null
                ? ""
                : FIXED_ASSET_DISPOSAL_PROCEEDS_LABELS[
                    asset.disposalProceedsTo
                  ],
          },
        ]
      : []),
  ];
}

export function FixedAssetReadOnlyDrawer(props: {
  asset: FixedAsset;
  periodStartDate: string;
  periodEndDate: string;
  previewAsOf: Date;
  notice: string | null;
  onClose: () => void;
  onDelete: (() => Promise<boolean>) | null;
}) {
  const { confirm, dialog } = useConfirmDialog();
  const deleteLock = useRef(new ExclusiveActionLock());
  const [deleting, setDeleting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const onDelete = props.onDelete;
  const handleDelete = async () => {
    if (onDelete == null) return;
    const release = deleteLock.current.tryAcquire();
    if (release == null) return;
    try {
      const confirmed = await confirm({
        tone: "danger",
        title: "固定資産の削除",
        body: [
          fixedAssetDeleteMessage(
            props.asset.acquisitionDate,
            props.asset.status,
            props.periodStartDate,
            isDepreciatedByTheLedger(props.asset),
          ),
        ],
        confirmLabel: "削除する",
      });
      if (!confirmed) return;
      setDeleting(true);
      setErrorText(null);
      try {
        if (!(await onDelete())) setErrorText(DELETE_FAILED_MESSAGE);
      } catch (error) {
        setErrorText(safeUserErrorMessage(error, DELETE_FAILED_MESSAGE));
      } finally {
        setDeleting(false);
      }
    } finally {
      release();
    }
  };
  const drawerRef = useDismissibleLayer<HTMLElement>({
    open: true,
    onDismiss: props.onClose,
    initialFocus: "layer",
    restoreFocus: true,
    trapFocus: true,
  });
  useBackStep(props.onClose, () => false);
  const preview = useMemo(
    () =>
      fixedAssetPreviewSnapshot({
        draft: fixedAssetToDraft(props.asset),
        periodStartDate: props.periodStartDate,
        periodEndDate: props.periodEndDate,
        previewAsOf: props.previewAsOf,
      }),
    [
      props.asset,
      props.periodEndDate,
      props.periodStartDate,
      props.previewAsOf,
    ],
  );
  const rows = assetRows(props.asset, props.periodStartDate);
  return (
    <DrawerFrame
      label={READ_ONLY_TITLE}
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
          {READ_ONLY_TITLE}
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
          {rows.map((row, index) => (
            <SummaryRow
              key={row.label}
              label={row.label}
              value={row.value}
              divider={index > 0}
            />
          ))}
        </div>
        {isDepreciatedByTheLedger(props.asset) ? (
          <DepreciationPreview
            rate={formatDepreciationRate(props.asset.depreciationRate)}
            snapshot={preview}
          />
        ) : null}
      </div>
      {onDelete == null ? null : (
        <footer
          style={{
            position: "relative",
            padding: "16px 20px",
            borderTop: `1px solid ${palette.borderStrong}`,
            background: palette.surface,
            display: "flex",
            justifyContent: "flex-start",
            alignItems: "center",
            flexShrink: 0,
          }}
        >
          {errorText != null ? (
            <div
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
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deleting}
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
              cursor: deleting ? "default" : "pointer",
              opacity: deleting ? 0.5 : 1,
            }}
          >
            {deleting ? "削除中…" : "削除"}
          </button>
        </footer>
      )}
      {dialog}
    </DrawerFrame>
  );
}
