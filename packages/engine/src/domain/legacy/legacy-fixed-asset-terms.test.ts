import { describe, expect, it } from "vitest";

import { legacyFixedAssetTerms } from "./legacy-fixed-asset-terms.js";

describe("legacyFixedAssetTerms", () => {
  const period2026 = {
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    masterSetId: "jp-2026",
  };

  it("fills the rate from the table and the opening book value as if the asset was depreciated by law every year since it was bought", () => {
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2025-01-10",
          acquisitionCost: 300_000,
          usefulLife: 3,
          status: "active",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      ),
    ).toEqual({
      depreciationRate: 0.334,
      openingBookValue: 199_800,
      status: "active",
    });
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2023-08-20",
          acquisitionCost: 147_500,
          usefulLife: 8,
          status: "active",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      ).openingBookValue,
    ).toBe(147_500 - 7_683 - 18_438 - 18_438);
  });

  it("counts the earlier years from the same day as the period start", () => {
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2025-02-10",
          acquisitionCost: 120_000,
          usefulLife: 4,
          status: "active",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        {
          startDate: "2026-04-16",
          endDate: "2027-04-15",
          masterSetId: "jp-2026",
        },
      ).openingBookValue,
    ).toBe(120_000 - 7_500 - 30_000);
  });

  it("gives no opening book value to an asset bought within the period", () => {
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2026-03-01",
          acquisitionCost: 120_000,
          usefulLife: 4,
          status: "active",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      ),
    ).toEqual({
      depreciationRate: 0.25,
      openingBookValue: null,
      status: "active",
    });
  });

  it("reads an asset marked fully depreciated as still depreciating when the law leaves more than one yen at the period end", () => {
    const retired = (acquisitionDate: string) =>
      legacyFixedAssetTerms(
        {
          acquisitionDate,
          acquisitionCost: 300_000,
          usefulLife: 4,
          status: "retired" as const,
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      );
    expect(retired("2023-04-15")).toEqual({
      depreciationRate: 0.25,
      openingBookValue: 93_750,
      status: "active",
    });
    expect(retired("2023-01-15").status).toBe("retired");
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2020-01-15",
          acquisitionCost: 299_999,
          usefulLife: 4,
          status: "retired",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      ),
    ).toEqual({
      depreciationRate: 0.25,
      openingBookValue: 1,
      status: "retired",
    });
  });

  it("reads intangible software bought long ago at zero, keeping it fully depreciated", () => {
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "2020-01-15",
          acquisitionCost: 300_000,
          usefulLife: 5,
          status: "retired",
          disposalDate: null,
          bookAccountId: "acct_asset_ソフトウエア",
        },
        period2026,
      ),
    ).toEqual({
      depreciationRate: 0.2,
      openingBookValue: 0,
      status: "retired",
    });
  });

  it("reads an asset bought long ago at the one-yen memorandum value", () => {
    expect(
      legacyFixedAssetTerms(
        {
          acquisitionDate: "0150-06-01",
          acquisitionCost: 120_000,
          usefulLife: 4,
          status: "retired",
          disposalDate: null,
          bookAccountId: "acct_equipment",
        },
        period2026,
      ),
    ).toEqual({
      depreciationRate: 0.25,
      openingBookValue: 1,
      status: "retired",
    });
  });

  it("keeps the acquisition cost of an asset on an account the master set does not depreciate, held or marked retired", () => {
    const land = {
      acquisitionDate: "2015-04-01",
      acquisitionCost: 5_000_000,
      usefulLife: 47,
      disposalDate: null,
      bookAccountId: "acct_land",
    };
    expect(
      legacyFixedAssetTerms({ ...land, status: "active" }, period2026),
    ).toEqual({
      depreciationRate: 0.022,
      openingBookValue: 5_000_000,
      status: "active",
    });
    expect(
      legacyFixedAssetTerms({ ...land, status: "retired" }, period2026),
    ).toMatchObject({ openingBookValue: 5_000_000, status: "active" });
    expect(
      legacyFixedAssetTerms(
        { ...land, status: "active", acquisitionDate: "2026-03-01" },
        period2026,
      ).openingBookValue,
    ).toBeNull();
  });
});
