"use client";

import type { ReactNode } from "react";

import {
  canRecordDisposal,
  FIXED_ASSET_STATUS_LABELS,
  type FixedAsset,
  type FixedAssetStatus,
  formatAmount,
  isDepreciatedByTheLedger,
} from "@rubydogjp/openkk-driver";
import { AddButton } from "../shared/add-button.js";
import { AmountText } from "../shared/amount-field.js";
import {
  fontSize,
  fontWeight,
  palette,
  listEndRoom,
} from "../shared/design-tokens.js";
import { CompactLockButton } from "../shared/locked-action.js";
import { StepCallout } from "../steps/step-ui.js";
import { AssistBreadcrumb } from "./assist-breadcrumb.js";

export type FixedAssetListStatus = "loading" | "failed" | "ready";

const EMPTY_LIST_TITLES: Record<FixedAssetListStatus, string> = {
  loading: "読み込んでいます",
  failed: "読み込めませんでした",
  ready: "まだ固定資産がありません",
};

export function FixedAssetsScreen(props: {
  items: FixedAsset[];
  listStatus: FixedAssetListStatus;
  readOnly: boolean;
  onAdd: (() => void) | null;
  onOpenItem: ((itemId: string) => void) | null;
  onDisposeItem: ((itemId: string) => void) | null;
  contentMaxWidth: number | null;
  addButtonSlot: ReactNode | null;
}) {
  const isReadOnly = props.readOnly;
  return (
    <section
      style={{
        padding: 24,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          maxWidth: props.contentMaxWidth ?? 1040,
          width: "100%",
          margin: "0 auto",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ marginBottom: 22 }}>
          <AssistBreadcrumb current="固定資産" />
        </div>

        {isReadOnly ? (
          <div style={{ marginBottom: 14 }}>
            <StepCallout tone="warning">
              仮締め以降のため、期末時点での状態を表示しています。
            </StepCallout>
          </div>
        ) : null}

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginBottom: 14,
          }}
        >
          {isReadOnly ? (
            <CompactLockButton label="記録終了" />
          ) : (
            (props.addButtonSlot ?? (
              <AddButton label="追加" onClick={props.onAdd} />
            ))
          )}
        </div>
        <FixedAssetsTable
          items={props.items}
          listStatus={props.listStatus}
          readOnly={isReadOnly}
          onOpenItem={props.onOpenItem}
          onDisposeItem={isReadOnly ? null : props.onDisposeItem}
        />
      </div>
    </section>
  );
}

