import { describe, expect, it } from "vitest";

import {
  computeFixedAssetPeriodDepreciation,
  isDepreciationRate,
  monthsUsedInPeriod,
  straightLineDepreciationRate,
  straightLineDepreciationRateOfMasterSet,
} from "./fixed-asset-depreciation.js";
import { MASTER_SETS } from "./master-data.js";

const ORDINANCE_RATES_BY_USEFUL_LIFE: ReadonlyArray<[number, number]> = [
  [2, 0.5],
  [3, 0.334],
  [4, 0.25],
  [5, 0.2],
  [6, 0.167],
  [7, 0.143],
  [8, 0.125],
  [9, 0.112],
  [10, 0.1],
  [15, 0.067],
  [20, 0.05],
  [22, 0.046],
  [33, 0.031],
  [47, 0.022],
  [50, 0.02],
  [60, 0.017],
  [99, 0.011],
  [100, 0.01],
];

describe("straightLineDepreciationRate", () => {
  it("holds the rates of the ordinance's table 8 for every useful life from 2 to 100 years in each master set", () => {
    for (const masterSet of MASTER_SETS) {
      expect(
        masterSet.straightLineDepreciationRates.map((row) => row.usefulLife),
      ).toEqual(Array.from({ length: 99 }, (_, index) => index + 2));
      for (const [usefulLife, rate] of ORDINANCE_RATES_BY_USEFUL_LIFE) {
        expect(straightLineDepreciationRate(masterSet, usefulLife)).toBe(rate);
      }
    }
  });

  it("takes the rate from the period's master set", () => {
    expect(straightLineDepreciationRateOfMasterSet("jp-2026", 4)).toBe(0.25);
    expect(straightLineDepreciationRateOfMasterSet("jp-2026", 6)).toBe(0.167);
  });
});

describe("isDepreciationRate", () => {
  it("takes rates in thousandths from 0.001 to 1", () => {
    expect(isDepreciationRate(0.001)).toBe(true);
    expect(isDepreciationRate(0.334)).toBe(true);
    expect(isDepreciationRate(1)).toBe(true);
    expect(isDepreciationRate(0)).toBe(false);
    expect(isDepreciationRate(1.001)).toBe(false);
    expect(isDepreciationRate(0.3333)).toBe(false);
    expect(isDepreciationRate(Number.NaN)).toBe(false);
    expect(isDepreciationRate("0.25")).toBe(false);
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
    expect(monthsUsedInPeriod("2026-04-20", "2026-01-01", "2026-04-20")).toBe(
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
  const camera = {
    acquisitionDate: "2026-04-20",
    acquisitionCost: 300_000,
    depreciationRate: 0.2,
    openingBookValue: null,
    bookAccountId: "acct_equipment",
  };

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

  it("rounds the depreciation up to the yen, as the tax office's filing tool does", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionCost: 100_001, depreciationRate: 0.334 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 25_051, bookValue: 74_950 });
  });

  it("stops a tangible asset at the one-yen memorandum value", () => {
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionDate: "2021-04-20", openingBookValue: 15_000 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 14_999, bookValue: 1 });
    expect(
      computeFixedAssetPeriodDepreciation(
        { ...camera, acquisitionDate: "2020-04-20", openingBookValue: 1 },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({ depreciation: 0, bookValue: 1 });
  });

  it("depreciates an intangible asset down to zero, as the law leaves it no memorandum value", () => {
    for (const bookAccountId of [
      "acct_asset_ソフトウエア",
      "acct_asset_その他の無形固定資産",
    ]) {
      expect([
        bookAccountId,
        computeFixedAssetPeriodDepreciation(
          {
            ...camera,
            bookAccountId,
            acquisitionDate: "2021-04-20",
            openingBookValue: 15_000,
          },
          "2026-01-01",
          "2026-12-31",
        ),
        computeFixedAssetPeriodDepreciation(
          {
            ...camera,
            bookAccountId,
            acquisitionDate: "2020-04-20",
            openingBookValue: 0,
          },
          "2026-01-01",
          "2026-12-31",
        ),
      ]).toEqual([
        bookAccountId,
        { depreciation: 15_000, bookValue: 0 },
        { depreciation: 0, bookValue: 0 },
      ]);
    }
  });

  it("keeps the full cost before the asset is bought, even within the month it is bought", () => {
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
          acquisitionDate: "2026-02-01",
          acquisitionCost: Number.MAX_SAFE_INTEGER,
          depreciationRate: 0.25,
          openingBookValue: null,
          bookAccountId: "acct_equipment",
        },
        "2026-01-01",
        "2026-12-31",
      ),
    ).toEqual({
      depreciation: 2_064_149_829_211_478,
      bookValue: 6_943_049_425_529_513,
    });
  });
});
