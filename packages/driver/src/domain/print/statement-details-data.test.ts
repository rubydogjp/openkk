import { describe, expect, it } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import type { FixedAsset } from "../assist/fixed-asset-data.js";
import { fixedAssetDepreciationLocalId } from "../entries/virtual-entries.js";
import { profitAndLossLayoutOf } from "../shared/profit-and-loss-layout.js";
import { buildPrintHeading } from "./print-heading.js";
import {
  computeStatementDetails,
  japaneseEraYearMonth,
} from "./statement-details-data.js";
import { buildStatementDetailsBody } from "./statement-details-print.js";

const PERIOD = { periodStartDate: "2026-01-01", periodEndDate: "2026-12-31" };

function asset(overrides: Partial<FixedAsset>): FixedAsset {
  return {
    id: "fa-1",
    fiscalPeriodId: "fp-1",
    name: "ノートPC",
    accountName: "工具器具備品",
    bookAccountId: "acct_equipment",
    status: "active",
    acquisitionDate: "2026-04-10",
    acquisitionCost: 240_000,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationRate: 0.25,
    openingBookValue: null,
    businessRate: 1,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    depreciationStartLabel: "",
    remainingDepreciationLabel: "",
    depreciationProgress: 0,
    currentBookValue: 240_000,
    ...overrides,
  };
}

function sale(date: string, partner: string, amount: number, rate: number) {
  return entryRecord({
    date,
    partner,
    businessRate: rate,
    debit: "普通預金",
    debitType: "asset",
    debitAmount: amount.toLocaleString("ja-JP"),
    credit: "売上",
    creditType: "revenue",
    creditAmount: amount.toLocaleString("ja-JP"),
  });
}

function detailsOf(input: {
  entries: ReturnType<typeof entryRecord>[];
  assets: FixedAsset[];
}) {
  return computeStatementDetails({
    ...input,
    ...PERIOD,
    profitAndLoss: profitAndLossLayoutOf("jp-2026"),
    incomeBeforeTheBlueReturnDeduction: -1,
  });
}

