"use client";

import { useCallback, useEffect, useState } from "react";

import {
  useOpenkkAppState,
  useOpenkkAssist,
  useOpenkkEntries,
  useOpenkkConfig,
  useOpenkkToday,
} from "../../../bindings/index.js";
import {
  assetOutsideTheLedgerNotice,
  buildPeriodLockMessage,
  canRecordDisposal,
  depreciableFixedAssetAccountsOf,
  type FixedAssetDraft,
  fixedAssetPreviewAsOf,
  fixedAssetToDraft,
  isDepreciatedByTheLedger,
  newFixedAssetDraft,
} from "@rubydogjp/openkk-driver";
import { ClosedPeriodLock } from "../../../shared/closed-period-lock.js";
import { pathWithSearchParams } from "../../../shared/pathname.js";
import { CompactLockButton } from "../../../shared/locked-action.js";
import { FixedAssetDisposalDrawer } from "../../../assist/fixed-asset-disposal-drawer.js";
import { FixedAssetEditDrawer } from "../../../assist/fixed-asset-edit-drawer.js";
import { FixedAssetsScreen } from "../../../assist/fixed-assets-screen.js";
import { useRouter, useSearchParams } from "../../../routing/routing.js";
import { FixedAssetReadOnlyDrawer } from "../../../assist/fixed-asset-read-only-drawer.js";
import { readOnlyPeriodNotice } from "../../../shared/read-only-period-notice.js";

