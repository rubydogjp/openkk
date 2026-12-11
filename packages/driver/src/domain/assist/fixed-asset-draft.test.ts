import { describe, expect, it } from "vitest";

import {
  capFixedAssetPreviewDate,
  fixedAssetDraftDepreciationSnapshot,
  fixedAssetDraftOpeningBookValue,
  fixedAssetPreviewAsOf,
  newFixedAssetDraft,
  resolveFixedAssetDraftPreviewDate,
  validateFixedAssetDraft,
} from "./fixed-asset-draft.js";
import type { FixedAssetDraft } from "./fixed-asset-data.js";

describe("newFixedAssetDraft", () => {
  const period = { startDate: "2026-01-01", masterSetId: "jp-2026" };

  it("starts a new asset on 工具器具備品 when the version offers it, else on the first account the version offers", () => {
    const building = { id: "acct_building", name: "建物" };
    expect([
      newFixedAssetDraft(period, [
        building,
        { id: "acct_equipment", name: "工具器具備品" },
      ]).bookAccountId,
      newFixedAssetDraft(period, [
        building,
        { id: "acct_asset_ソフトウエア", name: "ソフトウエア" },
      ]).bookAccountId,
      newFixedAssetDraft(period, []).bookAccountId,
    ]).toEqual(["acct_equipment", "acct_building", null]);
  });

  it("starts a new asset on the first day of the period, over 3 years at the rate of the period's version", () => {
    const draft = newFixedAssetDraft(period, [
      { id: "acct_equipment", name: "工具器具備品" },
    ]);

    expect([
      draft.acquisitionDate,
      draft.usefulLife,
      draft.depreciationRate,
    ]).toEqual(["2026-01-01", 3, 0.334]);
  });
});

describe("fixedAssetPreviewAsOf", () => {
  const today = new Date(2026, 8, 5);

  it("shows a period that was closed, provisionally or for good, at its end, and an open one as of today", () => {
    for (const phase of ["pre_closing", "post_closing"]) {
      expect(
        fixedAssetPreviewAsOf({ phase, endDate: "2026-12-31" }, today),
      ).toEqual(new Date(2026, 11, 31));
    }
    expect(
      fixedAssetPreviewAsOf(
        { phase: "journalizing", endDate: "2026-12-31" },
        today,
      ),
    ).toEqual(today);
    expect(
      fixedAssetPreviewAsOf(
        { phase: "journalizing", endDate: "2026-06-30" },
        today,
      ),
    ).toEqual(new Date(2026, 5, 30));
  });
});

describe("capFixedAssetPreviewDate", () => {
  it("caps a historical period preview at the fiscal period end", () => {
    const result = capFixedAssetPreviewDate(
      new Date(2027, 7, 31),
      "2026-12-31",
    );

    expect([
      result.getFullYear(),
      result.getMonth() + 1,
      result.getDate(),
    ]).toEqual([2026, 12, 31]);
  });

  it("keeps today while the fiscal period is still in progress", () => {
    const today = new Date(2026, 7, 31);

    expect(capFixedAssetPreviewDate(today, "2026-12-31")).toBe(today);
  });

  it("falls back to today when the period end is absent or invalid", () => {
    const today = new Date(2026, 7, 31);

    expect(capFixedAssetPreviewDate(today, null)).toBe(today);
    expect(capFixedAssetPreviewDate(today, "2026-02-30")).toBe(today);
  });
});

describe("resolveFixedAssetDraftPreviewDate", () => {
  it("keeps active-asset previews at the period-capped date", () => {
    const periodEnd = new Date(2026, 11, 31);

    expect(
      resolveFixedAssetDraftPreviewDate(
        periodEnd,
        "active",
        "2027-08-31",
        null,
      ),
    ).toBe(periodEnd);
  });

  it("uses a valid disposal date for sold and disposed assets", () => {
    for (const status of ["sold", "disposed"] as const) {
      const result = resolveFixedAssetDraftPreviewDate(
        new Date(2026, 11, 31),
        status,
        "2026-09-20",
        null,
      );
      expect([
        result.getFullYear(),
        result.getMonth() + 1,
        result.getDate(),
      ]).toEqual([2026, 9, 20]);
    }
  });

  it("falls back to the period-capped date for an invalid disposal date", () => {
    const periodEnd = new Date(2026, 11, 31);

    expect(
      resolveFixedAssetDraftPreviewDate(periodEnd, "sold", "2026-02-30", null),
    ).toBe(periodEnd);
  });

  it("uses the fiscal period end for a completed asset", () => {
    const today = new Date(2026, 7, 31);
    const periodEnd = new Date(2026, 11, 31);

    expect(
      resolveFixedAssetDraftPreviewDate(today, "retired", null, periodEnd),
    ).toBe(periodEnd);
  });
});