describe("computeStatementDetails", () => {
  it("puts the business share of sales and purchases in their months, other revenue apart, and the reduced-rate part of each", () => {
    const details = detailsOf({
      entries: [
        sale("2026-01-15", "A商店", 10_001, 0.5),
        entryRecord({
          date: "2026-03-01",
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "8,000",
          debitTaxCategoryId: "tax_8",
          credit: "現金",
          creditType: "asset",
          creditAmount: "8,000",
        }),
        entryRecord({
          date: "2026-03-20",
          debit: "現金",
          debitType: "asset",
          debitAmount: "300",
          credit: "雑収入",
          creditType: "revenue",
          creditAmount: "300",
        }),
        entryRecord({
          date: "2026-03-25",
          debit: "現金",
          debitType: "asset",
          debitAmount: "200",
          credit: "雑収入",
          creditType: "revenue",
          creditAmount: "200",
          creditTaxCategoryId: "tax_8",
        }),
        entryRecord({
          date: "2026-12-31",
          debit: "期首商品棚卸高",
          debitType: "cost_of_sales",
          debitAmount: "1,000",
          credit: "棚卸資産",
          creditType: "asset",
          creditAmount: "1,000",
        }),
      ],
      assets: [],
    });

    expect(details.monthly.months[0]).toEqual({
      label: "1月",
      sales: 5_001,
      purchases: 0,
    });
    expect(details.monthly.months[2]).toEqual({
      label: "3月",
      sales: 0,
      purchases: 8_000,
    });
    expect(details.monthly).toMatchObject({
      otherRevenue: 500,
      salesTotal: 5_501,
      purchasesTotal: 8_000,
      reducedRateSales: 200,
      reducedRatePurchases: 8_000,
    });
    expect(details.incomeForTheBlueReturnDeduction).toBe(0);
  });

  it("lists the four partners with the largest share, the same amounts by name, and the rest with other revenue apart", () => {
    const details = detailsOf({
      entries: [
        sale("2026-02-01", "E商店", 1_000, 1),
        sale("2026-02-02", "D商店", 1_000, 1),
        sale("2026-02-03", "C商店", 3_000, 1),
        sale("2026-02-04", "B商店", 4_000, 1),
        sale("2026-02-05", "A商店", 500, 1),
        sale("2026-02-06", "", 700, 1),
        sale("2026-02-07", "F商店", 2_000, 1),
      ],
      assets: [],
    });

    expect(details.salesByPartner).toEqual({
      listed: [
        { name: "B商店", amount: 4_000 },
        { name: "C商店", amount: 3_000 },
        { name: "F商店", amount: 2_000 },
        { name: "D商店", amount: 1_000 },
      ],
      others: 2_200,
      total: 12_200,
    });
  });

  it("names the months with the year when a period has the same month twice", () => {
    const details = computeStatementDetails({
      entries: [],
      assets: [],
      periodStartDate: "2026-01-31",
      periodEndDate: "2027-01-30",
      profitAndLoss: profitAndLossLayoutOf("jp-2026"),
      incomeBeforeTheBlueReturnDeduction: 0,
    });

    expect(details.monthly.months.map((month) => month.label)).toEqual([
      "2026年1月",
      "2026年2月",
      "2026年3月",
      "2026年4月",
      "2026年5月",
      "2026年6月",
      "2026年7月",
      "2026年8月",
      "2026年9月",
      "2026年10月",
      "2026年11月",
      "2026年12月",
      "2027年1月",
    ]);
  });

  it("fills a depreciation row as the form asks, and leaves out an asset of the old straight-line method", () => {
    const details = detailsOf({
      entries: [],
      assets: [
        asset({ businessRate: 0.8 }),
        asset({
          id: "fa-2",
          name: "社用車",
          bookAccountId: "acct_vehicle",
          acquisitionDate: "2023-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 6,
          depreciationRate: 0.167,
          openingBookValue: 598_800,
          status: "sold",
          disposalDate: "2026-06-30",
          disposalPrice: 500_000,
        }),
        asset({
          id: "fa-3",
          name: "店舗",
          acquisitionDate: "2007-03-31",
          acquisitionCost: 3_000_000,
          acquisitionPaidFrom: null,
          usefulLife: 22,
          depreciationRate: 0.046,
          openingBookValue: 1_200_000,
        }),
      ],
    });

    expect(details.depreciationRows).toEqual([
      {
        name: "社用車",
        acquiredIn: "令和5年1月",
        acquisitionCost: 1_200_000,
        depreciationBase: 1_200_000,
        method: "定額法",
        usefulLife: 6,
        rate: "0.167",
        monthsUsed: 6,
        ordinaryDepreciation: 100_200,
        depreciationTotal: 100_200,
        businessRatePercent: "100",
        expenseAmount: 100_200,
        bookValueAtTheEnd: 498_600,
        note: "6月30日 売却",
      },
      {
        name: "ノートPC",
        acquiredIn: "令和8年4月",
        acquisitionCost: 240_000,
        depreciationBase: 240_000,
        method: "定額法",
        usefulLife: 4,
        rate: "0.250",
        monthsUsed: 9,
        ordinaryDepreciation: 45_000,
        depreciationTotal: 45_000,
        businessRatePercent: "80",
        expenseAmount: 36_000,
        bookValueAtTheEnd: 195_000,
        note: "",
      },
    ]);
    expect(details.depreciationTotals).toEqual({
      ordinaryDepreciation: 145_200,
      depreciationTotal: 145_200,
      expenseAmount: 136_200,
      bookValueAtTheEnd: 693_600,
    });
  });
});

