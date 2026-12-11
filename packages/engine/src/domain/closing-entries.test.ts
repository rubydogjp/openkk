import { describe, expect, it } from "vitest";

import {
  assertClosingEntriesMatch,
  buildExpectedClosingEntries,
  businessShareOfAmount,
} from "./closing-entries.js";
import type { Entry } from "./models.js";
import { businessRateOnTheUnit } from "./validation.js";

describe("assertClosingEntriesMatch", () => {
  const entry: Entry = {
    date: "2026-12-31",
    description: "決算仕訳",
    localId: "virtual:entry",
    businessRate: 1,
    lines: (["debit", "credit"] as const).map((side) => ({
      side,
      bookAccountId: side === "debit" ? "acct_cash" : "acct_sales",
      amount: 100,
      partnerName: "取引先",
      taxCategoryId: "tax_out_of_scope",
      businessCategoryId: "biz_none",
    })),
  };

  it("ignores entry and line order", () => {
    const second = { ...entry, localId: "virtual:second" };
    expect(() =>
      assertClosingEntriesMatch(
        [{ ...second, lines: [...second.lines].reverse() }, entry],
        [entry, second],
      ),
    ).not.toThrow();
  });

  it("rejects changed amounts and duplicate entries", () => {
    expect(() =>
      assertClosingEntriesMatch(
        [
          {
            ...entry,
            lines: entry.lines.map((line) => ({ ...line, amount: 101 })),
          },
        ],
        [entry],
      ),
    ).toThrow(/do not match/);
    expect(() => assertClosingEntriesMatch([entry, entry], [entry])).toThrow(
      /do not match/,
    );
  });

  it.each<[string, (sent: Entry) => Entry]>([
    ["the date", (sent) => ({ ...sent, date: "2026-12-30" })],
    ["the description", (sent) => ({ ...sent, description: "別の摘要" })],
    ["the entry number", (sent) => ({ ...sent, localId: "virtual:other" })],
    ["the business rate", (sent) => ({ ...sent, businessRate: 0.5 })],
    [
      "the sides of the lines",
      (sent) => ({
        ...sent,
        lines: sent.lines.map((line) => ({
          ...line,
          side:
            line.side === "debit" ? ("credit" as const) : ("debit" as const),
        })),
      }),
    ],
    [
      "an account",
      (sent) => ({
        ...sent,
        lines: sent.lines.map((line, index) =>
          index === 0 ? { ...line, bookAccountId: "acct_bank" } : line,
        ),
      }),
    ],
    [
      "a partner",
      (sent) => ({
        ...sent,
        lines: sent.lines.map((line, index) =>
          index === 0 ? { ...line, partnerName: "別の取引先" } : line,
        ),
      }),
    ],
    [
      "a tax category",
      (sent) => ({
        ...sent,
        lines: sent.lines.map((line, index) =>
          index === 0 ? { ...line, taxCategoryId: "tax_10" } : line,
        ),
      }),
    ],
    [
      "a business category",
      (sent) => ({
        ...sent,
        lines: sent.lines.map((line, index) =>
          index === 0 ? { ...line, businessCategoryId: "biz_5" } : line,
        ),
      }),
    ],
  ])("rejects a closing entry that differs only in %s", (_label, change) => {
    expect(() => assertClosingEntriesMatch([change(entry)], [entry])).toThrow(
      /do not match/,
    );
  });

  it("names the entry numbers that differ, so a refused closing can be traced", () => {
    const depreciation = { ...entry, localId: "virtual:virtual-fixed-asset-a" };
    const transfer = { ...entry, localId: "virtual:business-rate-transfer" };
    expect(() =>
      assertClosingEntriesMatch(
        [
          depreciation,
          {
            ...transfer,
            lines: transfer.lines.map((line) => ({ ...line, amount: 99 })),
          },
        ],
        [depreciation, transfer, { ...entry, localId: "virtual:third" }],
      ),
    ).toThrow(
      '2 sent, 3 expected; sent but not expected: ["virtual:business-rate-transfer"]; expected but not sent: ["virtual:business-rate-transfer","virtual:third"]',
    );
  });
});