describe("fixedAssetDraftDepreciationSnapshot", () => {
  const pc: FixedAssetDraft = {
    name: "業務用PC",
    bookAccountId: "acct_equipment",
    acquisitionDate: "2026-04-10",
    acquisitionCost: "1,200,000",
    acquisitionPaidFrom: null,
    usefulLife: 5,
    depreciationRate: 0.2,
    openingBookValue: "",
    businessRateInput: "100",
    status: "active",
    businessRate: null,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
  };

  it("depreciates only the months of this period for an asset bought in it", () => {
    expect(
      fixedAssetDraftDepreciationSnapshot({
        draft: pc,
        periodStartDate: "2026-01-01",
        asOf: "2026-12-31",
      }),
    ).toMatchObject({ depreciation: 180_000, bookValue: 1_020_000 });
  });

  it("starts from the opening book value typed for an asset bought before the period", () => {
    const carried = {
      ...pc,
      acquisitionDate: "2025-04-10",
      openingBookValue: "1,020,000",
    };
    expect(fixedAssetDraftOpeningBookValue(carried, "2026-01-01")).toBe(
      1_020_000,
    );
    expect(
      fixedAssetDraftDepreciationSnapshot({
        draft: carried,
        periodStartDate: "2026-01-01",
        asOf: "2026-12-31",
      }),
    ).toMatchObject({ depreciation: 240_000, bookValue: 780_000 });
  });

  it("keeps the opening book value of an asset of the old straight-line method and points to the journal", () => {
    expect(
      fixedAssetDraftDepreciationSnapshot({
        draft: {
          ...pc,
          acquisitionDate: "2007-03-31",
          openingBookValue: "1,020,000",
        },
        periodStartDate: "2026-01-01",
        asOf: "2026-12-31",
      }),
    ).toMatchObject({
      depreciation: 0,
      bookValue: 1_020_000,
      remainingLabel: "償却費は仕訳で",
    });
  });

  it("computes nothing for an asset bought before the period until its opening book value is filled in", () => {
    for (const openingBookValue of ["", "0", "1,200,001"]) {
      expect(
        fixedAssetDraftDepreciationSnapshot({
          draft: { ...pc, acquisitionDate: "2025-04-10", openingBookValue },
          periodStartDate: "2026-01-01",
          asOf: "2026-12-31",
        }),
      ).toBeNull();
    }
  });

  it("drops an opening book value left in the draft once the acquisition moves into the period", () => {
    expect(
      fixedAssetDraftOpeningBookValue(
        { ...pc, openingBookValue: "1,020,000" },
        "2026-01-01",
      ),
    ).toBeNull();
  });
});

