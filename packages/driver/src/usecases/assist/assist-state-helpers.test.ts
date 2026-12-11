import { describe, expect, it } from "vitest";

import {
  fixedAssetDraftToPatch,
  listFixedAssetsForPeriod,
  upsertFixedAsset,
} from "./assist-state-helpers.js";
import type { FixedAsset, FixedAssetDraft } from "../../domain/index.js";

const PERIOD_START = "2026-01-01";

describe("fixedAssetDraftToPatch", () => {
  it("sends the opening book value only for an asset bought before the period", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({ acquisitionDate: "2025-04-01", openingBookValue: "243,750" }),
        "acct_equipment",
        PERIOD_START,
      ).openingBookValue,
    ).toBe(243_750);
    expect(
      fixedAssetDraftToPatch(
        draft({ openingBookValue: "243,750" }),
        "acct_equipment",
        PERIOD_START,
      ).openingBookValue,
    ).toBeNull();
  });

  it("preserves the exact backend business rate during unrelated edits", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({
          businessRateInput: "33.3333",
          businessRate: 0.3333333333333333,
        }),
        "acct_equipment",
        PERIOD_START,
      ).businessRate,
    ).toBe(0.3333333333333333);
  });

  it("keeps disposal date and price when an asset is sold", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({
          status: "sold",
          disposalDate: "2026-09-20",
          disposalPrice: "50,000",
        }),
        "acct_equipment",
        PERIOD_START,
      ),
    ).toMatchObject({
      status: "sold",
      disposalDate: "2026-09-20",
      disposalPrice: 50_000,
      bookAccountId: "acct_equipment",
    });
  });

  it("keeps disposal date and clears price when an asset is disposed", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({
          status: "disposed",
          disposalDate: "2026-10-01",
          disposalPrice: "50,000",
        }),
        "acct_equipment",
        PERIOD_START,
      ),
    ).toMatchObject({
      status: "disposed",
      disposalDate: "2026-10-01",
      disposalPrice: null,
    });
  });

  it("clears disposal fields when an asset is active again", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({
          status: "active",
          disposalDate: "2026-09-20",
          disposalPrice: "50,000",
        }),
        "acct_equipment",
        PERIOD_START,
      ),
    ).toMatchObject({
      status: "active",
      disposalDate: null,
      disposalPrice: null,
    });
  });

  it("clears stale disposal fields when an asset is marked complete", () => {
    expect(
      fixedAssetDraftToPatch(
        draft({
          status: "retired",
          disposalDate: "2026-09-20",
          disposalPrice: "50,000",
        }),
        "acct_equipment",
        PERIOD_START,
      ),
    ).toMatchObject({
      status: "retired",
      disposalDate: null,
      disposalPrice: null,
    });
  });
});

describe("upsertFixedAsset", () => {
  it("replaces an existing async result without duplicating it", () => {
    const current = [previewAsset({ id: "asset-1", name: "old" })];
    const next = previewAsset({ id: "asset-1", name: "new" });

    expect(upsertFixedAsset(current, next)).toEqual([next]);
  });

  it("keeps a replaced asset where it was, so a saved asset does not move to the end of the list", () => {
    const current = [
      previewAsset({ id: "asset-1", name: "first" }),
      previewAsset({ id: "asset-2", name: "second" }),
    ];
    const next = previewAsset({ id: "asset-1", name: "edited" });

    expect(upsertFixedAsset(current, next)).toEqual([next, current[1]]);
  });

  it("appends an unseen asset", () => {
    const current = [previewAsset({ id: "asset-1" })];
    const next = previewAsset({ id: "asset-2" });

    expect(upsertFixedAsset(current, next)).toEqual([current[0], next]);
  });
});

describe("listFixedAssetsForPeriod", () => {
  it("does not expose an old period result to the newly selected period", () => {
    const assets = [
      previewAsset({ id: "old", fiscalPeriodId: "fp-old" }),
      previewAsset({ id: "current", fiscalPeriodId: "fp-current" }),
    ];

    expect(listFixedAssetsForPeriod(assets, "fp-current")).toEqual([assets[1]]);
  });
});

function draft(overrides: Partial<FixedAssetDraft> = {}): FixedAssetDraft {
  const base: FixedAssetDraft = {
    name: "業務用PC",
    bookAccountId: "acct_equipment",
    acquisitionDate: "2026-04-01",
    acquisitionCost: "300,000",
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationRate: 0.25,
    openingBookValue: "",
    businessRateInput: "80",
    status: "active",
    businessRate: null,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
  };
  return Object.assign(base, overrides);
}

function previewAsset(overrides: Partial<FixedAsset> = {}): FixedAsset {
  const base: FixedAsset = {
    id: "asset-1",
    fiscalPeriodId: "fp-1",
    name: "業務用PC",
    accountName: "工具器具備品",
    bookAccountId: "acct_equipment",
    status: "active",
    acquisitionDate: "2026-04-01",
    acquisitionCost: 300_000,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationRate: 0.25,
    openingBookValue: null,
    businessRate: 0.8,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    depreciationStartLabel: "2026年4月〜",
    remainingDepreciationLabel: "あと48ヶ月",
    depreciationProgress: 0,
    currentBookValue: 300_000,
  };
  return Object.assign(base, overrides);
}