describe("buildExpectedClosingEntries fixed-asset disposal", () => {
  it("matches depreciation and sale against the disposal-date book value", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-1",
          name: "業務用PC",
          acquisitionDate: "2025-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationMethod: "straight_line",
          depreciationRate: 0.2,
          openingBookValue: 960_000,
          businessRate: 1,
          status: "sold",
          disposalDate: "2026-06-15",
          disposalPrice: 900_000,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
        },
      ],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      localId: "virtual:virtual-fixed-asset-asset-1",
      lines: [
        { side: "debit", bookAccountId: "acct_depreciation", amount: 120_000 },
        { side: "credit", bookAccountId: "acct_equipment", amount: 120_000 },
      ],
    });
    expect(entries[1]).toMatchObject({
      localId: "virtual:virtual-fixed-asset-sale-asset-1",
      lines: [
        { side: "debit", bookAccountId: "acct_bank", amount: 900_000 },
        { side: "credit", bookAccountId: "acct_equipment", amount: 840_000 },
        {
          side: "credit",
          bookAccountId: "acct_proprietor_loan",
          amount: 60_000,
        },
      ],
    });
  });

  function saleEntry(input: {
    disposalPrice: number;
    disposalProceedsTo: "bank" | "cash" | "owner" | "receivable" | null;
  }) {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-2",
          name: "社用車",
          acquisitionDate: "2020-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          depreciationRate: 0.25,
          openingBookValue: 1,
          businessRate: 0.7,
          status: "sold",
          disposalDate: "2026-03-31",
          disposalPrice: input.disposalPrice,
          disposalProceedsTo: input.disposalProceedsTo,
          bookAccountId: "acct_vehicle",
        },
      ],
    });
    return entries.find(
      (entry) => entry.localId === "virtual:virtual-fixed-asset-sale-asset-2",
    );
  }

  it.each([
    ["bank", "acct_bank"],
    ["cash", "acct_cash"],
    ["owner", "acct_proprietor_withdrawal"],
    ["receivable", "acct_accrued_revenue"],
    [null, "acct_bank"],
  ] as const)(
    "puts the proceeds received into %s on %s and the gain on 事業主借, not on the profit and loss",
    (destination, account) => {
      expect(
        saleEntry({ disposalPrice: 50_000, disposalProceedsTo: destination })
          ?.lines,
      ).toEqual([
        expect.objectContaining({
          side: "debit",
          bookAccountId: account,
          amount: 50_000,
        }),
        expect.objectContaining({
          side: "credit",
          bookAccountId: "acct_vehicle",
          amount: 1,
        }),
        expect.objectContaining({
          side: "credit",
          bookAccountId: "acct_proprietor_loan",
          amount: 49_999,
        }),
      ]);
    },
  );

  it("puts a loss on 事業主貸 and books nothing for the proceeds when they are zero", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-3",
          name: "カメラ",
          acquisitionDate: "2025-01-01",
          acquisitionCost: 300_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationMethod: "straight_line",
          depreciationRate: 0.2,
          openingBookValue: 240_000,
          businessRate: 1,
          status: "sold",
          disposalDate: "2026-06-30",
          disposalPrice: 0,
          disposalProceedsTo: "owner",
          bookAccountId: "acct_machine",
        },
      ],
    });
    const sale = entries.find((entry) =>
      entry.localId?.endsWith("fixed-asset-sale-asset-3"),
    );
    expect(sale?.lines).toEqual([
      expect.objectContaining({
        side: "debit",
        bookAccountId: "acct_proprietor_withdrawal",
        amount: 210_000,
      }),
      expect.objectContaining({
        side: "credit",
        bookAccountId: "acct_machine",
        amount: 210_000,
      }),
    ]);
  });

  it("marks a sale that brought money as taxable at 10%, and a sale for nothing as out of scope", () => {
    expect(
      saleEntry({
        disposalPrice: 50_000,
        disposalProceedsTo: "receivable",
      })?.lines.map((line) => line.taxCategoryId),
    ).toEqual(["tax_10", "tax_10", "tax_10"]);
    expect(
      saleEntry({ disposalPrice: 0, disposalProceedsTo: null })?.lines.map(
        (line) => line.taxCategoryId,
      ),
    ).toEqual(["tax_out_of_scope", "tax_out_of_scope"]);
  });

  it("books a sale below the book value as the taxable sale of the proceeds and, apart, the difference on 事業主貸 out of scope", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-loss",
          name: "カメラ",
          acquisitionDate: "2025-01-01",
          acquisitionCost: 300_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationMethod: "straight_line",
          depreciationRate: 0.2,
          openingBookValue: 240_000,
          businessRate: 1,
          status: "sold",
          disposalDate: "2026-06-30",
          disposalPrice: 50_000,
          disposalProceedsTo: "bank",
          bookAccountId: "acct_machine",
        },
      ],
    });

    expect(
      entries
        .filter((entry) => entry.localId?.includes("fixed-asset-sale"))
        .map((entry) => [
          entry.localId,
          entry.description,
          entry.lines.map((line) => [
            line.side,
            line.bookAccountId,
            line.amount,
            line.taxCategoryId,
          ]),
        ]),
    ).toEqual([
      [
        "virtual:virtual-fixed-asset-sale-asset-loss",
        "カメラの売却",
        [
          ["debit", "acct_bank", 50_000, "tax_10"],
          ["credit", "acct_machine", 50_000, "tax_10"],
        ],
      ],
      [
        "virtual:virtual-fixed-asset-sale-difference-asset-loss",
        "カメラの売却 (帳簿価額との差)",
        [
          ["debit", "acct_proprietor_withdrawal", 160_000, "tax_out_of_scope"],
          ["credit", "acct_machine", 160_000, "tax_out_of_scope"],
        ],
      ],
    ]);
  });

  it("books only the proceeds against the book value when they are equal", () => {
    expect(
      saleEntry({ disposalPrice: 1, disposalProceedsTo: "cash" })?.lines,
    ).toEqual([
      expect.objectContaining({
        side: "debit",
        bookAccountId: "acct_cash",
        amount: 1,
      }),
      expect.objectContaining({
        side: "credit",
        bookAccountId: "acct_vehicle",
        amount: 1,
      }),
    ]);
  });

  it("books nothing for an asset of the old straight-line method, in use or sold, since its depreciation goes in by journal", () => {
    const oldStore = {
      id: "asset-old",
      name: "店舗",
      acquisitionDate: "2007-03-31",
      acquisitionCost: 3_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 22,
      depreciationMethod: "straight_line" as const,
      depreciationRate: 0.046,
      openingBookValue: 1_200_000,
      businessRate: 1,
      disposalProceedsTo: null,
      bookAccountId: "acct_building",
    };
    const closingOf = (
      asset: Parameters<
        typeof buildExpectedClosingEntries
      >[0]["fixedAssets"][number],
    ) =>
      buildExpectedClosingEntries({
        periodStartDate: "2026-01-01",
        periodEndDate: "2026-12-31",
        entries: [],
        openingJournals: [],
        bookAccounts: [],
        fixedAssets: [asset],
      });

    expect(
      closingOf({
        ...oldStore,
        status: "active",
        disposalDate: null,
        disposalPrice: null,
      }),
    ).toEqual([]);
    expect(
      closingOf({
        ...oldStore,
        status: "sold",
        disposalDate: "2026-06-30",
        disposalPrice: 1_000_000,
      }),
    ).toEqual([]);
    expect(
      closingOf({
        ...oldStore,
        acquisitionDate: "2007-04-01",
        status: "active",
        disposalDate: null,
        disposalPrice: null,
      }).map((entry) => entry.localId),
    ).toEqual(["virtual:virtual-fixed-asset-asset-old"]);
  });

  it("books nothing for an asset on an account the master set does not depreciate, such as land a previous version let in, in use or sold", () => {
    const land = {
      id: "asset-land",
      name: "店舗の土地",
      acquisitionDate: "2025-01-01",
      acquisitionCost: 5_000_000,
      acquisitionPaidFrom: null,
      usefulLife: 47,
      depreciationMethod: "straight_line" as const,
      depreciationRate: 0.022,
      openingBookValue: 5_000_000,
      businessRate: 1,
      disposalProceedsTo: null,
      bookAccountId: "acct_land",
    };
    const closingOf = (
      asset: Parameters<
        typeof buildExpectedClosingEntries
      >[0]["fixedAssets"][number],
    ) =>
      buildExpectedClosingEntries({
        periodStartDate: "2026-01-01",
        periodEndDate: "2026-12-31",
        entries: [],
        openingJournals: [],
        bookAccounts: [],
        fixedAssets: [asset],
      });

    expect(
      closingOf({
        ...land,
        status: "active",
        disposalDate: null,
        disposalPrice: null,
      }),
    ).toEqual([]);
    expect(
      closingOf({
        ...land,
        status: "sold",
        disposalDate: "2026-06-30",
        disposalPrice: 6_000_000,
      }),
    ).toEqual([]);
  });

  it("keeps a disposal as a retirement loss", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-4",
          name: "プリンター",
          acquisitionDate: "2025-01-01",
          acquisitionCost: 100_000,
          acquisitionPaidFrom: null,
          usefulLife: 5,
          depreciationMethod: "straight_line",
          depreciationRate: 0.2,
          openingBookValue: 80_000,
          businessRate: 1,
          status: "disposed",
          disposalDate: "2026-06-30",
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
        },
      ],
    });
    expect(
      entries.find((entry) => entry.localId?.endsWith("retire-asset-4"))?.lines,
    ).toEqual([
      expect.objectContaining({
        side: "debit",
        bookAccountId: "acct_expense_固定資産除却損",
      }),
      expect.objectContaining({
        side: "credit",
        bookAccountId: "acct_equipment",
      }),
    ]);
  });

  it("books the final-year depreciation for an asset marked retired, leaving the one-yen memorandum value", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-retired",
          name: "償却完了資産",
          acquisitionDate: "2023-01-01",
          acquisitionCost: 1_200_000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          depreciationRate: 0.25,
          openingBookValue: 300_000,
          businessRate: 1,
          status: "retired",
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
        },
      ],
    });

    expect(entries).toEqual([
      expect.objectContaining({
        date: "2026-12-31",
        localId: "virtual:virtual-fixed-asset-asset-retired",
        lines: [
          expect.objectContaining({ side: "debit", amount: 299_999 }),
          expect.objectContaining({ side: "credit", amount: 299_999 }),
        ],
      }),
    ]);
  });

  it("rounds the year's depreciation up to the yen", () => {
    const entries = buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [],
      fixedAssets: [
        {
          id: "asset-rounding",
          name: "少額資産",
          acquisitionDate: "2025-12-01",
          acquisitionCost: 217,
          acquisitionPaidFrom: null,
          usefulLife: 2,
          depreciationMethod: "straight_line",
          depreciationRate: 0.5,
          openingBookValue: 208,
          businessRate: 1,
          status: "active",
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
        },
      ],
    });

    expect(entries[0]?.lines).toEqual([
      expect.objectContaining({ side: "debit", amount: 109 }),
      expect.objectContaining({ side: "credit", amount: 109 }),
    ]);
  });
});