export function FixedAssetsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const assistState = useOpenkkAssist();
  const entriesState = useOpenkkEntries();
  const appState = useOpenkkAppState();
  const openkkConfig = useOpenkkConfig();
  const today = useOpenkkToday();
  const editingLocked = openkkConfig.editingPolicy.locked;
  const [newAssetDraft, setNewAssetDraft] = useState<FixedAssetDraft | null>(
    null,
  );
  const [disposingAssetId, setDisposingAssetId] = useState<string | null>(null);

  const currentFiscalPeriod = appState.currentFiscalPeriod;
  const fixedAssetAccountOptions =
    currentFiscalPeriod == null
      ? []
      : depreciableFixedAssetAccountsOf(currentFiscalPeriod.masterSetId).filter(
          (option) =>
            entriesState.journalTableMaster.accounts.some(
              (account) =>
                account.id === option.id && account.accountType === "asset",
            ),
        );
  const lockMessage = buildPeriodLockMessage(currentFiscalPeriod, null);
  const isReadOnlyPeriod =
    currentFiscalPeriod?.phase === "post_closing" ||
    currentFiscalPeriod?.phase === "pre_closing";
  const screenLockMessage = isReadOnlyPeriod ? null : lockMessage;
  const previewAsOf = fixedAssetPreviewAsOf(currentFiscalPeriod, today);

  const drawerAssetId = searchParams.get("asset");
  const candidateDrawerAsset =
    drawerAssetId == null ? null : assistState.getFixedAsset(drawerAssetId);
  const drawerAsset =
    candidateDrawerAsset?.fiscalPeriodId === currentFiscalPeriod?.id
      ? candidateDrawerAsset
      : null;
  const drawerAssetIsReadOnly =
    isReadOnlyPeriod ||
    editingLocked ||
    (drawerAsset != null && !isDepreciatedByTheLedger(drawerAsset));

  useEffect(() => {
    setNewAssetDraft(null);
    setDisposingAssetId(null);
  }, [currentFiscalPeriod?.id]);
  const candidateDisposingAsset =
    disposingAssetId == null
      ? null
      : assistState.getFixedAsset(disposingAssetId);
  const disposingAsset =
    candidateDisposingAsset?.fiscalPeriodId === currentFiscalPeriod?.id &&
    candidateDisposingAsset != null &&
    canRecordDisposal(candidateDisposingAsset.status)
      ? candidateDisposingAsset
      : null;

  const navigateWithAssetParam = useCallback(
    (assetId: string | null) => {
      const next = new URLSearchParams(searchParams.toString());
      if (assetId == null) {
        next.delete("asset");
      } else {
        next.set("asset", assetId);
      }
      router.leaveBackStep(() =>
        router.replaceKeepingScroll(
          pathWithSearchParams("/assist/fixed-assets", next),
        ),
      );
    },
    [router, searchParams],
  );

  if (screenLockMessage != null) {
    return (
      <ClosedPeriodLock
        title={screenLockMessage.title}
        description={screenLockMessage.description}
      />
    );
  }
  if (currentFiscalPeriod == null) return null;

  return (
    <>
      <FixedAssetsScreen
        items={assistState.listFixedAssets(currentFiscalPeriod.id)}
        listStatus={
          assistState.areFixedAssetsLoaded(currentFiscalPeriod.id)
            ? "ready"
            : assistState.loadError != null
              ? "failed"
              : "loading"
        }
        readOnly={isReadOnlyPeriod}
        onAdd={
          editingLocked || isReadOnlyPeriod
            ? null
            : () => {
                navigateWithAssetParam(null);
                setNewAssetDraft(
                  newFixedAssetDraft(
                    currentFiscalPeriod,
                    fixedAssetAccountOptions,
                  ),
                );
              }
        }
        onOpenItem={(itemId) => navigateWithAssetParam(itemId)}
        onDisposeItem={
          isReadOnlyPeriod || editingLocked
            ? null
            : (itemId) => {
                navigateWithAssetParam(null);
                setDisposingAssetId(itemId);
              }
        }
        addButtonSlot={
          !isReadOnlyPeriod && editingLocked ? (
            <CompactLockButton label="追加" />
          ) : null
        }
        contentMaxWidth={null}
      />
      {drawerAsset != null && !drawerAssetIsReadOnly ? (
        <FixedAssetEditDrawer
          key={`edit:${drawerAsset.id}`}
          mode="edit"
          initialDraft={fixedAssetToDraft(drawerAsset)}
          periodStartDate={currentFiscalPeriod.startDate}
          masterSetId={currentFiscalPeriod.masterSetId}
          periodEndDate={currentFiscalPeriod.endDate}
          previewAsOf={previewAsOf}
          savedEntries={entriesState.listFiscalPeriodEntries(
            currentFiscalPeriod.id,
          )}
          accountOptions={
            fixedAssetAccountOptions.some(
              (option) => option.id === drawerAsset.bookAccountId,
            )
              ? fixedAssetAccountOptions
              : [
                  {
                    id: drawerAsset.bookAccountId,
                    name: drawerAsset.accountName,
                  },
                  ...fixedAssetAccountOptions,
                ]
          }
          onClose={() => navigateWithAssetParam(null)}
          onSave={(draft) =>
            assistState.updateFixedAsset(drawerAsset.id, draft)
          }
          onDelete={async () => {
            const ok = await assistState.deleteFixedAsset(drawerAsset.id);
            if (ok) {
              navigateWithAssetParam(null);
            }
            return ok;
          }}
        />
      ) : null}
      {drawerAsset != null && drawerAssetIsReadOnly ? (
        <FixedAssetReadOnlyDrawer
          key={`view:${drawerAsset.id}`}
          asset={drawerAsset}
          periodStartDate={currentFiscalPeriod.startDate}
          periodEndDate={currentFiscalPeriod.endDate}
          previewAsOf={previewAsOf}
          notice={
            !isDepreciatedByTheLedger(drawerAsset) &&
            currentFiscalPeriod.phase !== "post_closing"
              ? assetOutsideTheLedgerNotice(drawerAsset)
              : readOnlyPeriodNotice(
                  currentFiscalPeriod.phase,
                  openkkConfig.editingPolicy,
                )
          }
          onClose={() => navigateWithAssetParam(null)}
          onDelete={
            !isReadOnlyPeriod &&
            !editingLocked &&
            !isDepreciatedByTheLedger(drawerAsset)
              ? async () => {
                  const ok = await assistState.deleteFixedAsset(drawerAsset.id);
                  if (ok) navigateWithAssetParam(null);
                  return ok;
                }
              : null
          }
        />
      ) : null}
      {disposingAsset != null &&
      !isReadOnlyPeriod &&
      !editingLocked &&
      isDepreciatedByTheLedger(disposingAsset) ? (
        <FixedAssetDisposalDrawer
          key={`dispose:${disposingAsset.id}`}
          asset={disposingAsset}
          periodStartDate={currentFiscalPeriod.startDate}
          periodEndDate={currentFiscalPeriod.endDate}
          masterSetId={currentFiscalPeriod.masterSetId}
          onClose={() => setDisposingAssetId(null)}
          onRecord={(draft) =>
            assistState.updateFixedAsset(disposingAsset.id, draft)
          }
        />
      ) : null}
      {newAssetDraft != null && !isReadOnlyPeriod && !editingLocked ? (
        <FixedAssetEditDrawer
          key="create"
          mode="create"
          initialDraft={newAssetDraft}
          periodStartDate={currentFiscalPeriod.startDate}
          masterSetId={currentFiscalPeriod.masterSetId}
          periodEndDate={currentFiscalPeriod.endDate}
          previewAsOf={previewAsOf}
          savedEntries={entriesState.listFiscalPeriodEntries(
            currentFiscalPeriod.id,
          )}
          accountOptions={fixedAssetAccountOptions}
          onClose={() => setNewAssetDraft(null)}
          onSave={async (draft) => {
            const createdId = await assistState.addFixedAsset(
              currentFiscalPeriod.id,
              draft,
            );
            if (createdId != null) {
              setNewAssetDraft(null);
              return true;
            }
            return false;
          }}
          onDelete={null}
        />
      ) : null}
    </>
  );
}
