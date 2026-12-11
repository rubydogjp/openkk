import { describe, expect, it } from "vitest";

import type { FixedAsset } from "./fixed-asset-data.js";
import {
  disposalsOutsideTheLedger,
  disposalsOutsideTheLedgerMessage,
  EMPTY_FIXED_ASSET_DISPOSAL_ANSWERS,
  fixedAssetDisposalDraft,
  fixedAssetDisposalPreviewEntries,
  fixedAssetDisposalSteps,
  revertFixedAssetDisposalDraft,
  validateFixedAssetDisposalWhen,
} from "./fixed-asset-disposal.js";

const CAMERA: FixedAsset = {
  id: "fa-camera",
  fiscalPeriodId: "fp-2026",
  name: "撮影用カメラ",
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
  depreciationProgress: 0,
  currentBookValue: 300_000,
};
const PERIOD = { periodStartDate: "2026-01-01", periodEndDate: "2026-12-31" };
const PERIOD_RANGE = { startDate: "2026-01-01", endDate: "2026-12-31" };

describe("guided sale and disposal of a fixed asset", () => {
  it("asks where the money went only for a sale that brought money", () => {
    expect(
      fixedAssetDisposalSteps({ kind: "sold", disposalPrice: "50,000" }),
    ).toEqual(["kind", "when", "where", "confirm"]);
    expect(
      fixedAssetDisposalSteps({ kind: "sold", disposalPrice: "" }),
    ).toEqual(["kind", "when", "where", "confirm"]);
    expect(
      fixedAssetDisposalSteps({ kind: "sold", disposalPrice: "0" }),
    ).toEqual(["kind", "when", "confirm"]);
    expect(
      fixedAssetDisposalSteps({ kind: "disposed", disposalPrice: "" }),
    ).toEqual(["kind", "when", "confirm"]);
  });

  it("checks the date against the period and the acquisition, and the price as a whole amount", () => {
    const sold = {
      ...EMPTY_FIXED_ASSET_DISPOSAL_ANSWERS,
      kind: "sold" as const,
    };
    expect(
      validateFixedAssetDisposalWhen({
        asset: CAMERA,
        answers: { ...sold, disposalDate: "2027-01-01", disposalPrice: "1" },
        ...PERIOD,
      }),
    ).toBe("処分日は会計期間内にしてください");
    expect(
      validateFixedAssetDisposalWhen({
        asset: CAMERA,
        answers: { ...sold, disposalDate: "2024-12-31", disposalPrice: "1" },
        ...PERIOD,
      }),
    ).toBe("処分日は取得日以降にしてください");
    expect(
      validateFixedAssetDisposalWhen({
        asset: CAMERA,
        answers: { ...sold, disposalDate: "2026-06-30", disposalPrice: "1.5" },
        ...PERIOD,
      }),
    ).toMatch(/売却額/);
    expect(
      validateFixedAssetDisposalWhen({
        asset: CAMERA,
        answers: { ...sold, disposalDate: "2026-06-30", disposalPrice: "0" },
        ...PERIOD,
      }),
    ).toBeNull();
    expect(
      validateFixedAssetDisposalWhen({
        asset: CAMERA,
        answers: {
          ...EMPTY_FIXED_ASSET_DISPOSAL_ANSWERS,
          kind: "disposed",
          disposalDate: "2026-06-30",
        },
        ...PERIOD,
      }),
    ).toBeNull();
  });

  it("shows every entry the final closing will book for the answers: the depreciation up to the sale, then the sale", () => {
    const entries = fixedAssetDisposalPreviewEntries({
      masterSetId: "jp-2026",
      asset: CAMERA,
      answers: {
        kind: "sold",
        disposalDate: "2026-06-30",
        disposalPrice: "250,000",
        disposalProceedsTo: "owner",
      },
      periodStartDate: PERIOD.periodStartDate,
    });
    expect(entries.map((entry) => entry.description)).toEqual([
      "撮影用カメラの減価償却",
      "撮影用カメラの売却",
    ]);
    expect(
      entries[0]!.lines.map((line) => [
        line.side,
        line.accountName,
        line.amount,
      ]),
    ).toEqual([
      ["debit", "減価償却費", "30,000"],
      ["credit", "機械装置", "30,000"],
    ]);
    expect(
      entries[1]!.lines.map((line) => [
        line.side,
        line.accountName,
        line.amount,
      ]),
    ).toEqual([
      ["debit", "事業主貸", "250,000"],
      ["credit", "機械装置", "210,000"],
      ["credit", "事業主借", "40,000"],
    ]);
  });

  it("removes the last yen of a fully depreciated asset that is thrown away, and puts it back as fully depreciated when undone", () => {
    const oldPc: FixedAsset = {
      ...CAMERA,
      id: "fa-old-pc",
      name: "2020 年に買ったパソコン",
      status: "retired",
      acquisitionDate: "2020-01-01",
      acquisitionCost: 200_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationRate: 0.25,
      openingBookValue: 1,
    };
    const entries = fixedAssetDisposalPreviewEntries({
      masterSetId: "jp-2026",
      asset: oldPc,
      answers: {
        kind: "disposed",
        disposalDate: "2026-06-30",
        disposalPrice: "",
        disposalProceedsTo: null,
      },
      periodStartDate: PERIOD.periodStartDate,
    });

    expect(
      entries.flatMap((entry) =>
        entry.lines.map((line) => [line.side, line.accountName, line.amount]),
      ),
    ).toEqual([
      ["debit", "固定資産除却損", "1"],
      ["credit", "機械装置", "1"],
    ]);
    const disposed = fixedAssetDisposalDraft(oldPc, {
      kind: "disposed",
      disposalDate: "2026-06-30",
      disposalPrice: "",
      disposalProceedsTo: null,
    });
    expect(revertFixedAssetDisposalDraft(disposed, PERIOD_RANGE)).toMatchObject(
      {
        status: "retired",
        disposalDate: null,
      },
    );
  });

  it("records the answers on the asset and takes them all back when undone", () => {
    const draft = fixedAssetDisposalDraft(CAMERA, {
      kind: "sold",
      disposalDate: "2026-06-30",
      disposalPrice: "250,000",
      disposalProceedsTo: "cash",
    });
    expect(draft).toMatchObject({
      status: "sold",
      disposalDate: "2026-06-30",
      disposalPrice: "250,000",
      disposalProceedsTo: "cash",
    });
    expect(
      fixedAssetDisposalDraft(CAMERA, {
        kind: "disposed",
        disposalDate: "2026-06-30",
        disposalPrice: "1",
        disposalProceedsTo: "cash",
      }),
    ).toMatchObject({
      status: "disposed",
      disposalPrice: null,
      disposalProceedsTo: null,
    });
    expect(revertFixedAssetDisposalDraft(draft, PERIOD_RANGE)).toMatchObject({
      status: "active",
      disposalDate: null,
      disposalPrice: null,
      disposalProceedsTo: null,
    });
  });
});

