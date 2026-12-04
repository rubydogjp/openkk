import { describe, expect, it } from "vitest";

import {
  fixedAssetsDifferingFromSource,
  fixedAssetsReplacedByCarryover,
} from "./opening-carryover.js";

describe("fixedAssetsReplacedByCarryover", () => {
  it("replaces only the assets bought before the period starts", () => {
    expect(
      fixedAssetsReplacedByCarryover(
        [
          {
            name: "前の年の車",
            acquisitionDate: "2025-06-01",
            bookAccountId: "acct_vehicle",
          },
          {
            name: "期首の日に買った机",
            acquisitionDate: "2026-01-01",
            bookAccountId: "acct_equipment",
          },
          {
            name: "今年のPC",
            acquisitionDate: "2026-03-15",
            bookAccountId: "acct_equipment",
          },
        ],
        { startDate: "2026-01-01" },
      ).map((asset) => asset.name),
    ).toEqual(["前の年の車"]);
  });

  it("keeps the assets outside the ledger, which the period before does not carry", () => {
    expect(
      fixedAssetsReplacedByCarryover(
        [
          {
            name: "店の土地",
            acquisitionDate: "2015-04-01",
            bookAccountId: "acct_land",
          },
          {
            name: "古い倉庫",
            acquisitionDate: "2005-04-01",
            bookAccountId: "acct_building",
          },
        ],
        { startDate: "2027-01-01" },
      ),
    ).toEqual([]);
  });
});

describe("fixedAssetsDifferingFromSource", () => {
  const laptop = {
    name: "パソコン",
    acquisitionDate: "2026-01-10",
    acquisitionCost: 240_000,
    usefulLife: 4,
    depreciationRate: 0.25,
    openingBookValue: 180_000,
    businessRate: 1,
    bookAccountId: "acct_equipment",
    status: "active",
  };
  const target = { startDate: "2027-01-01" };

  it("finds the assets carried before that were changed or entered by hand in this period", () => {
    const changed = { ...laptop, name: "仕事用のパソコン", businessRate: 0.6 };
    const byHand = { ...laptop, name: "手で入れた机", acquisitionCost: 50_000 };
    const boughtThisYear = {
      ...laptop,
      name: "今年の机",
      acquisitionDate: "2027-03-01",
    };

    expect(
      fixedAssetsDifferingFromSource(
        [changed, byHand, boughtThisYear],
        target,
        [laptop],
      ).map((asset) => asset.name),
    ).toEqual(["仕事用のパソコン", "手で入れた机"]);
  });

  it("finds nothing when the period holds what the source would carry, and counts each source asset once", () => {
    expect(fixedAssetsDifferingFromSource([laptop], target, [laptop])).toEqual(
      [],
    );
    expect(
      fixedAssetsDifferingFromSource([laptop, laptop], target, [laptop]),
    ).toHaveLength(1);
  });

  it("finds an asset whose opening book value was changed by hand after it was carried", () => {
    expect(
      fixedAssetsDifferingFromSource(
        [{ ...laptop, openingBookValue: 170_000 }],
        target,
        [laptop],
      ),
    ).toHaveLength(1);
  });

  it("does not match an asset the source sold, since it is not carried", () => {
    expect(
      fixedAssetsDifferingFromSource([laptop], target, [
        { ...laptop, status: "sold" },
      ]),
    ).toHaveLength(1);
  });
});