export function FixedAssetsTable(props: {
  items: FixedAsset[];
  listStatus: FixedAssetListStatus;
  readOnly: boolean;
  onOpenItem: ((itemId: string) => void) | null;
  onDisposeItem: ((itemId: string) => void) | null;
}) {
  const isEmpty = props.items.length === 0;
  const isReadOnly = props.readOnly;
  return (
    <div
      style={{
        background: palette.surface,
        border: `1px solid ${palette.borderEmphasis}`,
        borderRadius: 12,
        overflow: "hidden",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minHeight: 320,
      }}
    >
      <style>{`
        .bk-fixed-assets-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
        .bk-fixed-assets-scroll::-webkit-scrollbar-track { background: transparent; }
        .bk-fixed-assets-scroll::-webkit-scrollbar-thumb {
          background: #CBD5E1;
          border-radius: 999px;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-fixed-assets-scroll::-webkit-scrollbar-thumb:hover {
          background: #94A3B8;
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .bk-fixed-assets-row { transition: background 80ms ease; }
        .bk-fixed-assets-row.is-clickable { cursor: pointer; }
        .bk-fixed-assets-row.is-clickable:hover { background: ${palette.hoverStrong} !important; }
        .bk-fixed-asset-dispose:hover { background: ${palette.hoverSubtle} !important; }
      `}</style>
      {isEmpty ? (
        <FixedAssetsEmptyState
          readOnly={isReadOnly}
          listStatus={props.listStatus}
        />
      ) : (
        <div
          className="bk-fixed-assets-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              minHeight: "100%",
            }}
          >
            {props.items.map((asset, index) => (
              <FixedAssetRow
                key={asset.id}
                asset={asset}
                onOpen={props.onOpenItem}
                onDispose={
                  canRecordDisposal(asset.status) &&
                  isDepreciatedByTheLedger(asset)
                    ? props.onDisposeItem
                    : null
                }
                showDivider={index > 0}
              />
            ))}

            <div
              aria-hidden="true"
              style={{
                flex: "1 1 0",
                minHeight: listEndRoom,
                background: palette.formGroupBg,
                borderTop: `1px solid ${palette.borderStrong}`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function FixedAssetsEmptyState({
  readOnly,
  listStatus,
}: {
  readOnly: boolean;
  listStatus: FixedAssetListStatus;
}) {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 240,
        display: "grid",
        placeItems: "center",
        padding: 32,
        background: palette.formGroupBg,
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
            color: palette.textSoft,
          }}
        >
          <EmptyFixedAssetIcon />
        </div>
        <div
          style={{
            marginTop: 14,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            color: palette.text,
          }}
        >
          {EMPTY_LIST_TITLES[listStatus]}
        </div>
        <div
          style={{
            marginTop: 6,
            fontSize: fontSize.sm,
            color: palette.textSoft,
            lineHeight: 1.7,
          }}
        >
          {listStatus !== "ready"
            ? ""
            : readOnly
              ? "記録終了後のため、固定資産は追加できません。"
              : "上の「＋」(追加) ボタンから 1 件目を登録できます。"}
        </div>
        {readOnly ? (
          <div style={{ marginTop: 16 }}>
            <CompactLockButton label="記録終了" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function EmptyFixedAssetIcon() {
  return (
    <svg
      aria-hidden="true"
      width={26}
      height={26}
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect
        x={4}
        y={4}
        width={16}
        height={16}
        rx={3}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1={4}
        y1={10}
        x2={20}
        y2={10}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <line
        x1={10}
        y1={10}
        x2={10}
        y2={20}
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function FixedAssetRow(props: {
  asset: FixedAsset;
  onOpen: ((itemId: string) => void) | null;
  onDispose: ((itemId: string) => void) | null;
  showDivider: boolean;
}) {
  const clickable = props.onOpen != null;
  const onDispose = props.onDispose;
  return (
    <div
      className={`bk-fixed-assets-row${clickable ? " is-clickable" : ""}`}
      onClick={() => props.onOpen?.(props.asset.id)}
      style={{
        position: "relative",
        borderTop: props.showDivider
          ? `1px solid ${palette.borderSubtle}`
          : "none",
        background: palette.surface,
        padding: "14px 16px",
        boxSizing: "border-box",
      }}
    >
      {clickable ? (
        <button
          type="button"
          aria-label={`${props.asset.name}を開く`}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            border: "none",
            background: "transparent",
            cursor: "pointer",
            padding: 0,
          }}
        />
      ) : null}
      <div style={{ position: "relative" }}>
        <FixedAssetCardBody
          asset={props.asset}
          action={
            onDispose == null ? null : (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onDispose(props.asset.id);
                }}
                aria-label={`${props.asset.name}の売却・廃棄`}
                className="bk-fixed-asset-dispose bk-phone-tap-target"
                style={{
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: `1px solid ${palette.borderStrong}`,
                  background: palette.surface,
                  color: palette.text,
                  fontSize: fontSize.sm,
                  fontWeight: fontWeight.semibold,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                売却・廃棄
              </button>
            )
          }
        />
      </div>
    </div>
  );
}

function FixedAssetCardBody(props: {
  asset: FixedAsset;
  action: ReactNode | null;
}) {
  const asset = props.asset;
  const progressQuarterCount = 4;
  const meterLineWidth = 1;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div
          style={{
            flex: 1,
            fontSize: fontSize.md,
            fontWeight: fontWeight.bold,
            color: palette.text,
            lineHeight: 1.4,
          }}
        >
          {asset.name}
        </div>
        {props.action}
        <AssetStatusChip status={asset.status} />
      </div>

      <div
        style={{
          marginTop: 8,
          display: "flex",
          alignItems: "center",
          gap: 10,
          color: palette.textLabel,
          fontSize: fontSize.sm,
        }}
      >
        <span>{asset.accountName}</span>
        <span>{asset.depreciationStartLabel}</span>
        <span style={{ marginLeft: "auto" }}>
          {asset.remainingDepreciationLabel}
        </span>
      </div>

      <div
        style={{
          marginTop: 12,
          height: 6,
          display: "grid",
          gridTemplateColumns: `repeat(${progressQuarterCount}, minmax(0, 1fr))`,
          gap: meterLineWidth,
        }}
      >
        {Array.from({ length: progressQuarterCount }, (_, index) => (
          <div
            key={index}
            style={{
              minWidth: 0,
              border: `${meterLineWidth}px solid ${palette.brand}`,
              borderTopLeftRadius: index === 0 ? 999 : 0,
              borderBottomLeftRadius: index === 0 ? 999 : 0,
              borderTopRightRadius:
                index === progressQuarterCount - 1 ? 999 : 0,
              borderBottomRightRadius:
                index === progressQuarterCount - 1 ? 999 : 0,
              background: palette.brand,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.min(1, Math.max(0, asset.depreciationProgress * progressQuarterCount - index)) * 100}%`,
                background: palette.brandTint,
              }}
            />
          </div>
        ))}
      </div>

      <div
        style={{
          marginTop: 10,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <span
          style={{
            fontSize: fontSize.sm,
            color: palette.textLabel,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          取得価額
          <AmountText bold={false}>
            {formatAmount(asset.acquisitionCost)}
          </AmountText>
          円
        </span>
        <span
          style={{
            fontSize: fontSize.sm,
            color: palette.brand,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          帳簿価額
          <AmountText bold>{formatAmount(asset.currentBookValue)}</AmountText>円
        </span>
      </div>
    </div>
  );
}

function AssetStatusChip(props: { status: FixedAssetStatus }) {
  return (
    <div
      style={{
        height: 22,
        padding: "0 10px",
        borderRadius: 999,
        background: palette.brandTint,
        color: palette.brand,
        display: "inline-flex",
        alignItems: "center",
        fontSize: fontSize.xs,
        fontWeight: fontWeight.bold,
      }}
    >
      {FIXED_ASSET_STATUS_LABELS[props.status]}
    </div>
  );
}