describe("validateFixedAssetDraft", () => {
  const draft = (patch: Partial<FixedAssetDraft> = {}): FixedAssetDraft => {
    const base: FixedAssetDraft = {
      name: "業務用PC",
      bookAccountId: "acct_equipment",
      acquisitionDate: "2026-04-01",
      acquisitionCost: "180000",
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationRate: 0.25,
      openingBookValue: "",
      businessRateInput: "100",
      status: "active",
      businessRate: null,
      disposalDate: null,
      disposalPrice: null,
      disposalProceedsTo: null,
    };
    return Object.assign(base, patch);
  };
  const validate = (
    value: FixedAssetDraft,
    currentBookValue = 100,
    storedUsefulLife: number | null = null,
  ) =>
    validateFixedAssetDraft({
      draft: value,
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      currentBookValue,
      storedUsefulLife,
    });

  it("asks for a useful life of two years or more, but keeps a stored one-year life", () => {
    expect(validate(draft({ usefulLife: 1 }))).toBe(
      "耐用年数は 2 年以上にしてください",
    );
    expect(validate(draft({ usefulLife: 1 }), 100, 1)).toBeNull();
    expect(validate(draft({ usefulLife: 2 }))).toBeNull();
  });

  it("refuses an asset bought before April 2007, which the ledger cannot depreciate by the old straight-line method", () => {
    expect(
      validate(
        draft({ acquisitionDate: "2007-03-31", openingBookValue: "1,200,000" }),
      ),
    ).toBe(
      "2007 年 3 月 31 日以前に取得した資産 (旧定額法) は登録できません。償却費は仕訳で入れてください。",
    );
    expect(
      validate(
        draft({ acquisitionDate: "2007-04-01", openingBookValue: "100,000" }),
      ),
    ).toBeNull();
  });

  it("takes a business rate as the journal does: 0, or 1 to 100 with up to two decimals, and a stored rate as it is", () => {
    const message =
      "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください";
    for (const accepted of ["33.33", "0", "100", "５０。５", "80%", ""]) {
      expect(validate(draft({ businessRateInput: accepted }))).toBeNull();
    }
    for (const refused of ["0.5", "100.01", "33.333", "abc"]) {
      expect(validate(draft({ businessRateInput: refused }))).toBe(message);
    }
    expect(
      validate(draft({ businessRateInput: "33.3333", businessRate: 0.333333 })),
    ).toBeNull();
  });

  it("accepts an active asset acquired before or during the fiscal period", () => {
    expect(validate(draft())).toBeNull();
    expect(
      validate(
        draft({ acquisitionDate: "2025-12-01", openingBookValue: "176,250" }),
      ),
    ).toBeNull();
  });

  it("asks for an opening book value from one yen up to the cost for an asset bought before the period", () => {
    const message =
      "期首の未償却残高は 1 円以上、取得価額以下で入力してください";
    const bought = (openingBookValue: string) =>
      validate(draft({ acquisitionDate: "2025-12-01", openingBookValue }));
    expect(bought("")).toBe(message);
    expect(bought("0")).toBe(message);
    expect(bought("180,001")).toBe(message);
    expect(bought("1000.5")).toBe(message);
    expect(bought("1")).toBeNull();
    expect(bought("180,000")).toBeNull();
    expect(validate(draft({ openingBookValue: "" }))).toBeNull();
  });

  it("lets intangible software bought before the period open at zero, which the law depreciates it down to", () => {
    const software = (openingBookValue: string) =>
      validate(
        draft({
          bookAccountId: "acct_asset_ソフトウエア",
          acquisitionDate: "2025-12-01",
          openingBookValue,
        }),
      );
    expect(software("0")).toBeNull();
    expect(software("")).toBe(
      "期首の未償却残高は 0 円以上、取得価額以下で入力してください",
    );
  });

  it("rejects acquisitions after the fiscal-period end", () => {
    expect(validate(draft({ acquisitionDate: "2027-01-01" }))).toMatch(
      /終了日以前/,
    );
  });

  it("rejects amounts that are not whole numbers instead of rounding them", () => {
    expect(validate(draft({ acquisitionCost: "120000.50" }))).toMatch(
      /取得価額/,
    );
    expect(
      validate(
        draft({
          status: "sold",
          disposalDate: "2026-06-30",
          disposalPrice: "-1000",
        }),
      ),
    ).toMatch(/売却額/);
  });

  it("rejects unsafe monetary values and excessive useful lives", () => {
    expect(validate(draft({ acquisitionCost: "9007199254740993" }))).toMatch(
      /9,007 兆円以下/,
    );
    expect(validate(draft({ usefulLife: 101 }))).toMatch(/2〜100 年/);
  });

  it("requires disposal dates to follow acquisition and stay in-period", () => {
    expect(
      validate(
        draft({
          status: "disposed",
          acquisitionDate: "2026-04-01",
          disposalDate: "2026-03-31",
        }),
      ),
    ).toMatch(/取得日以降/);
    expect(
      validate(
        draft({
          status: "disposed",
          acquisitionDate: "2025-04-01",
          openingBookValue: "146,250",
          disposalDate: "2025-12-31",
        }),
      ),
    ).toMatch(/会計期間内/);
  });

  it("accepts a zero-yen sale only when an explicit price was entered", () => {
    const sale: Partial<FixedAssetDraft> = {
      status: "sold",
      disposalDate: "2026-10-01",
    };

    expect(validate(draft({ ...sale, disposalPrice: "0" }))).toBeNull();
    expect(validate(draft({ ...sale, disposalPrice: "" }))).toMatch(/売却額/);
  });

  it("does not allow marking an asset depreciated before the memorandum value of the account is reached", () => {
    const software = draft({
      status: "retired",
      bookAccountId: "acct_asset_ソフトウエア",
    });

    expect(validate(draft({ status: "retired" }), 2)).toMatch(
      /償却が終わっていない固定資産は償却済みにできません/,
    );
    expect(validate(draft({ status: "retired" }), 1)).toBeNull();
    expect(validate(software, 1)).toMatch(
      /償却が終わっていない固定資産は償却済みにできません/,
    );
    expect(validate(software, 0)).toBeNull();
  });
});
