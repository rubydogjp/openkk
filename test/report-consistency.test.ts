import { beforeAll, describe, expect, it } from "vitest";
import {
  balanceSheetLayoutOf,
  balanceSheetRowLabel,
  buildFinalClosingPayload,
  buildFiscalPeriodReport,
  fiscalPeriodFsAggregate,
  fiscalPeriodStatementDetails,
  loadFiscalPeriodReportInput,
  loadJournalMaster,
  type EntryLineInput,
  type EntryUpsertInput,
  type FiscalPeriodApiRecord,
  type FiscalPeriodReportKind,
  type OpenkkBackendPort,
} from "../packages/driver/src/index.js";
import { PROVISIONAL_REPORT_MARK } from "../packages/driver/src/domain/print/print-heading.js";
import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";

const REPORT_KINDS: ReadonlyArray<FiscalPeriodReportKind> = [
  "journal",
  "generalLedger",
  "financialStatements",
  "statementDetails",
];
const PROFIT_ROW_LABEL = "青色申告特別控除前の所得金額";
const TOTAL_ROW_LABEL = "合計";
const OPENING_ROW_LABEL = "前期繰越";
const CARRY_ROW_LABELS = new Set(["前頁より繰越", "次頁へ繰越"]);
const PAGE_MARKER = 'class="bk-page"';
const LEDGER_TITLE = /font-weight:700;font-size:\d+px;line-height:1;">([^<]+)</;
const PROVISIONAL_MARK_ELEMENT = new RegExp(
  `<span[^>]*>${PROVISIONAL_REPORT_MARK}</span>`,
  "g",
);
const PREPARED_ON = new Date(2027, 1, 10);

type ClosedPeriodReports = {
  period: FiscalPeriodApiRecord;
  provisional: Record<FiscalPeriodReportKind, string>;
  final: Record<FiscalPeriodReportKind, string>;
};

type LedgerAccount = {
  title: string;
  opening: number;
  closing: number;
};

function line(
  side: "debit" | "credit",
  bookAccountId: string,
  amount: number,
): EntryLineInput {
  return {
    side,
    bookAccountId,
    amount,
    partnerName: "",
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  };
}

function entry(
  date: string,
  description: string,
  lines: EntryLineInput[],
  businessRate = 1,
): EntryUpsertInput {
  return { date, description, localId: null, businessRate, lines };
}

function simple(
  date: string,
  description: string,
  debit: string,
  credit: string,
  amount: number,
  businessRate = 1,
): EntryUpsertInput {
  return entry(
    date,
    description,
    [line("debit", debit, amount), line("credit", credit, amount)],
    businessRate,
  );
}

async function reportsOf(
  backend: OpenkkBackendPort,
  periodId: string,
): Promise<{
  period: FiscalPeriodApiRecord;
  reports: Record<FiscalPeriodReportKind, string>;
}> {
  const period = (await backend.fiscalPeriods.getAll()).find(
    (candidate) => candidate.id === periodId,
  );
  if (period == null) throw new Error(`no period ${periodId}`);
  const input = await loadFiscalPeriodReportInput(backend, period, PREPARED_ON);
  return {
    period,
    reports: {
      journal: buildFiscalPeriodReport("journal", input, PREPARED_ON),
      generalLedger: buildFiscalPeriodReport(
        "generalLedger",
        input,
        PREPARED_ON,
      ),
      financialStatements: buildFiscalPeriodReport(
        "financialStatements",
        input,
        PREPARED_ON,
      ),
      statementDetails: buildFiscalPeriodReport(
        "statementDetails",
        input,
        PREPARED_ON,
      ),
    },
  };
}

async function closeWithTheProvisionalPayload(
  backend: OpenkkBackendPort,
  periodId: string,
): Promise<ClosedPeriodReports> {
  await backend.preClosings.run(periodId);
  const provisional = await reportsOf(backend, periodId);
  const payload = buildFinalClosingPayload(
    await loadFiscalPeriodReportInput(backend, provisional.period, PREPARED_ON),
    await loadJournalMaster(backend, provisional.period.masterSetId),
  );
  await backend.closings.run(periodId, payload);
  const final = await reportsOf(backend, periodId);
  return {
    period: final.period,
    provisional: provisional.reports,
    final: final.reports,
  };
}

