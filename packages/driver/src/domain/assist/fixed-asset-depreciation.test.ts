import { describe, expect, it } from "vitest";

import {
  assetOutsideTheLedgerNotice,
  computeFixedAssetPeriodDepreciation,
  depreciableFixedAssetAccountsOf,
  depreciationTermsOf,
  fixedAssetDepreciationSnapshot,
  formatDepreciationRate,
  isDepreciatedByTheLedger,
  memorandumBookValueOf,
  monthsUsedInPeriod,
  straightLineDepreciationRate,
  accountNamesHoldingAssetsOutsideTheLedger,
  sumOpeningBookValuesByAccount,
} from "./fixed-asset-depreciation.js";

const camera = {
  acquisitionDate: "2026-04-20",
  acquisitionCost: 300_000,
  depreciationRate: 0.2,
  openingBookValue: null,
  memorandumBookValue: 1,
  bookAccountId: "acct_equipment",
};

describe("straightLineDepreciationRate", () => {
  it("takes the rates of the ordinance's table 8 that the 2026 master set holds", () => {
    expect(straightLineDepreciationRate("jp-2026", 2)).toBe(0.5);
    expect(straightLineDepreciationRate("jp-2026", 3)).toBe(0.334);
    expect(straightLineDepreciationRate("jp-2026", 6)).toBe(0.167);
    expect(straightLineDepreciationRate("jp-2026", 100)).toBe(0.01);
  });

  it("shows the rate with three decimals", () => {
    expect(formatDepreciationRate(0.25)).toBe("0.250");
    expect(formatDepreciationRate(0.334)).toBe("0.334");
  });
});

describe("monthsUsedInPeriod", () => {
  it("counts only the months of a first period shorter than a year for an asset bought before it", () => {
    expect(monthsUsedInPeriod("2026-03-01", "2026-04-16", "2026-12-31")).toBe(
      9,
    );
  });

  it("counts the months from the later of the acquisition and the period start, both ends included", () => {
    expect(monthsUsedInPeriod("2025-06-15", "2026-01-01", "2026-12-31")).toBe(
      12,
    );
    expect(monthsUsedInPeriod("2026-04-20", "2026-01-01", "2026-12-31")).toBe(
      9,
    );
    expect(monthsUsedInPeriod("2026-04-20", "2026-04-16", "2026-04-20")).toBe(
      1,
    );
    expect(monthsUsedInPeriod("2026-04-20", "2026-01-01", "2026-04-19")).toBe(
      0,
    );
  });

  it("counts by the calendar from the later of the acquisition and the period start, a part of a month counting as a month", () => {
    expect(monthsUsedInPeriod("2025-01-10", "2026-04-16", "2027-04-15")).toBe(
      12,
    );
    expect(monthsUsedInPeriod("2026-02-01", "2025-04-16", "2026-04-15")).toBe(
      3,
    );
    expect(monthsUsedInPeriod("2026-04-20", "2026-01-01", "2026-06-15")).toBe(
      2,
    );
    expect(monthsUsedInPeriod("2026-01-31", "2026-01-01", "2026-02-28")).toBe(
      1,
    );
    expect(monthsUsedInPeriod("2026-01-31", "2026-01-01", "2026-03-01")).toBe(
      2,
    );
    expect(monthsUsedInPeriod("2028-02-29", "2028-01-01", "2028-12-31")).toBe(
      11,
    );
    expect(monthsUsedInPeriod("2026-02-30", "2026-01-01", "2026-12-31")).toBe(
      0,
    );
    expect(monthsUsedInPeriod("2026-04-20", "2026-01-01", "2026-13-01")).toBe(
      0,
    );
  });
});