describe("computeStatementDetails with depreciation journaled outside the ledger", () => {
  const journaled = (
    date: string,
    description: string,
    businessRate: number,
    amount: string,
  ) =>
    entryRecord({
      date,
      description,
      businessRate,
      debit: "減価償却費",
      debitType: "expense",
      debitAmount: amount,
      credit: "普通預金",
      creditType: "asset",
      creditAmount: amount,
    });

  it("lists it by description and business share, leaving out the ledger's own depreciation entries, so that ㋷ totals ⑱", () => {
    const ledgerAsset = asset({});
    const details = detailsOf({
      entries: [
        entryRecord({
          date: "2026-12-31",
          localId: fixedAssetDepreciationLocalId(ledgerAsset.id),
          debit: "減価償却費",
          debitType: "expense",
          debitAmount: "45,000",
          credit: "工具器具備品",
          creditType: "asset",
          creditAmount: "45,000",
        }),
        journaled("2026-05-12", "カメラ 措法28の2", 0.8, "350,000"),
        journaled("2026-06-30", "倉庫", 0.5, "25,001"),
        journaled("2026-12-31", "倉庫", 0.5, "25,000"),
        journaled("2026-12-31", "倉庫", 1, "10,000"),
      ],
      assets: [ledgerAsset],
    });

    expect(details.journaledDepreciationRows).toEqual([
      {
        name: "カメラ 措法28の2",
        depreciationTotal: 350_000,
        businessRatePercent: "80",
        expenseAmount: 280_000,
      },
      {
        name: "倉庫",
        depreciationTotal: 50_001,
        businessRatePercent: "50",
        expenseAmount: 25_001,
      },
      {
        name: "倉庫",
        depreciationTotal: 10_000,
        businessRatePercent: "100",
        expenseAmount: 10_000,
      },
    ]);
    expect(details.depreciationTotals).toEqual({
      ordinaryDepreciation: 455_001,
      depreciationTotal: 455_001,
      expenseAmount: 360_001,
      bookValueAtTheEnd: 195_000,
    });
  });

  it("leaves out depreciation that a correcting entry of the same description cancels", () => {
    const entry = journaled("2026-05-12", "カメラ", 1, "350,000");
    const details = detailsOf({
      entries: [
        entry,
        {
          ...entry,
          lines: entry.lines.map((line) => ({
            ...line,
            side: line.side === "debit" ? "credit" : "debit",
          })),
        },
      ],
      assets: [],
    });

    expect(details.journaledDepreciationRows).toEqual([]);
  });
});