describe("disposals recorded on fixed assets outside the ledger", () => {
  const sold = { status: "sold" as const, disposalDate: "2026-09-30" };
  const land: FixedAsset = {
    ...CAMERA,
    id: "fa-land",
    name: "店舗の土地",
    accountName: "土地",
    bookAccountId: "acct_land",
    ...sold,
  };
  const oldShop: FixedAsset = {
    ...CAMERA,
    id: "fa-shop",
    name: "古い店舗",
    accountName: "建物",
    bookAccountId: "acct_building",
    acquisitionDate: "2005-04-01",
    status: "disposed",
    disposalDate: "2026-03-31",
  };

  it("finds only the sales and disposals the closing would not book", () => {
    expect(
      disposalsOutsideTheLedger([
        land,
        oldShop,
        { ...land, id: "fa-land-kept", status: "active", disposalDate: null },
        { ...CAMERA, ...sold },
        CAMERA,
      ]).map((asset) => asset.id),
    ).toEqual(["fa-land", "fa-shop"]);
  });

  it("names them and what was recorded, and says nothing when there are none", () => {
    expect(disposalsOutsideTheLedgerMessage([land])).toBe(
      "「店舗の土地」の売却は本締めで仕訳になりません。仕訳で入れてから資産を消してください。",
    );
    expect(disposalsOutsideTheLedgerMessage([land, oldShop])).toBe(
      "「店舗の土地」「古い店舗」の売却・廃棄は本締めで仕訳になりません。仕訳で入れてから資産を消してください。",
    );
    expect(disposalsOutsideTheLedgerMessage([])).toBeNull();
  });
});