describe("computeFixedAssetPeriodDepreciation", () => {
  it("depreciates the cost times the rate for the months used, from the month of acquisition", () => {
    expect(
      computeFixedAssetPeriodDepreciation(camera, "2026-01-01", "2026-12-31"),
    ).toEqual({ depreciation: 45_000, bookValue: 255_000 });
  });

  it("starts from the opening book value for an asset bought before the period", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionDate: "2025-04-20", openingBookValue: 255_000 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 60_000, bookValue: 195_000 });
  });

  it("rounds the depreciation up to the yen, as the engine's closing does", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionCost: 100_001, depreciationRate: 0.334 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 25_051, bookValue: 74_950 });
  });

  it("stops at the memorandum value of the terms", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionDate: "2021-04-20", openingBookValue: 15_000 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 14_999, bookValue: 1 });
  });

  it("depreciates down to zero when the terms leave no memorandum value", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        {
          ...camera,
          memorandumBookValue: 0,
          bookAccountId: "acct_asset_ソフトウエア",
          acquisitionDate: "2021-04-20",
          openingBookValue: 15_000,
        },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 15_000, bookValue: 0 });
  });

  it("keeps the full cost before the asset is bought", () => {
    expect(
      computeFixedAssetPeriodDepreciation(camera, "2026-01-01", "2026-04-19"),
    ).toEqual({ depreciation: 0, bookValue: 300_000 });
  });

  it("depreciates an asset brought in at the start of a first period shorter than a year for the months of the period only", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        {
          acquisitionDate: "2026-03-01",
          acquisitionCost: 120_000,
          depreciationRate: 0.25,
          openingBookValue: 120_000,
          memorandumBookValue: 1,
          bookAccountId: "acct_equipment",
        },
        "2026-04-16",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 22_500, bookValue: 97_500 });
  });

  it("keeps yen precision near the largest accepted acquisition cost", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        {
          acquisitionDate: "2026-01-01",
          acquisitionCost: 9_007_199_254_740_918,
          depreciationRate: 0.143,
          openingBookValue: null,
          memorandumBookValue: 1,
          bookAccountId: "acct_equipment",
        },
        "2026-01-01",
        "2026-06-30",
      ),
    ).toEqual({
      depreciation: 644_014_746_713_976,
      bookValue: 8_363_184_508_026_942,
    });
  });
});

