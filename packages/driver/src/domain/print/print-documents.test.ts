import { describe, expect, it } from "vitest";

import {
  entryRecord,
  type EntryRecordOverrides,
} from "../../../test-support/entry-record.js";
import type { EntryRecord } from "../entries/entry-record.js";
import { buildFinancialStatementsDocument } from "./financial-statements-print.js";
import { computeFsAggregate } from "./fs-data.js";
import { buildGeneralLedgerDocument } from "./general-ledger-print.js";
import { buildJournalDocument } from "./journal-print.js";
import { buildPrintHeading } from "./print-heading.js";
import { buildFiscalPeriodReport } from "./fiscal-period-reports.js";
import { balanceSheetLayoutOf } from "../shared/balance-sheet-layout.js";
import { profitAndLossLayoutOf } from "../shared/profit-and-loss-layout.js";

const BALANCE_SHEET = balanceSheetLayoutOf("jp-2026");
const PROFIT_AND_LOSS = profitAndLossLayoutOf("jp-2026");

const PROVISIONAL_HEADING = buildPrintHeading({
  fiscalPeriodName: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  preparedOn: new Date(2026, 11, 28),
  provisional: true,
});

const FINAL_HEADING = buildPrintHeading({
  fiscalPeriodName: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  preparedOn: new Date(2027, 1, 10),
  provisional: false,
});