describe("computeStatementDetails of a closed period imported from an archive", () => {
  const storedDepreciation = (
    assetIdBeforeTheImport: string,
    description: string,
    account: { name: string; id: string },
    amount: string,
  ) =>
    entryRecord({
      date: "2026-12-31",
      description,
      localId: fixedAssetDepreciationLocalId(assetIdBeforeTheImport),
      debit: "減価償却費",
      debitType: "expense",
      debitAmount: amount,
      debitBookAccountId: "acct_depreciation",
      credit: account.name,
      creditType: "asset",
      creditAmount: amount,
      creditBookAccountId: account.id,
    });
  const EQUIPMENT = { name: "工具器具備品", id: "acct_equipment" };

  it("counts the stored depreciation of a ledger asset renumbered by the import once, on its ledger row", () => {
    const details = detailsOf({
      entries: [
        storedDepreciation(
          "fa-before-the-import",
          "ノートPCの減価償却",
          EQUIPMENT,
          "45,000",
        ),
      ],
      assets: [asset({ id: "fa-new" })],
    });

    expect(details.journaledDepreciationRows).toEqual([]);
    expect(details.depreciationTotals.depreciationTotal).toBe(45_000);
  });

  it("finds a renumbered ledger asset by the amount of its depreciation when an earlier version wrote the description another way", () => {
    const details = detailsOf({
      entries: [
        storedDepreciation(
          "fa-before-the-import",
          "ノートPC 減価償却費",
          EQUIPMENT,
          "45,000",
        ),
      ],
      assets: [asset({ id: "fa-new" })],
    });

    expect(details.journaledDepreciationRows).toEqual([]);
    expect(details.depreciationTotals.depreciationTotal).toBe(45_000);
  });

  it.each([
    [
      "land",
      asset({
        id: "fa-land-new",
        name: "土地",
        accountName: "土地",
        bookAccountId: "acct_land",
        acquisitionDate: "2025-01-01",
      }),
      { name: "土地", id: "acct_land" },
    ],
    [
      "a building bought before April 2007",
      asset({
        id: "fa-building-new",
        name: "倉庫",
        accountName: "建物",
        bookAccountId: "acct_building",
        acquisitionDate: "2005-06-01",
        acquisitionCost: 3_000_000,
        acquisitionPaidFrom: null,
        usefulLife: 22,
        depreciationRate: 0.046,
        openingBookValue: 1_500_000,
      }),
      { name: "建物", id: "acct_building" },
    ],
  ])(
    "keeps the stored depreciation of renumbered %s outside the ledger, so the total still matches the profit and loss",
    (_label, outside, account) => {
      const details = detailsOf({
        entries: [
          storedDepreciation(
            "fa-before-the-import",
            `${outside.name}の減価償却`,
            account,
            "10,000",
          ),
        ],
        assets: [outside],
      });

      expect(details.depreciationRows).toEqual([]);
      expect(details.journaledDepreciationRows).toEqual([
        {
          name: `${outside.name}の減価償却`,
          depreciationTotal: 10_000,
          businessRatePercent: "100",
          expenseAmount: 10_000,
        },
      ]);
    },
  );

  const inEveryOrder = <Item>(items: readonly Item[]): Item[][] =>
    items.length <= 1
      ? [[...items]]
      : items.flatMap((item, index) =>
          inEveryOrder(items.filter((_, other) => other !== index)).map(
            (rest) => [item, ...rest],
          ),
        );

  it("ties each stored depreciation to the right one of two renumbered assets of the same name and account, one in the ledger and one bought before April 2007, in every order", () => {
    const inTheLedger = asset({ id: "fa-new-ledger", name: "PC" });
    const beforeApril2007 = asset({
      id: "fa-new-old",
      name: "PC",
      acquisitionDate: "2006-04-01",
      openingBookValue: 50_000,
    });
    for (const entries of inEveryOrder([
      storedDepreciation("fa-old-ledger", "PCの減価償却", EQUIPMENT, "45,000"),
      storedDepreciation("fa-old-old", "PCの減価償却", EQUIPMENT, "10,000"),
    ])) {
      for (const assets of inEveryOrder([inTheLedger, beforeApril2007])) {
        const details = detailsOf({ entries, assets });

        expect(
          details.depreciationRows.map((row) => row.depreciationTotal),
        ).toEqual([45_000]);
        expect(
          details.journaledDepreciationRows.map((row) => row.depreciationTotal),
        ).toEqual([10_000]);
      }
    }
  });

  it("does not give a renumbered ledger asset the stored depreciation of a removed asset of the same name, in every order", () => {
    for (const entries of inEveryOrder([
      storedDepreciation(
        "fa-removed",
        "ノートPCの減価償却",
        EQUIPMENT,
        "30,000",
      ),
      storedDepreciation(
        "fa-before-the-import",
        "ノートPCの減価償却",
        EQUIPMENT,
        "45,000",
      ),
    ])) {
      const details = detailsOf({ entries, assets: [asset({ id: "fa-new" })] });

      expect(
        details.depreciationRows.map((row) => row.depreciationTotal),
      ).toEqual([45_000]);
      expect(
        details.journaledDepreciationRows.map((row) => row.depreciationTotal),
      ).toEqual([30_000]);
    }
  });

  it("counts the stored depreciation of an asset no longer in the period outside the ledger", () => {
    const details = detailsOf({
      entries: [
        storedDepreciation(
          "fa-removed-after-the-closing",
          "消した机の減価償却",
          EQUIPMENT,
          "20,000",
        ),
      ],
      assets: [],
    });

    expect(details.journaledDepreciationRows).toEqual([
      {
        name: "消した机の減価償却",
        depreciationTotal: 20_000,
        businessRatePercent: "100",
        expenseAmount: 20_000,
      },
    ]);
  });

  it("still counts the stored depreciation of an asset now outside the ledger as outside", () => {
    const land = asset({
      id: "fa-land",
      name: "土地",
      accountName: "土地",
      bookAccountId: "acct_land",
      acquisitionDate: "2025-01-01",
    });
    const details = detailsOf({
      entries: [
        storedDepreciation(
          land.id,
          "土地の減価償却",
          { name: "土地", id: "acct_land" },
          "10,000",
        ),
      ],
      assets: [land],
    });

    expect(details.depreciationRows).toEqual([]);
    expect(details.journaledDepreciationRows).toEqual([
      {
        name: "土地の減価償却",
        depreciationTotal: 10_000,
        businessRatePercent: "100",
        expenseAmount: 10_000,
      },
    ]);
  });
});