describe("businessShareOfAmount", () => {
  it("rounds half up on the exact share where floating point falls just below", () => {
    expect(100 * 0.145).toBeLessThan(14.5);
    expect(businessShareOfAmount(100, 0.145)).toBe(15);
    expect(businessShareOfAmount(1_000, 0.335)).toBe(335);
    expect(businessShareOfAmount(5, 0.5)).toBe(3);
    expect(businessShareOfAmount(1_000, 1)).toBe(1_000);
    expect(businessShareOfAmount(1_000, 0)).toBe(0);
  });

  it("takes a rate on the unit of one millionth, so a rate of one third stored by an earlier version gives the share of 33.3333%", () => {
    expect(businessRateOnTheUnit(1 / 3)).toBe(0.333333);
    expect(businessShareOfAmount(3_000_000, 1 / 3)).toBe(999_999);
    expect(businessShareOfAmount(3_000_000, businessRateOnTheUnit(1 / 3))).toBe(
      999_999,
    );
    expect(businessRateOnTheUnit(0.5)).toBe(0.5);
  });

  it("stays exact for the largest safe amount", () => {
    expect(businessShareOfAmount(Number.MAX_SAFE_INTEGER, 1)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(businessShareOfAmount(Number.MAX_SAFE_INTEGER, 0.7)).toBe(
      6_305_039_478_318_694,
    );
  });
});

describe("buildExpectedClosingEntries household share", () => {
  const ACCOUNTS = [
    { id: "acct_communication", accountType: "expense" as const },
    { id: "acct_sales", accountType: "revenue" as const },
    { id: "acct_purchase", accountType: "cost_of_sales" as const },
    { id: "acct_bank", accountType: "asset" as const },
  ];
  const pair = (
    rate: number,
    debit: string,
    credit: string,
    amount: number,
  ): Entry => ({
    date: "2026-06-01",
    description: "按分の仕訳",
    localId: null,
    businessRate: rate,
    lines: [
      {
        side: "debit",
        bookAccountId: debit,
        amount,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
      {
        side: "credit",
        bookAccountId: credit,
        amount,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
    ],
  });
  const transferLines = (entries: Entry[]) =>
    buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries,
      fixedAssets: [],
      openingJournals: [],
      bookAccounts: ACCOUNTS,
    })
      .filter((entry) => entry.description === "家事按分の振替")
      .flatMap((entry) =>
        entry.lines.map((line) => [line.side, line.bookAccountId, line.amount]),
      )
      .sort();

  it("moves the personal share of expenses, cost of sales and revenue to the owner's accounts, and leaves assets alone", () => {
    expect(
      transferLines([
        pair(0.6, "acct_communication", "acct_bank", 10_000),
        pair(0.5, "acct_purchase", "acct_bank", 3_000),
        pair(0.8, "acct_bank", "acct_sales", 1_000),
      ]),
    ).toEqual(
      [
        ["credit", "acct_communication", 4_000],
        ["credit", "acct_purchase", 1_500],
        ["debit", "acct_proprietor_withdrawal", 5_500],
        ["debit", "acct_sales", 200],
        ["credit", "acct_proprietor_loan", 200],
      ].sort(),
    );
  });

  it("rounds the business share half up per line and makes no transfer at 100%", () => {
    expect(
      transferLines([pair(0.5, "acct_communication", "acct_bank", 999)]),
    ).toEqual(
      [
        ["credit", "acct_communication", 499],
        ["debit", "acct_proprietor_withdrawal", 499],
      ].sort(),
    );
    expect(
      transferLines([pair(1, "acct_communication", "acct_bank", 999)]),
    ).toEqual([]);
  });
});

describe("the purchase entry of a fixed asset", () => {
  const printer = {
    id: "asset-p",
    name: "プリンター",
    acquisitionDate: "2026-05-12",
    acquisitionCost: 300_000,
    usefulLife: 5,
    depreciationMethod: "straight_line" as const,
    depreciationRate: 0.2,
    openingBookValue: null,
    businessRate: 0.8,
    status: "active" as const,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    bookAccountId: "acct_equipment",
  };
  const closingOf = (
    acquisitionPaidFrom: "bank" | "cash" | "payable" | "owner" | null,
  ) =>
    buildExpectedClosingEntries({
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-12-31",
      entries: [],
      openingJournals: [],
      bookAccounts: [
        { id: "acct_depreciation", accountType: "expense" },
        { id: "acct_equipment", accountType: "asset" },
      ],
      fixedAssets: [{ ...printer, acquisitionPaidFrom }],
    });

  it("books the asset against what paid for it on the acquisition date, at the acquisition cost", () => {
    const purchase = closingOf("payable").find(
      (entry) =>
        entry.localId === "virtual:virtual-fixed-asset-purchase-asset-p",
    );
    expect(purchase).toEqual({
      date: "2026-05-12",
      description: "プリンターの購入",
      localId: "virtual:virtual-fixed-asset-purchase-asset-p",
      businessRate: 0.8,
      lines: [
        expect.objectContaining({
          side: "debit",
          bookAccountId: "acct_equipment",
          amount: 300_000,
          taxCategoryId: "tax_10",
        }),
        expect.objectContaining({
          side: "credit",
          bookAccountId: "acct_accrued_expense",
          amount: 300_000,
          taxCategoryId: "tax_10",
        }),
      ],
    });
  });

  it("credits the account of each payment source", () => {
    const creditOf = (source: "bank" | "cash" | "payable" | "owner") =>
      closingOf(source)
        .find((entry) => entry.localId?.includes("purchase"))
        ?.lines.find((purchaseLine) => purchaseLine.side === "credit")
        ?.bookAccountId;
    expect(creditOf("bank")).toBe("acct_bank");
    expect(creditOf("cash")).toBe("acct_cash");
    expect(creditOf("payable")).toBe("acct_accrued_expense");
    expect(creditOf("owner")).toBe("acct_proprietor_loan");
  });

  it("books no purchase entry when the ledger does not make it, and leaves the depreciation as it was", () => {
    const without = closingOf(null);
    expect(without.some((entry) => entry.localId?.includes("purchase"))).toBe(
      false,
    );
    expect(
      closingOf("bank").filter((entry) => !entry.localId?.includes("purchase")),
    ).toEqual(without);
  });

  it("keeps the purchase out of the business-rate transfer, since it moves only the balance sheet", () => {
    expect(
      closingOf("bank").find(
        (entry) => entry.localId === "virtual:business-rate-transfer",
      )?.lines,
    ).toEqual(
      closingOf(null).find(
        (entry) => entry.localId === "virtual:business-rate-transfer",
      )?.lines,
    );
  });
});
