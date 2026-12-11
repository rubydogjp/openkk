import { describe, expect, it } from "vitest";

import {
  assertFixedAssetTermsFitThePeriod,
  mapFixedAsset,
  mapOpeningJournalToRecord,
  type StoredFixedAsset,
} from "./stored-record-mapping.js";

describe("mapOpeningJournalToRecord", () => {
  it("names an account the app does not know as a custom one and keeps the side of each line", () => {
    const record = mapOpeningJournalToRecord(
      {
        id: "journal-1",
        date: "2026-01-01",
        description: "再振替",
        businessRate: 1,
        lines: [
          {
            id: "line-1",
            side: "debit",
            bookAccountId: "acct_from_a_newer_app",
            amount: 500,
            partnerName: "",
            taxCategoryId: "tax_out_of_scope",
            businessCategoryId: "biz_none",
          },
          {
            id: "line-2",
            side: "credit",
            bookAccountId: "acct_cash",
            amount: 500,
            partnerName: "",
            taxCategoryId: "tax_out_of_scope",
            businessCategoryId: "biz_none",
          },
        ],
      },
      "fp-1",
      { acct_cash: "現金" },
      { acct_cash: "asset" },
      { tax_out_of_scope: "対象外" },
      { biz_none: "対象外" },
    );

    expect(
      record.lines.map((line) => [line.side, line.accountName, line.amount]),
    ).toEqual([
      ["debit", "カスタム値(acct_from_a_newer_app)", "500"],
      ["credit", "現金", "500"],
    ]);
  });
});

describe("mapFixedAsset", () => {
  const stored: StoredFixedAsset = {
    id: "fa-1",
    fiscalPeriodId: "fp-1",
    name: "車",
    acquisitionDate: "2024-07-01",
    acquisitionCost: 3_000_000,
    acquisitionPaidFrom: null,
    usefulLife: 6,
    depreciationRate: 0.167,
    openingBookValue: 2_248_500,
    businessRate: 1,
    status: "active",
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    bookAccountId: "acct_vehicle",
  };
  const period = { startDate: "2026-01-01", endDate: "2026-12-31" };
  const asOf = new Date(2026, 11, 31);

  it("starts this period from the opening book value the record holds", () => {
    expect(
      mapFixedAsset(stored, "車両運搬具", asOf, period).currentBookValue,
    ).toBe(2_248_500 - 501_000);
  });

  it("refuses a record from a backend that does not send the rate or the opening book value, instead of depreciating from the cost", () => {
    const { depreciationRate: _rate, ...withoutRate } = stored;
    const { openingBookValue: _opening, ...withoutOpening } = stored;

    for (const lagging of [withoutRate, withoutOpening]) {
      expect(() =>
        mapFixedAsset(lagging as StoredFixedAsset, "車両運搬具", asOf, period),
      ).toThrow(/without depreciationRate or openingBookValue/);
    }
  });

  it("refuses an opening book value that does not match whether the asset was bought before the period", () => {
    const boughtBefore = { ...stored, acquisitionDate: "2023-01-10" };
    const boughtWithin = { ...stored, acquisitionDate: "2026-03-01" };

    for (const lagging of [
      { ...boughtBefore, openingBookValue: null },
      { ...boughtBefore, openingBookValue: 0 },
      { ...boughtBefore, openingBookValue: stored.acquisitionCost + 1 },
      { ...boughtWithin, openingBookValue: 5 },
    ]) {
      expect(() => assertFixedAssetTermsFitThePeriod(lagging, period)).toThrow(
        /does not fit the period/,
      );
    }
    expect(() =>
      assertFixedAssetTermsFitThePeriod(
        { ...boughtWithin, openingBookValue: null },
        period,
      ),
    ).not.toThrow();
    expect(() =>
      assertFixedAssetTermsFitThePeriod(stored, period),
    ).not.toThrow();
  });

  it("lets an intangible asset bought before the period open at zero yen and depreciate down to it, where a tangible one keeps one yen", () => {
    const software = {
      ...stored,
      acquisitionDate: "2020-01-10",
      openingBookValue: 0,
      bookAccountId: "acct_asset_ソフトウエア",
    };
    const inItsLastYear = { ...software, openingBookValue: 400_000 };

    expect(() =>
      assertFixedAssetTermsFitThePeriod(software, period),
    ).not.toThrow();
    expect([
      mapFixedAsset(inItsLastYear, "ソフトウエア", asOf, period)
        .currentBookValue,
      mapFixedAsset(
        { ...inItsLastYear, bookAccountId: "acct_vehicle" },
        "車両運搬具",
        asOf,
        period,
      ).currentBookValue,
    ]).toEqual([0, 1]);
  });
});

describe("compound opening journals", () => {
  const accountNameById = {
    asset_cash: "現金",
    expense_rent: "地代家賃",
    expense_fee: "支払手数料",
  };
  const accountTypeById = {
    asset_cash: "asset",
    expense_rent: "expense",
    expense_fee: "expense",
  } as const;
  const journal = {
    id: "opening-1",
    date: "2026-01-01",
    description: "複合再振替",
    businessRate: 1,
    lines: [
      {
        id: "line-rent",
        side: "debit" as const,
        bookAccountId: "expense_rent",
        amount: 80_000,
        partnerName: "貸主",
        taxCategoryId: "tax_10",
        businessCategoryId: "biz_service",
      },
      {
        id: "line-fee",
        side: "debit" as const,
        bookAccountId: "expense_fee",
        amount: 20_000,
        partnerName: "銀行",
        taxCategoryId: "tax_10",
        businessCategoryId: "biz_none",
      },
      {
        id: "line-cash",
        side: "credit" as const,
        bookAccountId: "asset_cash",
        amount: 100_000,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
    ],
  };

  it("maps every stored line into the record the screens show", () => {
    const record = mapOpeningJournalToRecord(
      journal,
      "fp-1",
      accountNameById,
      accountTypeById,
      { tax_10: "課税 10%", tax_out_of_scope: "対象外" },
      { biz_service: "サービス", biz_none: "対象外" },
    );

    expect(record.lines).toHaveLength(3);
    expect(record.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "line-fee",
          accountName: "支払手数料",
          partnerName: "銀行",
          businessCategoryId: "biz_none",
        }),
      ]),
    );
  });
});