describe("japaneseEraYearMonth", () => {
  it("writes the year of the Japanese era, with 元 for the first year", () => {
    expect(japaneseEraYearMonth("2007-04-01")).toBe("平成19年4月");
    expect(japaneseEraYearMonth("2019-04-30")).toBe("平成31年4月");
    expect(japaneseEraYearMonth("2019-05-01")).toBe("令和元年5月");
    expect(japaneseEraYearMonth("2026-12-31")).toBe("令和8年12月");
  });
});

describe("buildStatementDetailsBody", () => {
  const heading = buildPrintHeading({
    fiscalPeriodName: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    preparedOn: new Date(2027, 1, 10),
    provisional: false,
  });

  it("prints the tables of pages 2 and 3 of the blue return, with the rows from the books", () => {
    const html = buildStatementDetailsBody(
      detailsOf({
        entries: [sale("2026-05-01", "A商店", 120_000, 1)],
        assets: [asset({})],
      }),
      heading,
    );

    expect(html.match(/class="bk-page"/g)).toHaveLength(2);
    for (const title of [
      "決算書の内訳 (2 ページの表)",
      "決算書の内訳 (3 ページの表)",
      "○月別売上（収入）金額及び仕入金額",
      "○給料賃金の内訳",
      "○専従者給与の内訳",
      "○地代家賃の内訳",
      "○貸倒引当金繰入額の計算",
      "○青色申告特別控除額の計算",
      "○売上（収入）金額の明細",
      "○仕入金額の明細",
      "○本年中における特殊事情",
      "○減価償却費の計算",
      "○利子割引料の内訳（金融機関を除く）",
      "○税理士・弁護士等の報酬・料金の内訳",
    ]) {
      expect(html).toContain(title);
    }
    expect(html).toContain("A商店");
    expect(html).toContain("120,000");
    expect(html).toContain("令和8年4月");
    expect(html).toContain("9/12");
    expect(html).not.toContain("別紙明細のとおり");
  });

  it("points to a separate sheet from the form when more than seven assets are depreciated, and lists them all there", () => {
    const assets = Array.from({ length: 8 }, (_, index) =>
      asset({ id: `fa-${index}`, name: `資産${index + 1}` }),
    );
    const html = buildStatementDetailsBody(
      detailsOf({ entries: [], assets }),
      heading,
    );

    expect(html.match(/class="bk-page"/g)).toHaveLength(3);
    expect(html).toContain("別紙明細のとおり");
    expect(html).toContain("減価償却費の計算 (別紙明細)");
    expect(html).toContain("資産8");
    expect(html).toContain("− 3 −");
  });

  it("prints the depreciation booked by hand under its description", () => {
    const html = buildStatementDetailsBody(
      detailsOf({
        entries: [
          entryRecord({
            date: "2026-12-31",
            description: "倉庫 (旧定額法)",
            debit: "減価償却費",
            debitType: "expense",
            debitAmount: "50,001",
            credit: "建物",
            creditType: "asset",
            creditAmount: "50,001",
          }),
        ],
        assets: [],
      }),
      heading,
    );

    expect(html).toContain("倉庫 (旧定額法)");
    expect(html).toContain("仕訳で入れた分");
    expect(html).not.toContain("台帳");
  });
});
