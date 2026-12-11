import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fixedAssetToDraft, type FixedAsset } from "@rubydogjp/openkk-driver";

import { FixedAssetDisposalDrawer } from "./fixed-asset-disposal-drawer.js";
import { FixedAssetEditDrawer } from "./fixed-asset-edit-drawer.js";
import { FixedAssetsTable } from "./fixed-assets-screen.js";
import { withTestRouting } from "../../test-support/routing.js";

function renderWithRouting(element: ReactElement): string {
  return renderToStaticMarkup(withTestRouting(element));
}

const CAMERA: FixedAsset = {
  id: "fa-camera",
  fiscalPeriodId: "fp-2026",
  name: "カメラ",
  accountName: "機械装置",
  bookAccountId: "acct_machine",
  status: "active",
  acquisitionDate: "2025-01-01",
  acquisitionCost: 300_000,
  acquisitionPaidFrom: null,
  usefulLife: 5,
  depreciationRate: 0.2,
  openingBookValue: 240_000,
  businessRate: 1,
  disposalDate: null,
  disposalPrice: null,
  disposalProceedsTo: null,
  depreciationStartLabel: "",
  remainingDepreciationLabel: "",
  depreciationProgress: 0.2,
  currentBookValue: 240_000,
};
const SOLD: FixedAsset = {
  ...CAMERA,
  id: "fa-sold",
  name: "売ったPC",
  status: "sold",
  disposalDate: "2026-06-30",
  disposalPrice: 120_000,
  disposalProceedsTo: "cash",
};

function text(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

describe("fixed asset sale and disposal on screen", () => {
  it("offers the sale or disposal only on assets still in use, and only when they can be changed", () => {
    const render = (onDispose: ((id: string) => void) | null) =>
      renderWithRouting(
        <FixedAssetsTable
          listStatus="ready"
          items={[CAMERA, SOLD]}
          readOnly={false}
          onOpenItem={() => {}}
          onDisposeItem={onDispose}
        />,
      );
    const editable = render(() => {});
    expect(editable).toContain('aria-label="カメラの売却・廃棄"');
    expect(editable).not.toContain('aria-label="売ったPCの売却・廃棄"');
    expect(render(null)).not.toContain("の売却・廃棄");
  });

  it("starts the guide by asking what happened to the asset", () => {
    const html = renderWithRouting(
      <FixedAssetDisposalDrawer
        asset={CAMERA}
        periodStartDate="2026-01-01"
        periodEndDate="2026-12-31"
        masterSetId="jp-2026"
        onClose={() => {}}
        onRecord={async () => true}
      />,
    );
    expect(html).toContain('aria-label="カメラの売却・廃棄"');
    expect(text(html)).toContain("どうしましたか？");
    expect(text(html)).toContain("売った");
    expect(text(html)).toContain("捨てた");
    expect(html).not.toContain('aria-label="戻る"');
  });

  it("shows a recorded sale read-only with a way to take it back, and no sale or disposal in the state list", () => {
    const render = (asset: FixedAsset) =>
      renderWithRouting(
        <FixedAssetEditDrawer
          mode="edit"
          initialDraft={fixedAssetToDraft(asset)}
          periodStartDate="2026-01-01"
          periodEndDate="2026-12-31"
          masterSetId="jp-2026"
          previewAsOf={new Date(2026, 5, 30)}
          accountOptions={[{ id: "acct_machine", name: "機械装置" }]}
          savedEntries={[]}
          onClose={() => {}}
          onSave={async () => true}
          onDelete={null}
        />,
      );
    const sold = text(render(SOLD));
    expect(sold).toContain("売却済み");
    expect(sold).toContain("2026-06-30");
    expect(sold).toContain("120,000 円");
    expect(sold).toContain("現金");
    expect(sold).toContain("売却・廃棄の取り消し");
    const inUse = render(CAMERA);
    expect(inUse).not.toContain("売却・廃棄の取り消し");
    expect(inUse).toContain(">償却中<");
    expect(inUse).not.toContain(">売却済み<");
    expect(inUse).not.toContain(">廃棄済み<");
  });

  it("asks for the opening book value only of an asset bought before the period, and shows the rate it keeps", () => {
    const render = (asset: FixedAsset) =>
      text(
        renderWithRouting(
          <FixedAssetEditDrawer
            mode="edit"
            initialDraft={fixedAssetToDraft(asset)}
            periodStartDate="2026-01-01"
            periodEndDate="2026-12-31"
            masterSetId="jp-2026"
            previewAsOf={new Date(2026, 5, 30)}
            accountOptions={[{ id: "acct_machine", name: "機械装置" }]}
            savedEntries={[]}
            onClose={() => {}}
            onSave={async () => true}
            onDelete={null}
          />,
        ),
      );
    const carried = render(CAMERA);
    expect(carried).toContain("期首の未償却残高");
    expect(carried).not.toContain("今期に取得した資産にはありません");
    expect(carried).toContain("0.200");
    expect(carried).toContain("210,000 円");
    const boughtThisYear = render({
      ...CAMERA,
      acquisitionDate: "2026-04-01",
      openingBookValue: null,
    });
    expect(boughtThisYear).toContain("期首の未償却残高");
    expect(boughtThisYear).toContain("今期に取得した資産にはありません");
  });

  it("offers the purchase entry with what paid for it only for an asset bought in the period", () => {
    const render = (asset: FixedAsset) =>
      text(
        renderWithRouting(
          <FixedAssetEditDrawer
            mode="edit"
            initialDraft={fixedAssetToDraft(asset)}
            periodStartDate="2026-01-01"
            periodEndDate="2026-12-31"
            masterSetId="jp-2026"
            previewAsOf={new Date(2026, 5, 30)}
            accountOptions={[{ id: "acct_machine", name: "機械装置" }]}
            savedEntries={[]}
            onClose={() => {}}
            onSave={async () => true}
            onDelete={null}
          />,
        ),
      );
    const carried = render(CAMERA);
    expect(carried).toContain("購入の仕訳");
    expect(carried).toContain("前の年に取得した資産にはありません");
    expect(carried).not.toContain("作らない (仕訳で入れる)");
    const boughtThisYear = render({
      ...CAMERA,
      acquisitionDate: "2026-04-01",
      openingBookValue: null,
      acquisitionPaidFrom: "owner",
    });
    expect(boughtThisYear).not.toContain("前の年に取得した資産にはありません");
    expect(boughtThisYear).toContain("作らない (仕訳で入れる)");
    expect(boughtThisYear).toContain("個人の口座・財布 (事業主借)");
    expect(boughtThisYear).toContain("事業用の口座 (普通預金)");
  });
});