describe("print documents", () => {
  it("prints the period, the date it was made and 決算前 on every page of a provisional report only", () => {
    const entries = Array.from({ length: 60 }, (_, index) =>
      entry({
        id: `heading-${index + 1}`,
        date: "2026-03-10",
        description: `ヘッダーの確かめ ${index + 1}`,
      }),
    );
    const provisionalPages = buildJournalDocument(entries, PROVISIONAL_HEADING)
      .split('class="bk-page"')
      .slice(1);
    const finalHtml = buildGeneralLedgerDocument(
      entries,
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    const fsHtml = buildFinancialStatementsDocument(
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        entries,
        openingBalanceLines: [],
      }),
      PROVISIONAL_HEADING,
    );

    expect(provisionalPages.length).toBeGreaterThan(1);
    for (const page of provisionalPages) {
      expect(page).toContain("2026年分 (2026/01/01〜2026/12/31)");
      expect(page).toContain("作成日 2026/12/28");
      expect(page).toContain(">決算前<");
    }
    expect(finalHtml).toContain("作成日 2027/02/10");
    expect(finalHtml).not.toContain("決算前");
    expect(fsHtml.match(/>決算前</g)).toHaveLength(2);
  });

  it("prints a negative capital with △ and the general ledger opens it on the debit side", () => {
    const openingBalanceLines = [
      { id: "a:現金", accountId: "a:現金", amount: 100_000 },
      { id: "l:借入金", accountId: "l:借入金", amount: 300_000 },
      { id: "a:元入金", accountId: "a:元入金", amount: 200_000 },
    ];
    const fsHtml = buildFinancialStatementsDocument(
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        entries: [],
        openingBalanceLines,
      }),
      FINAL_HEADING,
    );
    const ledgerHtml = buildGeneralLedgerDocument(
      [],
      openingBalanceLines,
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(fsHtml).toContain("△200,000");
    expect(fsHtml).not.toContain("-200,000");
    const capitalSection = ledgerHtml.slice(ledgerHtml.indexOf("元入金"));
    const openingRowStart = capitalSection.indexOf("前期繰越");
    const openingRow = capitalSection.slice(
      openingRowStart,
      capitalSection.indexOf("</tr>", openingRowStart),
    );
    expect(openingRow).toMatch(/>借</);
    expect(openingRow).toContain("200,000");
  });

  it("lets a balance sheet amount of ten billion yen or more wrap inside its cell", () => {
    const fsHtml = buildFinancialStatementsDocument(
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        entries: [],
        openingBalanceLines: [
          { id: "a:現金", accountId: "a:現金", amount: 99_999_999_999 },
          { id: "l:元入金", accountId: "l:元入金", amount: 99_999_999_999 },
        ],
      }),
      FINAL_HEADING,
    );

    const cell = fsHtml.slice(
      fsHtml.lastIndexOf("<td", fsHtml.indexOf("99,999,999,999")),
      fsHtml.indexOf("99,999,999,999"),
    );
    expect(cell).toContain("overflow-wrap:anywhere");
  });

  it("ends a profit and loss account name its row cannot hold with an ellipsis, instead of cutting it silently", () => {
    const fsHtml = buildFinancialStatementsDocument(
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        entries: [],
        openingBalanceLines: [],
      }),
      FINAL_HEADING,
    );

    const profitAndLossPage = fsHtml.slice(
      0,
      fsHtml.indexOf("貸借対照表 (B/S)"),
    );
    const labelStyles = [
      ...profitAndLossPage.matchAll(/<span style="(font-size:8px;[^"]*)">/g),
    ].map((match) => match[1]!);
    expect(labelStyles.length).toBeGreaterThan(30);
    expect(
      labelStyles.filter(
        (style) =>
          !/display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:[1-9];overflow:hidden/.test(
            style,
          ),
      ),
    ).toEqual([]);
  });

  it("shortens a very long period name in the heading", () => {
    const heading = buildPrintHeading({
      fiscalPeriodName: "あ".repeat(40),
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      preparedOn: new Date(2026, 0, 5),
      provisional: false,
    });

    expect(heading.periodLabel).toBe(
      `${"あ".repeat(29)}… (2026/01/01〜2026/12/31)`,
    );
  });

  it("marks a report as 決算前 until the period is closed for good", () => {
    const report = (phase: "journalizing" | "pre_closing" | "post_closing") =>
      buildFiscalPeriodReport(
        "journal",
        {
          fiscalPeriod: {
            id: "fp-1",
            name: "2026年分",
            phase,
            startDate: "2026-01-01",
            endDate: "2026-12-31",
            masterSetId: "jp-2026",
            opening: { balanceLines: [] },
          },
          entries: [entry({})],
          assets: [],
          carryovers: [],
        },
        new Date(2027, 1, 10),
      );

    expect(report("journalizing")).toContain(">決算前<");
    expect(report("pre_closing")).toContain(">決算前<");
    expect(report("post_closing")).not.toContain("決算前");
    expect(report("post_closing")).toContain("作成日 2027/02/10");
  });

  it("names an opening balance outside the master set as a custom account in the ledger", () => {
    const html = buildGeneralLedgerDocument(
      [],
      [
        { accountId: "a:敷金", amount: 80_000 },
        { accountId: "a:普通預金", amount: 20_000 },
      ],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html).toContain("カスタム値(敷金)");
    expect(html).toContain("普通預金");
    expect(html).not.toContain("カスタム値(普通預金)");
  });

  it("shows on which side each ledger balance stands", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({
          debit: "普通預金",
          debitType: "asset",
          debitAmount: "30,000",
          credit: "売上",
          creditType: "revenue",
          creditAmount: "30,000",
        }),
        entry({
          date: "2026-02-01",
          debit: "仮払金",
          debitType: "asset",
          debitAmount: "80,000",
          credit: "普通預金",
          creditType: "asset",
          creditAmount: "80,000",
        }),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    const bankPage = html
      .split('class="bk-page"')
      .find((page) => page.includes(">普通預金</div>"))!;
    const balanceCells = [
      ...bankPage.matchAll(
        /text-align:center">(借|貸|)<\/td>\s*<td[^>]*text-align:right">([\d,]+)<\/td>/g,
      ),
    ].map((match) => [match[1], match[2]]);

    expect(bankPage).toContain(">借/貸</th>");
    expect(balanceCells).toEqual([
      ["借", "30,000"],
      ["貸", "50,000"],
    ]);
  });

  it("renders journal data from supplied entries and escapes HTML", () => {
    const html = buildJournalDocument(
      [
        entry({
          date: "2026-01-15<script>",
          description: "売上 <確認>",
          partner: "A&B",
        }),
      ],
      FINAL_HEADING,
    );

    expect(html).toContain("<title>仕訳帳</title>");
    expect(html).toContain("2026/01/15&lt;script&gt;");
    expect(html).toContain("売上 &lt;確認&gt;");
    expect(html).toContain("A&amp;B");
    expect(html).toContain("100,000");
  });

  it("ends the journal with the totals of the whole period after the last month's totals", () => {
    const html = buildJournalDocument(
      [
        entry({ id: "e-jan", date: "2026-01-15" }),
        entry({ id: "e-feb", date: "2026-02-15" }),
      ],
      FINAL_HEADING,
    );
    const bandRows = [
      ...html.matchAll(/<td colspan="3"[^>]*>([^<]*)<\/td>/g),
    ].map((match) => match[1]);

    expect(bandRows).toEqual(["2026年1月分 合計", "2026年2月分 合計", "合計"]);
    expect(tableRowsOf(html).find((cells) => cells[0] === "合計")).toEqual([
      "合計",
      "200,000",
      "",
      "200,000",
      "",
    ]);
  });

  it("renders general ledger balances from supplied entries and opening balances", () => {
    const html = buildGeneralLedgerDocument(
      [entry({})],
      [{ accountId: "a:普通預金", amount: 50_000 }],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html).toContain("<title>総勘定元帳</title>");
    const rows = tableRowsOf(html);
    expect(rows).toContainEqual(["前期繰越", "", "50,000", "", "借", "50,000"]);
    expect(rows).toContainEqual(["", "", "100,000", "", "借", "150,000"]);
    expect(rows).toContainEqual(["", "", "", "100,000", "貸", "100,000"]);
  });

  it("renders ledgers for opening-only accounts with no current transactions", () => {
    const html = buildGeneralLedgerDocument(
      [],
      [
        { accountId: "a:敷金<保証>", amount: 300_000 },
        { accountId: "l:元入金", amount: 300_000 },
      ],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html.match(/class="bk-page"/g)).toHaveLength(2);
    expect(html).toContain("敷金&lt;保証&gt;");
    expect(html).not.toContain("敷金<保証>");
    expect(html).toContain("元入金");
    expect(html).toContain("前期繰越");
    expect(html).toContain("300,000");
    expect(html).not.toContain("仕訳データがありません");
  });

  it("tells apart ledgers of two accounts that share both name and type, and puts the year on each month", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({
          debit: "消耗品費",
          debitType: "expense",
          debitBookAccountId: "acct_supplies_a",
          debitAmount: "1,000",
          creditAmount: "1,000",
        }),
        entry({
          debit: "消耗品費",
          debitType: "expense",
          debitBookAccountId: "acct_supplies_b",
          debitAmount: "2,000",
          creditAmount: "2,000",
        }),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html).toContain("消耗品費（1）");
    expect(html).toContain("消耗品費（2）");
    expect(html).toMatch(/\d{4}年\d{1,2}月分 合計/);
  });

  it("keeps a contrary opening balance in the same account ledger", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({
          debit: "現金",
          debitType: "asset",
          debitAmount: "100,000",
        }),
      ],
      [{ accountId: "l:現金", amount: 50_000 }],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html.match(/class="bk-page"/g)).toHaveLength(2);
    expect(html).not.toContain("現金（資産）");
    expect(html).not.toContain("現金（負債）");
    const openingRow = html.slice(
      html.indexOf("前期繰越"),
      html.indexOf("</tr>", html.indexOf("前期繰越")),
    );
    expect(openingRow).toContain("50,000");
    expect(openingRow.indexOf("50,000")).toBeGreaterThan(
      openingRow.indexOf("</td>", openingRow.indexOf("前期繰越")),
    );
  });

  it("renders every line of compound entries in journal and ledger documents", () => {
    const compound = entry({
      debit: "仕入",
      debitType: "cost_of_sales",
      debitAmount: "168,000",
      credit: "未払金",
      creditType: "liability",
      creditAmount: "210,000",
      description: "秋商材の仕入と配送費",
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
    });

    const journalHtml = buildJournalDocument([compound], FINAL_HEADING);
    expect(journalHtml).toContain("荷造運賃");
    expect(journalHtml).toContain("42,000");
    expect(journalHtml).toContain("210,000");

    const ledgerHtml = buildGeneralLedgerDocument(
      [compound],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    expect(ledgerHtml).toContain("荷造運賃");
    expect(ledgerHtml).toContain("未払金");
    expect(ledgerHtml).toContain("42,000");
  });

  it("names each account on the other side once in the ledger, and 諸口 when more than ten accounts stand there", () => {
    const line = (
      side: "debit" | "credit",
      accountName: string,
      accountType: "asset" | "revenue" | "expense",
      amount: string,
    ) => ({
      id: null,
      side,
      accountName,
      accountType,
      amount,
      bookAccountId: null,
      partnerName: null,
      taxCategoryId: null,
      taxCategoryName: null,
      businessCategoryId: null,
      businessCategoryName: null,
    });
    const tenSales = Array.from(
      { length: 10 },
      (_, index) => `売上${index + 1}`,
    );
    const rows = tableRowsOf(
      buildGeneralLedgerDocument(
        [
          entry({
            id: "repeated",
            date: "2026-02-01",
            description: "まとめた経費",
            lines: [
              line("debit", "消耗品費", "expense", "1,000"),
              line("debit", "消耗品費", "expense", "2,000"),
              line("debit", "通信費", "expense", "3,000"),
              line("credit", "普通預金", "asset", "6,000"),
            ],
          }),
          entry({
            id: "ten",
            date: "2026-03-01",
            description: "十の売上",
            lines: [
              line("debit", "現金", "asset", "1,000"),
              ...tenSales.map((name) => line("credit", name, "revenue", "100")),
            ],
          }),
          entry({
            id: "eleven",
            date: "2026-04-01",
            description: "十一の売上",
            lines: [
              line("debit", "売掛金", "asset", "1,100"),
              ...[...tenSales, "売上11"].map((name) =>
                line("credit", name, "revenue", "100"),
              ),
            ],
          }),
        ],
        [],
        BALANCE_SHEET,
        PROFIT_AND_LOSS,
        FINAL_HEADING,
      ),
    );
    const countersOf = (description: string) =>
      rows.filter((cells) => cells[2] === description).map((cells) => cells[1]);

    expect(countersOf("まとめた経費").sort()).toEqual(
      ["消耗品費 / 通信費", "普通預金", "普通預金", "普通預金"].sort(),
    );
    expect(countersOf("十の売上")).toContain(tenSales.join(" / "));
    expect(countersOf("十一の売上")).toContain("諸口");
    expect(
      countersOf("十一の売上").filter((counter) => counter === "売掛金"),
    ).toHaveLength(11);
  });

  it("renders line-specific metadata in journal and ledger documents", () => {
    const compound = entry({
      partner: "誤ったヘッダー取引先",
      taxCategory: "誤ったヘッダー税区分",
      businessCategory: "誤ったヘッダー事業区分",
      lines: [
        {
          side: "debit",
          accountName: "通信費",
          accountType: "expense",
          amount: "60",
          partnerName: "通信会社A",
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
          partnerName: "決済会社C",
          taxCategoryName: "非課税",
          businessCategoryName: "第2種",
          id: null,
          bookAccountId: null,
          taxCategoryId: null,
          businessCategoryId: null,
        },
      ],
    });

    const journalHtml = buildJournalDocument([compound], FINAL_HEADING);
    expect(journalHtml).toContain("借: 通信会社A / 貸: 決済会社C");
    expect(journalHtml).toContain("借: 課税仕入 10% / 貸: 非課税");
    expect(journalHtml).toContain("取引先: 銀行B");
    expect(journalHtml).toContain("事業区分: 対象外");

    const ledgerHtml = buildGeneralLedgerDocument(
      [compound],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    expect(ledgerHtml).toContain("取引先: 通信会社A");
    expect(ledgerHtml).toContain("取引先: 銀行B");
    expect(ledgerHtml).toContain("取引先: 決済会社C");
    expect(ledgerHtml).toContain("税区分: 課税仕入 10%");
    expect(ledgerHtml).toContain("事業区分: 第2種");
    expect(ledgerHtml).not.toContain("誤ったヘッダー取引先");
  });

  it("creates separate ledgers for same-name accounts with different IDs", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({
          id: "cost-bonus",
          lines: [
            {
              side: "debit",
              accountName: "賞与",
              accountType: "cost_of_sales",
              amount: "100",
              bookAccountId: "acct_cost_of_sales_賞与",
              id: null,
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
              amount: "100",
              bookAccountId: "acct_bank",
              id: null,
              partnerName: null,
              taxCategoryId: null,
              taxCategoryName: null,
              businessCategoryId: null,
              businessCategoryName: null,
            },
          ],
        }),
        entry({
          id: "expense-bonus",
          lines: [
            {
              side: "debit",
              accountName: "賞与",
              accountType: "expense",
              amount: "200",
              bookAccountId: "acct_expense_賞与",
              id: null,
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
              amount: "200",
              bookAccountId: "acct_bank",
              id: null,
              partnerName: null,
              taxCategoryId: null,
              taxCategoryName: null,
              businessCategoryId: null,
              businessCategoryName: null,
            },
          ],
        }),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(html).toContain("賞与（売上原価）");
    expect(html).toContain("賞与（経費）");
  });

  it("paginates high-volume journals and ledgers without clipping rows", () => {
    const entries = Array.from({ length: 60 }, (_, index) =>
      entry({
        id: `entry-${index + 1}`,
        date: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
        description: `row-${index + 1}`,
        lines: [
          {
            side: "debit",
            accountName: "通信費",
            accountType: "expense",
            amount: "100",
            bookAccountId: "acct_communication",
            id: null,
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
            amount: "100",
            bookAccountId: "acct_bank",
            id: null,
            partnerName: null,
            taxCategoryId: null,
            taxCategoryName: null,
            businessCategoryId: null,
            businessCategoryName: null,
          },
        ],
      }),
    );

    const journalHtml = buildJournalDocument(entries, FINAL_HEADING);
    const ledgerHtml = buildGeneralLedgerDocument(
      entries,
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    expect(journalHtml.match(/class="bk-page"/g)?.length).toBeGreaterThan(1);
    expect(ledgerHtml.match(/class="bk-page"/g)?.length).toBeGreaterThan(2);
    expect(journalHtml).toContain("row-60");
    expect(ledgerHtml).toContain("row-60");
    expect(journalHtml).not.toContain("overflow:hidden");
    expect(ledgerHtml).not.toContain("overflow:hidden");
  });

  it("splits a busy month by the height its rows take, not by a fixed number of rows", () => {
    const entries = Array.from({ length: 24 }, (_, index) =>
      entry({
        id: `entry-${index + 1}`,
        date: "2026-09-05",
        description: `コピー用紙と文具の購入 ${index + 1}`,
        partner: "",
        taxCategory: "対象外",
        businessCategory: "対象外",
      }),
    );

    const pages = buildJournalDocument(entries, FINAL_HEADING)
      .split('class="bk-page"')
      .slice(1);

    expect(pages).toHaveLength(2);
    expect(pages[0]).not.toContain("9月分 合計");
    expect(pages[1]).toContain("9月分 合計");
    expect(pages.join("")).toContain("コピー用紙と文具の購入 24");
  });

  it("splits a ledger with long descriptions by the height its rows take", () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      entry({
        id: `entry-${index + 1}`,
        date: "2026-09-05",
        description: "長い摘要".repeat(40),
      }),
    );

    const ledgerHtml = buildGeneralLedgerDocument(
      entries,
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(ledgerHtml.match(/class="bk-page"/g)?.length).toBeGreaterThan(2);
  });

  it("splits a compound journal longer than a page across pages, with its date and description again on top of the next page", () => {
    const debitLines = Array.from({ length: 60 }, (_, index) => ({
      side: "debit" as const,
      accountName: `経費${index + 1}`,
      accountType: "expense" as const,
      amount: "1",
      id: null,
      bookAccountId: null,
      partnerName: null,
      taxCategoryId: null,
      taxCategoryName: null,
      businessCategoryId: null,
      businessCategoryName: null,
    }));
    const compound = entry({
      description: "60行の複合仕訳",
      lines: [
        ...debitLines,
        {
          side: "credit",
          accountName: "現金",
          accountType: "asset",
          amount: "60",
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

    const html = buildJournalDocument([compound], FINAL_HEADING);

    expect(html.match(/class="bk-page"/g)).toHaveLength(2);
    expect(html).toContain("経費60");
    expect(html.match(/60行の複合仕訳/g)).toHaveLength(2);
    expect(html.match(/1月分 合計/g)).toHaveLength(1);
  });

  it("prints a non-finite amount as 0 in the journal and as a blank in the ledger and the financial statements, never as Infinity or ∞", () => {
    const journalHtml = buildJournalDocument(
      [entry({ debitAmount: "Infinity", creditAmount: "-Infinity" })],
      FINAL_HEADING,
    );
    const ledgerHtml = buildGeneralLedgerDocument(
      [entry({ debitAmount: "Infinity", creditAmount: "-Infinity" })],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );
    const fsHtml = buildFinancialStatementsDocument(
      {
        amounts: { 1: Infinity, 2: -Infinity },
        accountNamesByRow: {},
        bsRows: [],
        expenseWriteIns: [],
      },
      FINAL_HEADING,
    );

    for (const html of [journalHtml, ledgerHtml, fsHtml]) {
      expect(html).not.toMatch(/Infinity|∞/);
    }
    expect(tableRowsOf(journalHtml)[2]?.slice(0, 7)).toEqual([
      "2026/01/15",
      "普通預金",
      "",
      "0",
      "売上",
      "",
      "0",
    ]);
    expect(
      tableRowsOf(ledgerHtml).filter(
        (cells) => cells.length === 6 && cells[0] === "",
      ),
    ).toEqual([
      ["", "", "", "", "", "0"],
      ["", "", "", "", "", "0"],
    ]);
    expect([
      profitAndLossAmountOf(fsHtml, 1),
      profitAndLossAmountOf(fsHtml, 2),
    ]).toEqual(["", ""]);
  });

  it("does not render NaN month labels for malformed entry dates", () => {
    const malformedDateEntry = entry({ date: "not-a-date" });

    const journalHtml = buildJournalDocument(
      [malformedDateEntry],
      FINAL_HEADING,
    );
    const ledgerHtml = buildGeneralLedgerDocument(
      [malformedDateEntry],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(journalHtml).not.toContain("NaN月");
    expect(ledgerHtml).not.toContain("NaN月");
    expect(journalHtml).toContain("日付未設定 合計");
    expect(ledgerHtml).toContain("日付未設定 合計");
  });

  it("renders financial statement values computed from supplied entries", () => {
    const aggregate = computeFsAggregate({
      balanceSheet: BALANCE_SHEET,
      profitAndLoss: PROFIT_AND_LOSS,
      openingBalanceLines: [
        { id: "a:普通預金", accountId: "a:普通預金", amount: 50_000 },
      ],
      entries: [entry({})],
    });
    const html = buildFinancialStatementsDocument(
      {
        amounts: aggregate.amounts,
        accountNamesByRow: aggregate.accountNamesByRow,
        bsRows: aggregate.bsRows,
        expenseWriteIns: [],
      },
      FINAL_HEADING,
    );

    expect(html).toContain("<title>財務諸表</title>");
    const rows = tableRowsOf(html);
    expect(rows.find((row) => row[0] === "その他の預金")?.slice(0, 3)).toEqual([
      "その他の預金",
      "50,000",
      "150,000",
    ]);
    expect(
      rows.find((row) => row[3] === "青色申告特別控除前の所得金額")?.slice(3),
    ).toEqual(["青色申告特別控除前の所得金額", "", "100,000"]);
  });

  it("keeps every compound journal on one page, so each page starts with a dated row", () => {
    const entries = Array.from({ length: 70 }, (_, index) =>
      index % 3 === 2
        ? compoundEntry(`compound-${index}`, "2026-01-10")
        : entry({ id: `simple-${index}`, date: "2026-01-10" }),
    );

    const pages = buildJournalDocument(entries, FINAL_HEADING)
      .split('class="bk-page"')
      .slice(1);

    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages) {
      expect(tableRowsOf(page)[2]?.[0]).toBe("2026/01/10");
    }
  });

  it("closes a ledger page with 次頁へ繰越 and opens the next with 前頁より繰越 at the same balance", () => {
    const entries = Array.from({ length: 70 }, (_, index) =>
      entry({ id: `sale-${index}`, date: "2026-01-10" }),
    );

    const pages = buildGeneralLedgerDocument(
      entries,
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    )
      .split('class="bk-page"')
      .slice(1)
      .filter((page) => page.includes('line-height:1;">売上<'))
      .map(tableRowsOf);

    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((rows, index) => {
      const carriedOut = rows.find((cells) => cells[0] === "次頁へ繰越");
      const broughtIn = rows.find((cells) => cells[0] === "前頁より繰越");
      expect(carriedOut != null).toBe(index < pages.length - 1);
      expect(broughtIn != null).toBe(index > 0);
      if (carriedOut != null) {
        const lastLineOfThePage = rows[rows.indexOf(carriedOut) - 1]!;
        expect(carriedOut.slice(-2)).toEqual(lastLineOfThePage.slice(-2));
      }
      if (broughtIn != null) {
        expect(rows[2]).toEqual(broughtIn);
        const previous = pages[index - 1]!;
        expect(broughtIn).toEqual([
          "前頁より繰越",
          ...previous.find((cells) => cells[0] === "次頁へ繰越")!.slice(1),
        ]);
      }
    });
  });

  it("orders the ledger pages as the balance sheet rows and then the profit and loss rows", () => {
    const pay = (id: string, debit: string, debitType: "asset" | "expense") =>
      entry({
        id,
        debit,
        debitType,
        credit: "普通預金",
        creditType: "asset",
      });
    const html = buildGeneralLedgerDocument(
      [
        entry({ id: "sale", debit: "普通預金", debitType: "asset" }),
        pay("fee", "支払手数料", "expense"),
        pay("travel", "旅費交通費", "expense"),
        pay("owner", "事業主貸", "asset"),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    const titles = html
      .split('class="bk-page"')
      .slice(1)
      .map(
        (page) =>
          /font-weight:700;font-size:\d+px;line-height:1;">([^<]+)</.exec(
            page,
          )?.[1],
      );
    expect(titles).toEqual([
      "普通預金",
      "事業主貸",
      "売上",
      "旅費交通費",
      "支払手数料",
    ]);
  });

  it("orders the profit and loss pages as the form does: sales before the other revenue, the named expense rows, the expenses without a row before 雑費, and then 専従者給与 and 貸倒引当金繰入", () => {
    const pay = (id: string, account: string) =>
      entry({
        id,
        debit: account,
        debitType: "expense",
        credit: "普通預金",
        creditType: "asset",
      });
    const html = buildGeneralLedgerDocument(
      [
        pay("provision", "貸倒引当金繰入"),
        pay("family", "専従者給与"),
        pay("misc", "雑費"),
        pay("books", "新聞図書費"),
        pay("meeting", "会議費"),
        pay("tax", "租税公課"),
        entry({
          id: "other",
          debit: "普通預金",
          debitType: "asset",
          credit: "雑収入",
        }),
        entry({ id: "sale", debit: "普通預金", debitType: "asset" }),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(pageTitlesOf(html)).toEqual([
      "普通預金",
      "売上",
      "雑収入",
      "租税公課",
      "会議費",
      "新聞図書費",
      "雑費",
      "専従者給与",
      "貸倒引当金繰入",
    ]);
  });

  it("puts the pages of accounts without a row where the balance sheet shows them, and the account named as the row first among the accounts of its row", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({ id: "sale", debit: "普通預金", debitType: "asset" }),
        entry({
          id: "advance",
          debit: "仮払金",
          debitType: "asset",
          credit: "普通預金",
          creditType: "asset",
        }),
        entry({
          id: "accrued",
          debit: "通信費",
          debitType: "expense",
          credit: "未払費用",
          creditType: "liability",
        }),
        entry({
          id: "owner",
          debit: "事業主貸",
          debitType: "asset",
          credit: "普通預金",
          creditType: "asset",
        }),
        entry({
          id: "allowance",
          debit: "貸倒引当金繰入",
          debitType: "expense",
          credit: "貸倒引当金",
          creditType: "asset",
        }),
      ],
      [
        { accountId: "a:その他の預金", amount: 100_000 },
        { accountId: "l:元入金", amount: 100_000 },
      ],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(pageTitlesOf(html)).toEqual([
      "その他の預金",
      "普通預金",
      "仮払金",
      "事業主貸",
      "未払費用",
      "貸倒引当金",
      "元入金",
      "売上",
      "通信費",
      "貸倒引当金繰入",
    ]);
  });

  it("orders the cost of sales pages as opening inventory, purchases and closing inventory", () => {
    const html = buildGeneralLedgerDocument(
      [
        entry({
          id: "purchase",
          debit: "商品仕入高",
          debitType: "cost_of_sales",
          credit: "普通預金",
          creditType: "asset",
        }),
        entry({
          id: "closing-inventory",
          date: "2026-12-31",
          debit: "商品",
          debitType: "asset",
          credit: "期末商品棚卸高",
          creditType: "cost_of_sales",
        }),
        entry({
          id: "opening-inventory",
          date: "2026-12-31",
          debit: "期首商品棚卸高",
          debitType: "cost_of_sales",
          credit: "商品",
          creditType: "asset",
        }),
        entry({
          id: "capital",
          debit: "普通預金",
          debitType: "asset",
          credit: "元入金",
          creditType: "equity",
        }),
      ],
      [],
      BALANCE_SHEET,
      PROFIT_AND_LOSS,
      FINAL_HEADING,
    );

    expect(pageTitlesOf(html)).toEqual([
      "普通預金",
      "商品",
      "元入金",
      "期首商品棚卸高",
      "商品仕入高",
      "期末商品棚卸高",
    ]);
  });

  it("heads the cost of sales rows of the profit and loss statement as the form does", () => {
    const html = buildFinancialStatementsDocument(
      computeFsAggregate({
        balanceSheet: BALANCE_SHEET,
        profitAndLoss: PROFIT_AND_LOSS,
        entries: [entry({})],
        openingBalanceLines: [],
      }),
      FINAL_HEADING,
    );

    expect(html).toContain("期首商品 (製品) 棚卸高");
    expect(html).toContain("仕入金額 (製品製造原価)");
    expect(html).toContain("期末商品 (製品) 棚卸高");
  });
});

function entry(overrides: EntryRecordOverrides): EntryRecord {
  return entryRecord(overrides, {
    date: "2026-01-15",
    debitAmount: "100,000",
    credit: "売上",
    creditType: "revenue",
    creditAmount: "100,000",
    description: "売上",
    partner: "取引先",
    taxCategory: "課税売上",
  });
}

function tableRowsOf(html: string): string[][] {
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...(row[1] ?? "").matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(
      (cell) =>
        (cell[1] ?? "")
          .replace(/<[^>]*>/g, "")
          .replace(/\s+/g, " ")
          .trim(),
    ),
  );
}

function compoundEntry(id: string, date: string): EntryRecord {
  const line = (
    side: "debit" | "credit",
    accountName: string,
    accountType: "asset" | "revenue" | "expense",
    amount: string,
  ) => ({
    id: null,
    side,
    accountName,
    accountType,
    amount,
    bookAccountId: null,
    partnerName: null,
    taxCategoryId: null,
    taxCategoryName: null,
    businessCategoryId: null,
    businessCategoryName: null,
  });
  return entry({
    id,
    date,
    description: "報酬 (源泉あり)",
    lines: [
      line("debit", "普通預金", "asset", "79,790"),
      line("debit", "事業主貸", "asset", "10,210"),
      line("debit", "支払手数料", "expense", "5,000"),
      line("debit", "旅費交通費", "expense", "5,000"),
      line("credit", "売上", "revenue", "100,000"),
    ],
  });
}

function pageTitlesOf(html: string): Array<string | null> {
  return html
    .split('class="bk-page"')
    .slice(1)
    .map(
      (page) =>
        /font-weight:700;font-size:\d+px;line-height:1;">([^<]+)</.exec(
          page,
        )?.[1] ?? null,
    );
}

function profitAndLossAmountOf(html: string, row: number): string | null {
  return (
    new RegExp(
      `>${row}</span></div>\\s*<div[^>]*>(?:(?!</div>)[\\s\\S])*</div>\\s*<div[^>]*><span[^>]*>([^<]*)</span>`,
    ).exec(html)?.[1] ?? null
  );
}
