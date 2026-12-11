import { describe, expect, it } from "vitest";

import {
  entryRecord,
  type EntryRecordOverrides,
} from "../../../test-support/entry-record.js";
import type { FixedAsset } from "../assist/fixed-asset-data.js";
import type { OpeningCarryoverRecord } from "../assist/opening-carryover.js";
import {
  computeExpenseContribution,
  computeRevenueContribution,
  type EntrySummaryRow,
} from "../steps/summary.js";
import { type EntryRecord, recordToPreviewRows } from "./entry-record.js";
import {
  buildVirtualFixedAssetRows,
  buildVirtualOpeningCarryoverRows,
  buildVirtualFixedAssetEntries,
  buildVirtualOpeningCarryoverEntries,
} from "./virtual-entries.js";

describe("entry scenario rows", () => {
  it("keeps compound entries balanced while exposing each line to summaries", () => {
    const record = entry({
      lines: [
        {
          side: "debit",
          accountName: "消耗品費",
          accountType: "expense",
          amount: "10,000",
          id: null,
          bookAccountId: null,
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
        {
          side: "debit",
          accountName: "通信費",
          accountType: "expense",
          amount: "5,000",
          id: null,
          bookAccountId: null,
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
        {
          side: "credit",
          accountName: "普通預金",
          accountType: "asset",
          amount: "15,000",
          id: null,
          bookAccountId: null,
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
      ],
    });

    const rows = recordToPreviewRows(record);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.debit)).toEqual(["消耗品費", "通信費"]);
    expect(rows.map((row) => [row.debitAmount, row.creditAmount])).toEqual([
      ["10,000", "15,000"],
      ["5,000", ""],
    ]);
    expect(plTotals(rows)).toEqual({
      revenue: 0,
      expenses: 15_000,
      profit: -15_000,
    });
  });

  it("uses each visual pair's line metadata", () => {
    const rows = recordToPreviewRows(
      entry({
        partner: "ヘッダー取引先",
        taxCategory: "ヘッダー税区分",
        businessCategory: "ヘッダー事業区分",
        lines: [
          {
            side: "debit",
            accountName: "消耗品費",
            accountType: "expense",
            amount: "60",
            partnerName: "仕入先A",
            taxCategoryName: "課税仕入 10%",
            businessCategoryName: "第5種",
            id: null,
            bookAccountId: null,
            taxCategoryId: null,
            businessCategoryId: null,
          },
          {
            side: "debit",
            accountName: "支払手数料",
            accountType: "expense",
            amount: "40",
            partnerName: "銀行B",
            taxCategoryName: "対象外",
            businessCategoryName: "対象外",
            id: null,
            bookAccountId: null,
            taxCategoryId: null,
            businessCategoryId: null,
          },
          {
            side: "credit",
            accountName: "普通預金",
            accountType: "asset",
            amount: "100",
            partnerName: "銀行B",
            taxCategoryName: "対象外",
            businessCategoryName: "対象外",
            id: null,
            bookAccountId: null,
            taxCategoryId: null,
            businessCategoryId: null,
          },
        ],
      }),
    );

    expect(rows[0]).toMatchObject({
      partner: "借: 仕入先A / 貸: 銀行B",
      taxCategory: "借: 課税仕入 10% / 貸: 対象外",
      businessCategory: "借: 第5種 / 貸: 対象外",
    });
    expect(rows[1]).toMatchObject({
      partner: "銀行B",
      taxCategory: "対象外",
      businessCategory: "対象外",
    });
  });

  it("books depreciation for active assets with month proration at period end", () => {
    const rows = buildVirtualFixedAssetRows({
      masterSetId: "jp-2026",
      fiscalPeriodId: "fp-2026",
      assets: [
        fixedAsset({
          id: "full-year",
          name: "サーバー",
          acquisitionDate: "2025-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationRate: 0.2,
          openingBookValue: 960_000,
          businessRate: 1,
        }),
        fixedAsset({
          id: "mid-year",
          name: "モニター",
          acquisitionDate: "2026-04-10",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationRate: 0.2,
          businessRate: 1,
        }),
      ],
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      yearMonth: "2026-12",
    });

    expect(
      rows.find((row) => row.description.includes("サーバー")),
    ).toMatchObject({
      date: "12/31",
      debit: "減価償却費",
      debitAmount: "240,000",
      credit: "工具器具備品",
      creditAmount: "240,000",
      businessRate: 1,
    });
    expect(
      rows.find((row) => row.description.includes("モニター")),
    ).toMatchObject({
      debit: "減価償却費",
      debitAmount: "180,000",
      creditAmount: "180,000",
    });
    expect(plTotals(rows)).toMatchObject({
      revenue: 0,
      expenses: 420_000,
      profit: -420_000,
    });
  });

  it("books depreciation up to disposal and a sale entry for a sold asset", () => {
    const rows = buildVirtualFixedAssetRows({
      masterSetId: "jp-2026",
      fiscalPeriodId: "fp-2026",
      assets: [
        fixedAsset({
          id: "sold",
          name: "撮影機材",
          acquisitionDate: "2024-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationRate: 0.2,
          openingBookValue: 720_000,
          businessRate: 1,
          status: "sold",
          disposalDate: "2026-06-15",
          disposalPrice: 700_000,
        }),
      ],
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      yearMonth: "2026-06",
    });

    expect(
      rows.filter((row) => row.recordId === "virtual-fixed-asset-sold"),
    ).toEqual([
      expect.objectContaining({
        date: "06/15",
        debit: "減価償却費",
        debitAmount: "120,000",
        credit: "工具器具備品",
        creditAmount: "120,000",
      }),
    ]);
    expect(
      rows.filter((row) => row.recordId === "virtual-fixed-asset-sale-sold"),
    ).toEqual([
      expect.objectContaining({
        debit: "普通預金",
        debitAmount: "700,000",
        credit: "工具器具備品",
        creditAmount: "600,000",
        lineIndex: 0,
        lineCount: 2,
      }),
      expect.objectContaining({
        debit: "",
        credit: "事業主借",
        creditAmount: "100,000",
        lineIndex: 1,
        lineCount: 2,
      }),
    ]);
  });

  it("books depreciation and a retirement loss for a discarded asset", () => {
    const rows = buildVirtualFixedAssetRows({
      masterSetId: "jp-2026",
      fiscalPeriodId: "fp-2026",
      assets: [
        fixedAsset({
          id: "scrapped",
          name: "旧プリンター",
          acquisitionDate: "2024-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationRate: 0.2,
          openingBookValue: 720_000,
          businessRate: 1,
          status: "disposed",
          disposalDate: "2026-06-15",
        }),
      ],
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      yearMonth: "2026-06",
    });

    expect(
      rows.filter((row) => row.recordId === "virtual-fixed-asset-scrapped"),
    ).toEqual([
      expect.objectContaining({
        debit: "減価償却費",
        debitAmount: "120,000",
        creditAmount: "120,000",
      }),
    ]);
    expect(
      rows.filter(
        (row) => row.recordId === "virtual-fixed-asset-retire-scrapped",
      ),
    ).toEqual([
      expect.objectContaining({
        debit: "固定資産除却損",
        debitAmount: "600,000",
        credit: "工具器具備品",
        creditAmount: "600,000",
      }),
    ]);
    expect(plTotals(rows)).toMatchObject({
      revenue: 0,
      expenses: 720_000,
      profit: -720_000,
    });
  });

  it("builds a compound sale entry with a stable localId", () => {
    const entries = buildVirtualFixedAssetEntries({
      masterSetId: "jp-2026",
      fiscalPeriodId: "fp-2026",
      assets: [
        fixedAsset({
          id: "sold",
          name: "撮影機材",
          acquisitionDate: "2024-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationRate: 0.2,
          openingBookValue: 720_000,
          businessRate: 1,
          status: "sold",
          disposalDate: "2026-06-15",
          disposalPrice: 700_000,
        }),
      ],
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
    });

    expect(
      entries.find(
        (entry) => entry.localId === "virtual:virtual-fixed-asset-sale-sold",
      ),
    ).toMatchObject({
      fiscalPeriodId: "fp-2026",
      date: "2026-06-15",
      description: "撮影機材の売却",
      lines: [
        {
          side: "debit",
          accountName: "普通預金",
          accountType: "asset",
          amount: "700,000",
        },
        {
          side: "credit",
          accountName: "工具器具備品",
          accountType: "asset",
          amount: "600,000",
        },
        {
          side: "credit",
          accountName: "事業主借",
          accountType: "equity",
          amount: "100,000",
        },
      ],
    });
  });

  it("turns opening carryover records into next-period reversal rows", () => {
    const input = {
      fiscalPeriodId: "fp-2027",
      yearMonth: "2027-01",
      records: [
        openingCarryover({
          id: "carryover-accrued-cost",
          fiscalPeriodId: "fp-2027",
          date: "2027-01-01",
          description: "前年末未払仕入の再振替",
          lines: [
            {
              id: "carryover-accrued-cost-d",
              side: "debit",
              accountName: "未払金",
              accountType: "liability",
              amount: "210,000",
              bookAccountId: null,
              partnerName: "",
              taxCategoryId: null,
              taxCategoryName: "対象外",
              businessCategoryId: null,
              businessCategoryName: "",
            },
            {
              id: "carryover-accrued-cost-c",
              side: "credit",
              accountName: "仕入金額",
              accountType: "cost_of_sales",
              amount: "210,000",
              bookAccountId: null,
              partnerName: "",
              taxCategoryId: null,
              taxCategoryName: "対象外",
              businessCategoryId: null,
              businessCategoryName: "",
            },
          ],
        }),
      ],
    };
    const rows = buildVirtualOpeningCarryoverRows(input);

    expect(rows).toEqual([
      expect.objectContaining({
        date: "01/01",
        debit: "未払金",
        debitAmount: "210,000",
        credit: "仕入金額",
        creditAmount: "210,000",
        description: "前年末未払仕入の再振替",
        virtual: {
          id: "opening-carryover-carryover-accrued-cost",
          kind: "opening_carryover",
          sourceId: "carryover-accrued-cost",
          label: "再振替",
          assistHref: null,
        },
      }),
    ]);

    expect(buildVirtualOpeningCarryoverEntries(input)).toEqual([
      expect.objectContaining({
        fiscalPeriodId: "fp-2027",
        date: "2027-01-01",
        description: "前年末未払仕入の再振替",
        localId: "virtual:virtual-opening-carryover-carryover-accrued-cost",
        lines: [
          {
            side: "debit",
            accountName: "未払金",
            accountType: "liability",
            amount: "210,000",
            id: null,
            bookAccountId: null,
            partnerName: "",
            taxCategoryId: null,
            taxCategoryName: "対象外",
            businessCategoryId: null,
            businessCategoryName: "",
          },
          {
            side: "credit",
            accountName: "仕入金額",
            accountType: "cost_of_sales",
            amount: "210,000",
            id: null,
            bookAccountId: null,
            partnerName: "",
            taxCategoryId: null,
            taxCategoryName: "対象外",
            businessCategoryId: null,
            businessCategoryName: "",
          },
        ],
      }),
    ]);
  });
});

function plTotals(rows: ReturnType<typeof recordToPreviewRows>): {
  revenue: number;
  expenses: number;
  profit: number;
} {
  let revenue = 0;
  let expenses = 0;
  for (const source of rows) {
    const row: EntrySummaryRow = entryRecord(source);
    revenue += computeRevenueContribution(row);
    expenses += computeExpenseContribution(row);
  }
  return { revenue, expenses, profit: revenue - expenses };
}

function fixedAsset(
  overrides: Partial<FixedAsset> & { id: string },
): FixedAsset {
  const base: FixedAsset = {
    id: overrides.id,
    name: "資産",
    accountName: "工具器具備品",
    bookAccountId: "acct_equipment",
    status: "active",
    fiscalPeriodId: "fp-2026",
    acquisitionDate: "2026-01-01",
    acquisitionCost: 1,
    acquisitionPaidFrom: null,
    usefulLife: 1,
    depreciationRate: 1,
    openingBookValue: null,
    businessRate: 1,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    depreciationStartLabel: "",
    remainingDepreciationLabel: "",
    depreciationProgress: 0,
    currentBookValue: 1,
  };
  return Object.assign(base, overrides);
}

function entry(overrides: EntryRecordOverrides): EntryRecord {
  return entryRecord(overrides, {
    id: "scenario-entry",
    fiscalPeriodId: "fp-2026",
    date: "2026-09-05",
    weekday: "土",
    debit: "消耗品費",
    debitType: "expense",
    debitAmount: "10,000",
    creditAmount: "15,000",
    description: "複合仕訳のテスト",
    taxCategory: "課税 10%",
  });
}

function openingCarryover(
  overrides: Partial<OpeningCarryoverRecord>,
): OpeningCarryoverRecord {
  const base: OpeningCarryoverRecord = {
    id: "carryover",
    fiscalPeriodId: "fp-2027",
    date: "2027-01-01",
    description: "再振替",
    businessRate: 1,
    lines: [],
  };
  return Object.assign(base, overrides);
}
