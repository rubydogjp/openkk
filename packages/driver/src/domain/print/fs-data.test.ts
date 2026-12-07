import { describe, expect, it } from "vitest";

import {
  entryRecord,
  type EntryRecordOverrides,
} from "../../../test-support/entry-record.js";
import type { EntryRecord } from "../entries/entry-record.js";
import { balanceSheetLayoutOf } from "../shared/balance-sheet-layout.js";
import { profitAndLossLayoutOf } from "../shared/profit-and-loss-layout.js";
import { computeFsAggregate } from "./fs-data.js";

const BALANCE_SHEET = balanceSheetLayoutOf("jp-2026");
const PROFIT_AND_LOSS = profitAndLossLayoutOf("jp-2026");

describe("computeFsAggregate", () => {
  it("shows a negative capital on the 元入金 row and not as an asset or 事業主貸", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:現金", accountId: "a:現金", amount: 100_000 },
        { id: "l:借入金", accountId: "l:借入金", amount: 300_000 },
        { id: "a:元入金", accountId: "a:元入金", amount: 200_000 },
      ],
      entries: [],
    });
    const capital = aggregate.bsRows.find(
      (row) => row.liabilityLabel === "元入金",
    );
    expect(capital?.liabilityOpening).toBe(-200_000);
    expect(capital?.liabilityClosing).toBe(-200_000);
    expect(aggregate.bsRows.some((row) => row.assetLabel === "元入金")).toBe(
      false,
    );
    expect(
      aggregate.bsRows.find((row) => row.assetLabel === "事業主貸")
        ?.assetOpening ?? null,
    ).toBeNull();
    const total = aggregate.bsRows.at(-1)!;
    expect([total.assetOpening, total.liabilityOpening]).toEqual([
      100_000, 100_000,
    ]);
    expect([total.assetClosing, total.liabilityClosing]).toEqual([
      100_000, 100_000,
    ]);
  });

  it("shows opening and closing inventory in the cost-of-sales rows", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:商品", accountId: "a:商品", amount: 40_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 40_000 },
      ],
      entries: [
        entry({
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "100,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "100,000",
        }),
        entry({
          debit: "期首商品棚卸高",
          debitType: "cost_of_sales",
          debitAmount: "40,000",
          credit: "商品",
          creditType: "asset",
          creditAmount: "40,000",
        }),
        entry({
          debit: "商品",
          debitType: "asset",
          debitAmount: "25,000",
          credit: "期末商品棚卸高",
          creditType: "cost_of_sales",
          creditAmount: "25,000",
        }),
      ],
    });

    expect(aggregate.amounts[2]).toBe(40_000);
    expect(aggregate.amounts[3]).toBe(100_000);
    expect(aggregate.amounts[4]).toBe(140_000);
    expect(aggregate.amounts[5]).toBe(25_000);
    expect(aggregate.amounts[6]).toBe(115_000);
  });

  it("puts every cost-of-sales account other than inventory into row 3 so that rows 2 to 6 add up", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        entry({
          debit: "期首商品棚卸高",
          debitType: "cost_of_sales",
          debitAmount: "40,000",
          credit: "商品",
          creditType: "asset",
          creditAmount: "40,000",
        }),
        entry({
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "100,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "100,000",
        }),
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "3,000",
          credit: "仕入値引戻し高",
          creditType: "cost_of_sales",
          creditAmount: "3,000",
        }),
        entry({
          debit: "外注加工費",
          debitType: "cost_of_sales",
          debitAmount: "20,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "20,000",
        }),
        entry({
          debit: "商品",
          debitType: "asset",
          debitAmount: "25,000",
          credit: "期末商品棚卸高",
          creditType: "cost_of_sales",
          creditAmount: "25,000",
        }),
      ],
    });

    expect(aggregate.amounts[2]).toBe(40_000);
    expect(aggregate.amounts[3]).toBe(117_000);
    expect(aggregate.amounts[4]).toBe(157_000);
    expect(aggregate.amounts[5]).toBe(25_000);
    expect(aggregate.amounts[6]).toBe(132_000);
    expect(aggregate.amounts[4]! - aggregate.amounts[5]!).toBe(
      aggregate.amounts[6],
    );
  });

  it("shows an expense with a negative balance on its row so the rows add up to row 32", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        entry({
          debit: "通信費",
          debitType: "expense",
          debitAmount: "8,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "8,000",
        }),
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "2,000",
          credit: "消耗品費",
          creditType: "expense",
          creditAmount: "2,000",
        }),
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "500",
          credit: "研修費",
          creditType: "expense",
          creditAmount: "500",
        }),
      ],
    });

    expect(aggregate.amounts[12]).toBe(8_000);
    expect(aggregate.amounts[17]).toBe(-2_000);
    expect(aggregate.expenseWriteIns).toEqual([
      { row: 26, label: "研修費", amount: -500 },
    ]);
    const expenseRows = Array.from({ length: 24 }, (_, index) => index + 8);
    expect(
      expenseRows.reduce((sum, row) => sum + (aggregate.amounts[row] ?? 0), 0),
    ).toBe(aggregate.amounts[32]);
    expect(aggregate.amounts[32]).toBe(5_500);
  });

  it("builds profit-and-loss and balance-sheet values from real entries", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 50_000 },
        { id: "l:借入金", accountId: "l:借入金", amount: 20_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 30_000 },
      ],
      entries: [
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "100,000",
          credit: "売上",
          creditType: "revenue",
          creditAmount: "100,000",
        }),
        entry({
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "30,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "30,000",
        }),
        entry({
          debit: "消耗品費",
          debitType: "expense",
          debitAmount: "20,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "20,000",
        }),
        entry({
          id: "business-rate-transfer",
          lines: [
            {
              side: "debit",
              accountName: "事業主貸",
              accountType: "asset",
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
              side: "credit",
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
          ],
          debit: "事業主貸",
          debitType: "asset",
          debitAmount: "10,000",
          credit: "消耗品費",
          creditType: "expense",
          creditAmount: "10,000",
        }),
      ],
    });

    expect(aggregate.amounts[1]).toBe(100_000);
    expect(aggregate.amounts[6]).toBe(30_000);
    expect(aggregate.amounts[7]).toBe(70_000);
    expect(aggregate.amounts[17]).toBe(10_000);
    expect(aggregate.amounts[32]).toBe(10_000);
    expect(aggregate.amounts[33]).toBe(60_000);
    expect(aggregate.amounts[43]).toBe(60_000);

    const bankRow = aggregate.bsRows.find(
      (row) => row.assetLabel === "その他の預金",
    );
    expect(bankRow?.assetOpening).toBe(50_000);
    expect(bankRow?.assetClosing).toBe(100_000);

    const withdrawalRow = aggregate.bsRows.find(
      (row) => row.assetLabel === "事業主貸",
    );
    expect(withdrawalRow?.assetClosing).toBe(10_000);

    const totalRow = aggregate.bsRows.at(-1);
    expect(totalRow).toMatchObject({
      assetLabel: "合計",
      assetOpening: 50_000,
      assetClosing: 110_000,
      liabilityLabel: "合計",
      liabilityOpening: 50_000,
      liabilityClosing: 110_000,
    });

    expect(aggregate.summary).toEqual({
      revenue: 100_000,
      expenses: 40_000,
      profit: 60_000,
      assets: 110_000,
      liabilities: 20_000,
      equity: 90_000,
    });
    expect(aggregate.summary.assets).toBe(
      aggregate.summary.liabilities + aggregate.summary.equity,
    );
  });

  it("includes every line in a compound journal entry", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 300_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 300_000 },
      ],
      entries: [
        entry({
          id: "compound-purchase",
          lines: [
            {
              side: "debit",
              accountName: "仕入",
              accountType: "cost_of_sales",
              amount: "168,000",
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
              accountName: "荷造運賃",
              accountType: "expense",
              amount: "42,000",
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
              accountName: "未払金",
              accountType: "liability",
              amount: "210,000",
              id: null,
              bookAccountId: null,
              partnerName: null,
              taxCategoryId: null,
              taxCategoryName: null,
              businessCategoryId: null,
              businessCategoryName: null,
            },
          ],
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "168,000",
          credit: "未払金",
          creditType: "liability",
          creditAmount: "210,000",
        }),
      ],
    });

    expect(aggregate.amounts[3]).toBe(168_000);
    expect(aggregate.amounts[6]).toBe(168_000);
    expect(aggregate.amounts[9]).toBe(42_000);
    expect(aggregate.amounts[32]).toBe(42_000);
    expect(aggregate.amounts[33]).toBe(-210_000);

    const payableRow = aggregate.bsRows.find(
      (row) => row.liabilityLabel === "未払金",
    );
    expect(payableRow?.liabilityClosing).toBe(210_000);

    const totalRow = aggregate.bsRows.at(-1);
    expect(totalRow?.assetClosing).toBe(300_000);
    expect(totalRow?.liabilityClosing).toBe(300_000);
  });

  it("fills write-in slots with unnamed expenses and folds overflow into 雑費", () => {
    const expenseEntry = (name: string, amount: string): EntryRecord =>
      entry({
        debit: name,
        debitType: "expense",
        debitAmount: amount,
        credit: "普通預金",
        creditType: "asset",
        creditAmount: amount,
      });
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        expenseEntry("会議費", "6,000"), // 名前付き行(25)へ
        expenseEntry("新聞図書費", "5,000"),
        expenseEntry("支払手数料", "4,000"),
        expenseEntry("諸会費", "3,000"),
        expenseEntry("研究開発費", "2,000"),
        expenseEntry("寄付金", "1,000"),
        expenseEntry("リース料", "700"), // スロット超過 → 雑費へ
        expenseEntry("雑費", "500"),
      ],
    });

    expect(aggregate.amounts[25]).toBe(6_000);
    expect(aggregate.expenseWriteIns).toEqual([
      { row: 26, label: "新聞図書費", amount: 5_000 },
      { row: 27, label: "支払手数料", amount: 4_000 },
      { row: 28, label: "諸会費", amount: 3_000 },
      { row: 29, label: "研究開発費", amount: 2_000 },
      { row: 30, label: "寄付金", amount: 1_000 },
    ]);
    expect(aggregate.amounts[26]).toBe(5_000);
    expect(aggregate.amounts[30]).toBe(1_000);
    expect(aggregate.amounts[31]).toBe(1_200);
    expect(aggregate.amounts[32]).toBe(22_200);
    expect(
      (aggregate.amounts[25] ?? 0) +
        (aggregate.amounts[26] ?? 0) +
        (aggregate.amounts[27] ?? 0) +
        (aggregate.amounts[28] ?? 0) +
        (aggregate.amounts[29] ?? 0) +
        (aggregate.amounts[30] ?? 0) +
        (aggregate.amounts[31] ?? 0),
    ).toBe(aggregate.amounts[32]);
  });

  it("leaves an unnamed expense that nets to 0 out of the write-in rows, so it takes no row from another", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        entry({
          debit: "研修費",
          debitType: "expense",
          debitAmount: "1,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "1,000",
        }),
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "1,000",
          credit: "研修費",
          creditType: "expense",
          creditAmount: "1,000",
        }),
      ],
    });

    expect(aggregate.expenseWriteIns).toEqual([]);
  });

  it("aggregates non-standard asset accounts beyond the slot count into その他 so the BS balances", () => {
    const assetEntry = (name: string, amount: string): EntryRecord =>
      entry({
        debit: name,
        debitType: "asset",
        debitAmount: amount,
        credit: "元入金",
        creditType: "equity",
        creditAmount: amount,
      });
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        assetEntry("ソフトウェア", "70,000"),
        assetEntry("敷金", "60,000"),
        assetEntry("保証金", "50,000"),
        assetEntry("出資金", "40,000"),
        assetEntry("電話加入権", "30,000"),
        assetEntry("立替金", "20,000"), // スロット超過 → その他へ
        assetEntry("仮払金", "10,000"), // スロット超過 → その他へ
      ],
    });

    const otherRow = aggregate.bsRows.find(
      (row) => row.assetLabel === "その他",
    );
    expect(otherRow?.assetClosing).toBe(30_000);

    const displayedAssetClosing = aggregate.bsRows
      .filter((row) => row.assetLabel !== "合計")
      .reduce((total, row) => total + (row.assetClosing ?? 0), 0);
    const totalRow = aggregate.bsRows.at(-1);
    expect(totalRow?.assetClosing).toBe(280_000);
    expect(displayedAssetClosing).toBe(totalRow?.assetClosing);
  });

  it("fills the blank rows by closing amount, not by the order of the entries, so a provisional and a final statement show the same rows", () => {
    const assetEntry = (name: string, amount: string): EntryRecord =>
      entry({
        id: `asset-${name}`,
        debit: name,
        debitType: "asset",
        debitAmount: amount,
        credit: "元入金",
        creditType: "equity",
        creditAmount: amount,
      });
    const entries = [
      assetEntry("仮払金", "30,000"),
      assetEntry("立替金", "12,000"),
      assetEntry("差入保証金", "500,000"),
      assetEntry("出資金", "100,000"),
      assetEntry("保険積立金", "80,000"),
      assetEntry("未収入金", "400,000"),
      assetEntry("開業費", "200,000"),
    ];
    const blankRowsOf = (ordered: EntryRecord[]) =>
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        openingBalanceLines: [],
        entries: ordered,
      })
        .bsRows.filter((row) =>
          [
            "仮払金",
            "立替金",
            "差入保証金",
            "出資金",
            "保険積立金",
            "未収入金",
            "開業費",
            "その他",
          ].includes(row.assetLabel),
        )
        .map((row) => [row.assetLabel, row.assetClosing]);

    expect(blankRowsOf(entries)).toEqual([
      ["差入保証金", 500_000],
      ["未収入金", 400_000],
      ["開業費", 200_000],
      ["出資金", 100_000],
      ["保険積立金", 80_000],
      ["その他", 42_000],
    ]);
    expect(blankRowsOf([...entries].reverse())).toEqual(blankRowsOf(entries));
  });

  it("orders write-in expenses of the same amount by name, whatever the order of the entries", () => {
    const expenseEntry = (name: string): EntryRecord =>
      entry({
        id: `expense-${name}`,
        debit: name,
        debitType: "expense",
        debitAmount: "1,000",
        credit: "現金",
        creditType: "asset",
        creditAmount: "1,000",
      });
    const entries = [
      "新聞図書費",
      "支払手数料",
      "諸会費",
      "研究開発費",
      "寄付金",
      "リース料",
    ].map(expenseEntry);
    const writeInsOf = (ordered: EntryRecord[]) =>
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        openingBalanceLines: [],
        entries: ordered,
      }).expenseWriteIns.map((writeIn) => writeIn.label);

    expect(writeInsOf(entries)).toEqual([
      "リース料",
      "寄付金",
      "支払手数料",
      "新聞図書費",
      "研究開発費",
    ]);
    expect(writeInsOf([...entries].reverse())).toEqual(writeInsOf(entries));
  });

  it("displays non-standard liability accounts", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries: [
        entry({
          debit: "現金",
          debitType: "asset",
          debitAmount: "100,000",
          credit: "未払費用",
          creditType: "liability",
          creditAmount: "100,000",
        }),
      ],
    });

    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "未払費用"),
    ).toMatchObject({ liabilityClosing: 100_000 });
  });

  it("folds liability write-in overflow into その他 without losing totals", () => {
    const entries = Array.from({ length: 14 }, (_, index) =>
      entry({
        id: `liability-${index + 1}`,
        debit: "現金",
        debitType: "asset",
        debitAmount: "1,000",
        credit: `任意負債${index + 1}`,
        creditType: "liability",
        creditAmount: "1,000",
      }),
    );
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [],
      entries,
    });
    const displayedLiabilities = aggregate.bsRows
      .filter((row) => row.liabilityLabel !== "合計")
      .reduce((sum, row) => sum + (row.liabilityClosing ?? 0), 0);

    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "その他")
        ?.liabilityClosing,
    ).toBe(2_000);
    expect(displayedLiabilities).toBe(14_000);
    expect(aggregate.bsRows.at(-1)?.liabilityClosing).toBe(14_000);
  });

  it("shows contrary asset balances on the liability side", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:現金", accountId: "a:現金", amount: 100_000 },
        { id: "l:借入金", accountId: "l:借入金", amount: 100_000 },
      ],
      entries: [
        entry({
          debit: "通信費",
          debitType: "expense",
          debitAmount: "150,000",
          credit: "現金",
          creditType: "asset",
          creditAmount: "150,000",
        }),
      ],
    });

    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "現金"),
    ).toMatchObject({ liabilityClosing: 50_000 });
  });

  it("nets an account against the opening of the row it shares before moving a contrary balance", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        {
          id: "a:その他の預金",
          accountId: "a:その他の預金",
          amount: 1_000_000,
        },
        { id: "l:元入金", accountId: "l:元入金", amount: 1_000_000 },
      ],
      entries: [
        entry({
          debit: "通信費",
          debitType: "expense",
          debitAmount: "300,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "300,000",
        }),
      ],
    });

    expect(
      aggregate.bsRows.find((row) => row.assetLabel === "その他の預金"),
    ).toMatchObject({ assetOpening: 1_000_000, assetClosing: 700_000 });
    expect(
      aggregate.bsRows.filter((row) => row.liabilityLabel === "普通預金"),
    ).toEqual([]);
    expect(aggregate.summary.assets).toBe(700_000);
    expect(aggregate.summary.liabilities).toBe(0);
  });

  it("routes 専従者給与 and 貸倒引当金 繰入/戻入 to rows 34/37/38/39/42", () => {
    const expenseEntry = (name: string, amount: string): EntryRecord =>
      entry({
        debit: name,
        debitType: "expense",
        debitAmount: amount,
        credit: "普通預金",
        creditType: "asset",
        creditAmount: amount,
      });
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 1_000_000 },
      ],
      entries: [
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "500,000",
          credit: "売上",
          creditType: "revenue",
          creditAmount: "500,000",
        }),
        entry({
          debit: "仕入",
          debitType: "cost_of_sales",
          debitAmount: "100,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "100,000",
        }),
        expenseEntry("通信費", "10,000"),
        expenseEntry("専従者給与", "120,000"),
        entry({
          debit: "貸倒引当金繰入",
          debitType: "expense",
          debitAmount: "30,000",
          credit: "貸倒引当金",
          creditType: "asset",
          creditAmount: "30,000",
        }),
        entry({
          debit: "貸倒引当金",
          debitType: "asset",
          debitAmount: "20,000",
          credit: "貸倒引当金戻入",
          creditType: "revenue",
          creditAmount: "20,000",
        }),
      ],
    });

    expect(aggregate.amounts[1]).toBe(500_000);
    expect(aggregate.amounts[7]).toBe(400_000);
    expect(aggregate.amounts[12]).toBe(10_000);
    expect(aggregate.amounts[32]).toBe(10_000);
    expect(aggregate.amounts[33]).toBe(390_000);
    expect(aggregate.expenseWriteIns).toEqual([]);
    expect(aggregate.amounts[31]).toBeNull();
    expect(aggregate.amounts[34]).toBe(20_000);
    expect(aggregate.amounts[37]).toBe(20_000);
    expect(aggregate.amounts[38]).toBe(120_000);
    expect(aggregate.amounts[39]).toBe(30_000);
    expect(aggregate.amounts[42]).toBe(150_000);
    expect(aggregate.amounts[43]).toBe(260_000);
    expect(aggregate.amounts[43]).toBe(
      (aggregate.amounts[33] ?? 0) +
        (aggregate.amounts[37] ?? 0) -
        (aggregate.amounts[42] ?? 0),
    );
  });

  it("shows 貸倒引当金 as a contra-asset on the credit side in both columns", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 500_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 500_000 },
      ],
      entries: [
        entry({
          debit: "貸倒引当金繰入",
          debitType: "expense",
          debitAmount: "30,000",
          credit: "貸倒引当金",
          creditType: "asset",
          creditAmount: "30,000",
        }),
      ],
    });

    const allowanceRow = aggregate.bsRows.find(
      (row) => row.liabilityLabel === "貸倒引当金",
    );
    expect(allowanceRow?.liabilityClosing).toBe(30_000);
    expect(aggregate.summary.liabilities).toBe(30_000);
    expect(aggregate.summary.assets).toBe(
      aggregate.summary.liabilities + aggregate.summary.equity,
    );
    expect(
      aggregate.bsRows.some((row) => row.assetLabel === "貸倒引当金"),
    ).toBe(false);
    expect(aggregate.amounts[39]).toBe(30_000);
    expect(aggregate.amounts[43]).toBe(-30_000);
    const totalRow = aggregate.bsRows.at(-1);
    expect(totalRow?.assetClosing).toBe(500_000);
    expect(totalRow?.liabilityClosing).toBe(500_000);

    const next = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 500_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 470_000 },
        { id: "l:貸倒引当金", accountId: "l:貸倒引当金", amount: 30_000 },
      ],
      entries: [],
    });
    const nextAllowanceRow = next.bsRows.find(
      (row) => row.liabilityLabel === "貸倒引当金",
    );
    expect(nextAllowanceRow?.liabilityOpening).toBe(30_000);
    expect(nextAllowanceRow?.liabilityClosing).toBe(30_000);
    expect(next.bsRows.at(-1)?.assetClosing).toBe(
      next.bsRows.at(-1)?.liabilityClosing,
    );
    expect(next.bsRows.at(-1)?.assetOpening).toBe(500_000);
    expect(next.bsRows.at(-1)?.liabilityOpening).toBe(500_000);
  });

  it("nets an allowance the opening holds on both sides into the row of 貸倒引当金, and keeps both totals of the opening equal", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 500_000 },
        { id: "a:貸倒引当金", accountId: "a:貸倒引当金", amount: 20_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 470_000 },
        { id: "l:貸倒引当金", accountId: "l:貸倒引当金", amount: 50_000 },
      ],
      entries: [],
    });

    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "貸倒引当金")
        ?.liabilityOpening,
    ).toBe(30_000);
    const totalRow = aggregate.bsRows.at(-1);
    expect(totalRow?.assetOpening).toBe(500_000);
    expect(totalRow?.liabilityOpening).toBe(500_000);
    expect(totalRow?.assetClosing).toBe(totalRow?.liabilityClosing);
  });

  it("gathers the accounts of entries into the row the master set gives them", () => {
    const paidFromBank = (account: string, amount: string) =>
      entry({
        debit: account,
        debitType: "asset",
        debitAmount: amount,
        credit: "普通預金",
        creditType: "asset",
        creditAmount: amount,
      });
    const borrowed = (account: string, amount: string) =>
      entry({
        debit: "普通預金",
        debitType: "asset",
        debitAmount: amount,
        credit: account,
        creditType: "liability",
        creditAmount: amount,
      });
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 1_000_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 1_000_000 },
      ],
      entries: [
        paidFromBank("小口現金", "5,000"),
        paidFromBank("貯蓄預金", "200,000"),
        paidFromBank("納税準備預金", "100,000"),
        paidFromBank("定期積金", "60,000"),
        paidFromBank("製品", "50,000"),
        paidFromBank("原材料", "30,000"),
        paidFromBank("貯蔵品", "10,000"),
        paidFromBank("前渡金", "20,000"),
        paidFromBank("短期貸付金", "40,000"),
        borrowed("短期借入金", "300,000"),
        borrowed("長期借入金", "500,000"),
      ],
    });
    const assetClosing = (label: string) =>
      aggregate.bsRows.find((row) => row.assetLabel === label)?.assetClosing;

    expect(assetClosing("現金")).toBe(5_000);
    expect(assetClosing("その他の預金")).toBe(
      1_000_000 - 515_000 + 800_000 + 300_000,
    );
    expect(assetClosing("定期預金")).toBe(60_000);
    expect(assetClosing("棚卸資産")).toBe(90_000);
    expect(assetClosing("前払金")).toBe(20_000);
    expect(assetClosing("貸付金")).toBe(40_000);
    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "借入金")
        ?.liabilityClosing,
    ).toBe(800_000);
    expect(
      aggregate.bsRows
        .map((row) => row.assetLabel)
        .filter((label) => label !== ""),
    ).not.toEqual(expect.arrayContaining(["貯蓄預金", "製品", "その他"]));
    expect(aggregate.bsRows.at(-1)?.assetClosing).toBe(
      aggregate.bsRows.at(-1)?.liabilityClosing,
    );
  });

  it("shows a row whose accounts are overdrawn together once, on the other side under the name of the row", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:その他の預金", accountId: "a:その他の預金", amount: 100_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 100_000 },
      ],
      entries: [
        entry({
          debit: "通信費",
          debitType: "expense",
          debitAmount: "130,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "130,000",
        }),
      ],
    });

    expect(
      aggregate.bsRows.find((row) => row.assetLabel === "その他の預金"),
    ).toMatchObject({ assetOpening: 100_000, assetClosing: null });
    expect(
      aggregate.bsRows.find((row) => row.liabilityLabel === "その他の預金"),
    ).toMatchObject({ liabilityClosing: 30_000 });
    expect(
      aggregate.bsRows.some((row) => row.liabilityLabel === "普通預金"),
    ).toBe(false);
    expect(aggregate.bsRows.at(-1)?.assetClosing).toBe(
      aggregate.bsRows.at(-1)?.liabilityClosing,
    );
  });

  it("shows an opening name that is not an account of the master set as a custom one", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:敷金", accountId: "a:敷金", amount: 80_000 },
        { id: "a:未収入金", accountId: "a:未収入金", amount: 20_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 100_000 },
      ],
      entries: [],
    });
    const assetLabels = aggregate.bsRows.map((row) => row.assetLabel);

    expect(assetLabels).toContain("カスタム値(敷金)");
    expect(assetLabels).toContain("未収入金");
    expect(assetLabels).not.toContain("敷金");
  });

  it("preserves a contrary debit balance of 貸倒引当金 on the asset side", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 500_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 500_000 },
      ],
      entries: [
        entry({
          debit: "貸倒引当金",
          debitType: "asset",
          debitAmount: "20,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "20,000",
        }),
      ],
    });

    expect(
      aggregate.bsRows.find((row) => row.assetLabel === "貸倒引当金"),
    ).toMatchObject({ assetClosing: 20_000 });
  });
});

function entry(overrides: EntryRecordOverrides): EntryRecord {
  return entryRecord(overrides);
}