function withoutProvisionalMark(html: string): string {
  return html.replace(PROVISIONAL_MARK_ELEMENT, "");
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

function amountOf(text: string): number {
  if (text === "") return 0;
  const negative = text.startsWith("△");
  const value = Number(text.replace(/[△,]/g, ""));
  if (!Number.isSafeInteger(value)) throw new Error(`not an amount: ${text}`);
  return negative ? -value : value;
}

function signedBalance(side: string, balance: string): number {
  if (side === "") return 0;
  if (side === "借") return amountOf(balance);
  if (side === "貸") return -amountOf(balance);
  throw new Error(`not a balance side: ${side}`);
}

function ledgerAccountsOf(html: string): LedgerAccount[] {
  const accounts: LedgerAccount[] = [];
  for (const page of html.split(PAGE_MARKER).slice(1)) {
    const title = LEDGER_TITLE.exec(page)?.[1];
    if (title == null) throw new Error("a ledger page without a title");
    const rows = tableRowsOf(page).slice(2);
    const continues = CARRY_ROW_LABELS.has(rows[0]?.[0] ?? "");
    const last = accounts.at(-1);
    const account =
      continues && last != null && last.title === title
        ? last
        : { title, opening: 0, closing: 0 };
    if (account !== last) accounts.push(account);
    for (const cells of rows) {
      if (cells[0] === OPENING_ROW_LABEL) {
        account.opening = signedBalance(cells[4] ?? "", cells[5] ?? "");
        account.closing = account.opening;
      } else if (CARRY_ROW_LABELS.has(cells[0] ?? "")) {
        account.closing = signedBalance(cells[1] ?? "", cells[2] ?? "");
      } else if (cells.length === 6 && cells[0] === "") {
        account.closing = signedBalance(cells[4] ?? "", cells[5] ?? "");
      }
    }
  }
  return accounts;
}

function balanceSheetColumnsOf(html: string): {
  opening: Map<string, number>;
  closing: Map<string, number>;
} {
  const balanceSheetPage = html.split(PAGE_MARKER)[2];
  if (balanceSheetPage == null) throw new Error("no balance sheet page");
  const opening = new Map<string, number>();
  const closing = new Map<string, number>();
  for (const cells of tableRowsOf(balanceSheetPage).slice(1)) {
    for (const [side, offset] of [
      ["asset", 0],
      ["liability", 3],
    ] as const) {
      const label = cells[offset] ?? "";
      if (
        label === "" ||
        label === TOTAL_ROW_LABEL ||
        label === PROFIT_ROW_LABEL
      ) {
        continue;
      }
      const openingAmount = amountOf(cells[offset + 1] ?? "");
      const closingAmount = amountOf(cells[offset + 2] ?? "");
      if (openingAmount !== 0) opening.set(`${side}:${label}`, openingAmount);
      if (closingAmount !== 0) closing.set(`${side}:${label}`, closingAmount);
    }
  }
  return { opening, closing };
}

async function rowsOfTheLedger(
  backend: OpenkkBackendPort,
  closed: ClosedPeriodReports,
): Promise<{ opening: Map<string, number>; closing: Map<string, number> }> {
  const layout = balanceSheetLayoutOf(closed.period.masterSetId);
  const master = await loadJournalMaster(backend, closed.period.masterSetId);
  const typeByName = new Map(
    [...master.otherAccounts, ...master.accounts].map((account) => [
      account.name,
      account.accountType,
    ]),
  );
  const debitByRow = {
    opening: new Map<string, number>(),
    closing: new Map<string, number>(),
  };
  for (const account of ledgerAccountsOf(closed.final.generalLedger)) {
    const type = typeByName.get(account.title);
    if (type == null) throw new Error(`unknown ledger title ${account.title}`);
    if (type !== "asset" && type !== "liability" && type !== "equity") {
      continue;
    }
    const side = type === "asset" ? "asset" : "liability";
    const row =
      balanceSheetRowLabel(layout, side, account.title) ?? account.title;
    for (const column of ["opening", "closing"] as const) {
      const key = `${side}:${row}`;
      debitByRow[column].set(
        key,
        (debitByRow[column].get(key) ?? 0) + account[column],
      );
    }
  }
  const shownAsRows = (debits: Map<string, number>) => {
    const shown = new Map<string, number>();
    for (const [key, debit] of debits) {
      const [side, row] = key.split(/:(.*)/s) as [string, string];
      const amount = side === "asset" ? debit : -debit;
      if (amount === 0) continue;
      const shownSide =
        amount > 0 ? side : side === "asset" ? "liability" : "asset";
      const shownKey = `${shownSide}:${row}`;
      shown.set(shownKey, (shown.get(shownKey) ?? 0) + Math.abs(amount));
    }
    return shown;
  };
  return {
    opening: shownAsRows(debitByRow.opening),
    closing: shownAsRows(debitByRow.closing),
  };
}

describe("reports of a closed period", () => {
  let backend: OpenkkBackendPort;
  let year2025: ClosedPeriodReports;
  let year2026: ClosedPeriodReports;

  beforeAll(async () => {
    const db = (await createMemoryDb(null)).db;
    backend = createOpenkkEmbeddedBackendAdapter(
      createOpenkkBackendApi(db, { userId: "user-1" }),
      reportUnexpectedFailureToConsole,
    );
    const balance = (accountId: string, amount: number) => ({
      id: accountId,
      accountId,
      amount,
    });

    const first = await backend.fiscalPeriods.create({
      name: "2025年分",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
    await backend.fiscalPeriods.start(first.id);
    await backend.fiscalPeriods.patch(first.id, {
      openingBalancesCompleted: true,
      openingBalanceLines: [
        balance("a:現金", 50_000),
        balance("a:その他の預金", 1_200_000),
        balance("a:売掛金", 300_000),
        balance("a:棚卸資産", 80_000),
        balance("a:車両運搬具", 799_200),
        balance("a:工具器具備品", 195_000),
        balance("l:買掛金", 100_000),
        balance("l:借入金", 500_000),
        balance("l:貸倒引当金", 10_000),
        balance("l:元入金", 2_014_200),
      ],
    });
    for (const asset of [
      {
        name: "営業車",
        acquisitionDate: "2023-01-01",
        acquisitionCost: 1_200_000,
        acquisitionPaidFrom: null,
        usefulLife: 6,
        openingBookValue: 799_200,
        businessRate: 0.5,
        bookAccountId: "acct_vehicle",
      },
      {
        name: "ノートPC",
        acquisitionDate: "2024-04-01",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        openingBookValue: 195_000,
        businessRate: 0.8,
        bookAccountId: "acct_equipment",
      },
      {
        name: "複合機",
        acquisitionDate: "2025-01-01",
        acquisitionCost: 150_000,
        acquisitionPaidFrom: null,
        usefulLife: 5,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      },
    ]) {
      await backend.fixedAssets.create(first.id, {
        ...asset,
        depreciationMethod: "straight_line",
      });
    }
    const accrual = await backend.entries.create(
      first.id,
      simple(
        "2025-12-31",
        "12月分の通信費 (翌月払い)",
        "acct_communication",
        "acct_accrued_expense",
        5_500,
        0.5,
      ),
    );
    const prepaid = await backend.entries.create(
      first.id,
      simple(
        "2025-12-31",
        "1月分の家賃の前払い",
        "acct_prepaid_expense",
        "acct_rent",
        50_000,
        0.4,
      ),
    );
    for (const input of [
      simple(
        "2025-01-01",
        "複合機の購入",
        "acct_equipment",
        "acct_bank",
        150_000,
      ),
      simple("2025-03-10", "売上", "acct_bank", "acct_sales", 3_000_000),
      simple("2025-05-10", "仕入", "acct_purchases", "acct_bank", 900_000),
      simple("2025-08-01", "家賃", "acct_rent", "acct_bank", 600_000, 0.4),
      simple(
        "2025-09-01",
        "出張の仮払い",
        "acct_asset_仮払金",
        "acct_cash",
        30_000,
      ),
      simple(
        "2025-12-31",
        "期首商品",
        "acct_cost_of_sales_期首商品棚卸高",
        "acct_inventory_bs",
        80_000,
      ),
      simple(
        "2025-12-31",
        "期末商品",
        "acct_inventory_bs",
        "acct_cost_of_sales_期末商品棚卸高",
        120_000,
      ),
    ]) {
      await backend.entries.create(first.id, input);
    }
    year2025 = await closeWithTheProvisionalPayload(backend, first.id);

    await backend.fiscalPeriods.patch(first.id, {
      documentsReceivedCompleted: true,
    });
    const second = await backend.fiscalPeriods.createNext({
      sourceFiscalPeriodId: first.id,
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      carryBalances: true,
      reversalEntryIds: [accrual.id, prepaid.id],
      carryFixedAssets: true,
    });
    await backend.fiscalPeriods.start(second.id);
    const carried = await backend.fixedAssets.getAll(second.id);
    const carriedAsset = (name: string) => {
      const found = carried.find((asset) => asset.name === name);
      if (found == null) throw new Error(`${name} was not carried`);
      return found;
    };
    await backend.fixedAssets.patch(second.id, carriedAsset("営業車").id, {
      status: "sold",
      disposalDate: "2026-06-30",
      disposalPrice: 500_000,
      disposalProceedsTo: "bank",
    });
    await backend.fixedAssets.patch(second.id, carriedAsset("ノートPC").id, {
      status: "sold",
      disposalDate: "2026-03-31",
      disposalPrice: 40_000,
      disposalProceedsTo: "receivable",
    });
    await backend.fixedAssets.patch(second.id, carriedAsset("複合機").id, {
      status: "disposed",
      disposalDate: "2026-09-15",
      disposalPrice: null,
      disposalProceedsTo: null,
    });
    await backend.fixedAssets.create(second.id, {
      name: "デスクトップPC",
      acquisitionDate: "2026-07-10",
      acquisitionCost: 300_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    for (const input of [
      simple(
        "2026-01-20",
        "通信費の支払い",
        "acct_accrued_expense",
        "acct_bank",
        5_500,
      ),
      simple("2026-02-10", "売上", "acct_receivable", "acct_sales", 4_000_000),
      simple(
        "2026-03-10",
        "売掛金の回収",
        "acct_bank",
        "acct_receivable",
        3_800_000,
      ),
      simple("2026-04-10", "仕入", "acct_purchases", "acct_payable", 1_200_000),
      simple(
        "2026-04-15",
        "仕入値引",
        "acct_payable",
        "acct_cost_of_sales_仕入値引戻し高",
        30_000,
      ),
      simple(
        "2026-04-20",
        "ノートPCの代金の一部の受け取り",
        "acct_bank",
        "acct_accrued_revenue",
        30_000,
      ),
      simple(
        "2026-05-10",
        "買掛金の支払い",
        "acct_payable",
        "acct_bank",
        1_000_000,
      ),
      simple(
        "2026-05-20",
        "仮払いの精算",
        "acct_travel",
        "acct_asset_仮払金",
        30_000,
      ),
      simple(
        "2026-07-10",
        "デスクトップPCの購入",
        "acct_equipment",
        "acct_bank",
        300_000,
      ),
      simple("2026-08-01", "家賃", "acct_rent", "acct_bank", 550_000, 0.4),
      simple(
        "2026-08-05",
        "電気代",
        "acct_utilities",
        "acct_bank",
        123_457,
        0.335,
      ),
      simple(
        "2026-08-06",
        "電気代の返金",
        "acct_bank",
        "acct_utilities",
        3_333,
        0.335,
      ),
      simple(
        "2026-08-10",
        "貯蓄預金へ",
        "acct_asset_貯蓄預金",
        "acct_bank",
        200_000,
      ),
      simple(
        "2026-09-01",
        "生活費の引き出し",
        "acct_proprietor_withdrawal",
        "acct_bank",
        1_500_000,
      ),
      simple(
        "2026-09-02",
        "個人の財布から立替",
        "acct_supplies",
        "acct_proprietor_loan",
        20_000,
      ),
      simple(
        "2026-09-03",
        "取引先の立替",
        "acct_asset_立替金",
        "acct_cash",
        12_000,
      ),
      simple(
        "2026-10-01",
        "新聞",
        "acct_expense_新聞図書費",
        "acct_cash",
        12_000,
      ),
      simple(
        "2026-10-02",
        "手数料",
        "acct_expense_支払手数料",
        "acct_bank",
        8_800,
      ),
      simple(
        "2026-10-03",
        "専従者給与",
        "acct_expense_専従者給与",
        "acct_bank",
        960_000,
      ),
      simple(
        "2026-11-01",
        "借入金の返済",
        "acct_long_term_loan",
        "acct_bank",
        120_000,
      ),
      entry("2026-11-01", "利息", [
        line("debit", "acct_expense_支払利息", 9_000),
        line("credit", "acct_bank", 9_000),
      ]),
      entry("2026-11-20", "報酬 (源泉あり)", [
        line("debit", "acct_bank", 89_790),
        line("debit", "acct_proprietor_withdrawal", 10_210),
        line("credit", "acct_sales", 100_000),
      ]),
      simple(
        "2026-12-31",
        "貸倒引当金の戻入",
        "acct_allowance_bad_debt",
        "acct_revenue_貸倒引当金戻入",
        10_000,
      ),
      simple(
        "2026-12-31",
        "貸倒引当金の繰入",
        "acct_expense_貸倒引当金繰入",
        "acct_allowance_bad_debt",
        11_000,
      ),
      simple(
        "2026-12-31",
        "期首商品",
        "acct_cost_of_sales_期首商品棚卸高",
        "acct_inventory_bs",
        120_000,
      ),
      simple(
        "2026-12-31",
        "期末商品",
        "acct_inventory_bs",
        "acct_cost_of_sales_期末商品棚卸高",
        150_000,
      ),
      simple("2026-12-31", "雑収入", "acct_cash", "acct_misc_income", 5_000),
    ]) {
      await backend.entries.create(second.id, input);
    }
    year2026 = await closeWithTheProvisionalPayload(backend, second.id);
  });

  it("print the same journal, ledger and statements before and after the closing, apart from the 決算前 mark", () => {
    for (const closed of [year2025, year2026]) {
      for (const kind of REPORT_KINDS) {
        expect(closed.provisional[kind]).toMatch(PROVISIONAL_MARK_ELEMENT);
        expect(closed.final[kind]).not.toMatch(PROVISIONAL_MARK_ELEMENT);
        expect(withoutProvisionalMark(closed.provisional[kind])).toBe(
          closed.final[kind],
        );
      }
    }
  });

  it("total the months, the partners and the depreciation of the statement details to ①, ③ and ⑱ of the statements, and take ⑦ from ㊸", async () => {
    for (const closed of [year2025, year2026]) {
      const input = await loadFiscalPeriodReportInput(
        backend,
        closed.period,
        PREPARED_ON,
      );
      const { amounts } = fiscalPeriodFsAggregate(input);
      const details = fiscalPeriodStatementDetails(input);
      const months = details.monthly.months;

      expect(
        months.reduce((sum, month) => sum + month.sales, 0) +
          details.monthly.otherRevenue,
      ).toBe(amounts[1]);
      expect(details.monthly.salesTotal).toBe(amounts[1]);
      expect(months.reduce((sum, month) => sum + month.purchases, 0)).toBe(
        amounts[3],
      );
      expect(details.monthly.purchasesTotal).toBe(amounts[3]);
      expect(details.salesByPartner.total).toBe(amounts[1]);
      expect(details.purchasesByPartner.total).toBe(amounts[3]);
      expect(details.depreciationTotals.expenseAmount).toBe(amounts[18]);
      expect(details.incomeForTheBlueReturnDeduction).toBe(
        Math.max(0, amounts[43] ?? 0),
      );
      expect(months.map((month) => month.label)).toEqual(
        Array.from({ length: 12 }, (_, index) => `${index + 1}月`),
      );
    }
  });

  it("print the closing balance sheet of a year as the opening balance sheet of the next, with the owner's accounts folded into 元入金", () => {
    const closing2025 = balanceSheetColumnsOf(
      year2025.final.financialStatements,
    ).closing;
    const opening2026 = balanceSheetColumnsOf(
      year2026.final.financialStatements,
    ).opening;
    const CAPITAL_ROWS = [
      "asset:事業主貸",
      "liability:元入金",
      "liability:事業主借",
      "liability:青色申告特別控除前の所得金額",
    ];
    const withoutCapital = (columns: Map<string, number>) =>
      new Map([...columns].filter(([row]) => !CAPITAL_ROWS.includes(row)));
    const assetTotal = (columns: Map<string, number>) =>
      [...columns]
        .filter(([row]) => row.startsWith("asset:"))
        .reduce((total, [, amount]) => total + amount, 0);

    expect(withoutCapital(opening2026)).toEqual(withoutCapital(closing2025));
    expect(opening2026.has("asset:事業主貸")).toBe(false);
    expect(assetTotal(opening2026)).toBe(
      assetTotal(closing2025) - (closing2025.get("asset:事業主貸") ?? 0),
    );
  });

  it("bring the opening and the closing balance of every ledger to the balance sheet row it belongs to", async () => {
    for (const closed of [year2025, year2026]) {
      const ledger = await rowsOfTheLedger(backend, closed);
      const balanceSheet = balanceSheetColumnsOf(
        closed.final.financialStatements,
      );
      expect(ledger.opening).toEqual(balanceSheet.opening);
      expect(ledger.closing).toEqual(balanceSheet.closing);
    }
    const closing2025 = balanceSheetColumnsOf(
      year2025.final.financialStatements,
    ).closing;
    const closing2026 = balanceSheetColumnsOf(
      year2026.final.financialStatements,
    ).closing;
    expect(closing2025.get("asset:仮払金")).toBe(30_000);
    expect(closing2026.get("asset:仮払金")).toBeUndefined();
    expect(closing2026.get("asset:立替金")).toBe(12_000);
    expect(closing2026.get("asset:未収入金")).toBe(10_000);
    expect(closing2026.get("liability:貸倒引当金")).toBe(11_000);
    expect(closing2026.get("asset:その他の預金")).toBeGreaterThan(0);
    expect(
      ledgerAccountsOf(year2026.final.generalLedger)
        .filter((account) =>
          ["普通預金", "貯蓄預金", "その他の預金"].includes(account.title),
        )
        .map((account) => account.title),
    ).toEqual(["その他の預金", "普通預金", "貯蓄預金"]);
  });
});