describe("fixedAssetDepreciationSnapshot", () => {
  it("shows the progress and the months left from the book value at the date", () => {
    expect(
      fixedAssetDepreciationSnapshot(
        {
          acquisitionDate: "2025-01-10",
          acquisitionCost: 120_000,
          depreciationRate: 0.25,
          openingBookValue: 90_000,
          memorandumBookValue: 1,
          bookAccountId: "acct_equipment",
        },
        "2026-01-01",
        "2026-06-30",
      ),
    ).toEqual({
      depreciation: 15_000,
      bookValue: 75_000,
      periodLabel: "2025年1月〜",
      progress: 45_000 / 119_999,
      remainingMonths: 30,
      remainingLabel: "あと30ヶ月",
    });
  });

  it("says the asset is done once it reaches the memorandum value", () => {
    expect(
      fixedAssetDepreciationSnapshot(
        {
          acquisitionDate: "2020-01-10",
          acquisitionCost: 120_000,
          depreciationRate: 0.25,
          openingBookValue: 1,
          memorandumBookValue: 1,
          bookAccountId: "acct_equipment",
        },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toMatchObject({
      depreciation: 0,
      bookValue: 1,
      progress: 1,
      remainingMonths: 0,
      remainingLabel: "償却済み",
    });
  });
});

describe("memorandum book value", () => {
  it("leaves one yen on a tangible asset and nothing on an intangible one, as the master set says", () => {
    expect([
      memorandumBookValueOf("acct_equipment"),
      memorandumBookValueOf("acct_asset_ソフトウエア"),
      memorandumBookValueOf("acct_asset_その他の無形固定資産"),
    ]).toEqual([1, 0, 0]);
  });

  it("leaves one yen on an account the master set does not list as depreciable", () => {
    expect([
      memorandumBookValueOf("acct_land"),
      memorandumBookValueOf("acct_unknown"),
    ]).toEqual([1, 1]);
  });

  it("puts the memorandum value of the asset's account into its terms", () => {
    expect(
      depreciationTermsOf({
        acquisitionDate: "2020-01-10",
        acquisitionCost: 120_000,
        depreciationRate: 0.2,
        openingBookValue: 24_000,
        bookAccountId: "acct_asset_ソフトウエア",
      }),
    ).toEqual({
      acquisitionDate: "2020-01-10",
      acquisitionCost: 120_000,
      depreciationRate: 0.2,
      openingBookValue: 24_000,
      memorandumBookValue: 0,
      bookAccountId: "acct_asset_ソフトウエア",
    });
  });

  it("says an asset is done once it reaches zero when the terms leave nothing", () => {
    expect(
      fixedAssetDepreciationSnapshot(
        {
          acquisitionDate: "2020-01-10",
          acquisitionCost: 120_000,
          depreciationRate: 0.2,
          openingBookValue: 0,
          memorandumBookValue: 0,
          bookAccountId: "acct_asset_ソフトウエア",
        },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toMatchObject({
      bookValue: 0,
      progress: 1,
      remainingLabel: "償却済み",
    });
  });
});

describe("depreciableFixedAssetAccountsOf", () => {
  it("lists the accounts the master set depreciates, in its order", () => {
    expect(
      depreciableFixedAssetAccountsOf("jp-2026").map((account) => account.name),
    ).toEqual([
      "建物",
      "建物附属設備",
      "構築物",
      "機械装置",
      "車両運搬具",
      "工具器具備品",
      "その他の有形固定資産",
      "ソフトウエア",
      "その他の無形固定資産",
    ]);
  });
});

describe("sumOpeningBookValuesByAccount", () => {
  it("adds up the opening book values of the assets bought before the period, account by account", () => {
    expect(
      sumOpeningBookValuesByAccount([
        { accountName: "工具器具備品", openingBookValue: 90_000 },
        { accountName: "工具器具備品", openingBookValue: 10_001 },
        { accountName: "車両運搬具", openingBookValue: 500_000 },
        { accountName: "工具器具備品", openingBookValue: null },
      ]),
    ).toEqual(
      new Map([
        ["工具器具備品", 100_001],
        ["車両運搬具", 500_000],
      ]),
    );
  });
});

describe("assets outside the ledger", () => {
  it("labels and explains each reason the ledger does not depreciate an asset", () => {
    const oldStore = {
      acquisitionDate: "2007-03-31",
      bookAccountId: "acct_building",
      accountName: "建物",
    };
    const land = {
      acquisitionDate: "2025-01-01",
      bookAccountId: "acct_land",
      accountName: "土地",
    };

    expect(isDepreciatedByTheLedger(oldStore)).toBe(false);
    expect(isDepreciatedByTheLedger(land)).toBe(false);
    expect(
      isDepreciatedByTheLedger({ ...land, bookAccountId: "acct_building" }),
    ).toBe(true);
    expect(
      isDepreciatedByTheLedger({
        acquisitionDate: "2025-01-01",
        bookAccountId: null,
      }),
    ).toBe(true);
    expect(assetOutsideTheLedgerNotice(oldStore)).toBe(
      "2007 年 3 月 31 日以前に取得した資産 (旧定額法) なので、償却費と売却・廃棄の仕訳は自動で入らず、次の期間へも引き継ぎません。償却費と売却・廃棄は仕訳で入れてください。",
    );
    expect(assetOutsideTheLedgerNotice(land)).toBe(
      "「土地」は減価償却しない科目なので、売却・廃棄の仕訳は自動で入らず、次の期間へも引き継ぎません。売却・廃棄は仕訳で入れてください。",
    );
    const snapshotOf = (asset: {
      acquisitionDate: string;
      bookAccountId: string;
    }) =>
      fixedAssetDepreciationSnapshot(
        {
          ...asset,
          acquisitionCost: 5_000_000,
          depreciationRate: 0.022,
          openingBookValue: 4_000_000,
          memorandumBookValue: 1,
        },
        "2026-01-01",
        "2026-12-31",
      );
    expect(snapshotOf(oldStore)).toMatchObject({
      depreciation: 0,
      bookValue: 4_000_000,
      remainingLabel: "償却費は仕訳で",
    });
    expect(snapshotOf(land)).toMatchObject({
      depreciation: 0,
      bookValue: 4_000_000,
      remainingLabel: "償却しない科目",
    });
  });
});

describe("accountNamesHoldingAssetsOutsideTheLedger", () => {
  it("names the accounts that hold an asset bought before April 2007 or an asset on an account that is not depreciated", () => {
    expect(
      accountNamesHoldingAssetsOutsideTheLedger([
        {
          accountName: "建物",
          acquisitionDate: "2007-03-31",
          bookAccountId: "acct_building",
        },
        {
          accountName: "建物",
          acquisitionDate: "2015-04-01",
          bookAccountId: "acct_building",
        },
        {
          accountName: "工具器具備品",
          acquisitionDate: "2007-04-01",
          bookAccountId: "acct_equipment",
        },
        {
          accountName: "土地",
          acquisitionDate: "2025-01-01",
          bookAccountId: "acct_land",
        },
      ]),
    ).toEqual(new Set(["建物", "土地"]));
  });
});
