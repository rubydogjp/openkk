import { writeFileSync } from "node:fs";
import { join } from "node:path";

const PERIOD_ID = "fp-2026";
const OUT_OF_SCOPE = { id: "tax_out_of_scope", name: "対象外" };
const TAXABLE_10 = { id: "tax_10", name: "課税 10%" };
const NO_BUSINESS = { id: "biz_none", name: "対象外" };
const SERVICES = { id: "biz_5", name: "第5種（サービス業等）" };
const ACCOUNTS = {
  普通預金: { id: "acct_bank", type: "asset" },
  売上: { id: "acct_sales", type: "revenue" },
  消耗品費: { id: "acct_supplies", type: "expense" },
  荷造運賃: { id: "acct_expense_荷造運賃", type: "expense" },
  通信費: { id: "acct_communication", type: "expense" },
  現金: { id: "acct_cash", type: "asset" },
  事業主借: { id: "acct_proprietor_loan", type: "equity" },
};

function line(side, accountName, amount, values) {
  const account = ACCOUNTS[accountName];
  return {
    id: null,
    side,
    accountName,
    accountType: account.type,
    amount: String(amount),
    bookAccountId: account.id,
    partnerName: values.partner,
    taxCategoryId: values.tax.id,
    taxCategoryName: values.tax.name,
    businessCategoryId: values.business.id,
    businessCategoryName: values.business.name,
  };
}

function entry(id, date, description, businessRate, localId, lines) {
  return {
    id,
    fiscalPeriodId: PERIOD_ID,
    date,
    weekday: "",
    description,
    businessRate,
    localId,
    lines,
  };
}

const plain = { partner: "", tax: OUT_OF_SCOPE, business: NO_BUSINESS };
const sale = { partner: "サンプル商店", tax: TAXABLE_10, business: SERVICES };
const formulaLike = { ...plain, partner: "+81 取引先" };

export const JOURNAL_EXPORT_RECORDS = [
  entry("e1", "2026-03-10", "制作の売上 (3 月分)", 1, "csv-1", [
    line("debit", "普通預金", 330000, sale),
    line("credit", "売上", 330000, sale),
  ]),
  entry("e2", "2026-04-02", "機材と配送をまとめて支払い", 0.8, null, [
    line("debit", "消耗品費", 44000, plain),
    line("debit", "荷造運賃", 6000, plain),
    line("credit", "普通預金", 50000, plain),
  ]),
  entry("e3", "2026-05-01", '=SUM(A1) "引用", 改行\nあり', 0.005, "csv-3", [
    line("debit", "通信費", 1000, formulaLike),
    line("credit", "現金", 1000, formulaLike),
  ]),
  entry("e4", "2026-06-01", "個人の財布から", 1, "csv-4", [
    line("debit", "現金", 30000, plain),
    line("credit", "事業主借", 30000, plain),
  ]),
];

export function writeJournalExports(releaseExports, outputDir) {
  writeFileSync(
    join(outputDir, "journal-export.csv"),
    releaseExports.exportEntriesAsCsv(JOURNAL_EXPORT_RECORDS),
  );
  writeFileSync(
    join(outputDir, "journal-export.json"),
    releaseExports.exportEntriesAsJson(JOURNAL_EXPORT_RECORDS),
  );
}

const FIRST_VERSION_ACCOUNT_TYPES = { 事業主借: "liability" };
const FIRST_VERSION_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const FIRST_VERSION_AMOUNT = new Intl.NumberFormat("ja-JP");

function firstVersionRecord(record) {
  const lines = record.lines.map((line) => ({
    side: line.side,
    accountName: line.accountName,
    accountType:
      FIRST_VERSION_ACCOUNT_TYPES[line.accountName] ?? line.accountType,
    amount: FIRST_VERSION_AMOUNT.format(Math.abs(Number(line.amount))),
    bookAccountId: line.bookAccountId,
  }));
  const debitLine = lines.find((line) => line.side === "debit") ?? null;
  const creditLine = lines.find((line) => line.side === "credit") ?? null;
  const [first, second] = record.lines;
  return {
    id: record.id,
    fiscalPeriodId: record.fiscalPeriodId,
    date: record.date,
    weekday:
      FIRST_VERSION_WEEKDAYS[new Date(`${record.date}T00:00:00`).getDay()],
    lines,
    debit: debitLine?.accountName ?? "",
    debitType: debitLine?.accountType ?? "asset",
    debitAmount: debitLine?.amount ?? "0",
    credit: creditLine?.accountName ?? "",
    creditType: creditLine?.accountType ?? "liability",
    creditAmount: creditLine?.amount ?? "0",
    description: record.description,
    partner: first?.partnerName ?? second?.partnerName ?? "",
    businessRate: String(Math.round(record.businessRate * 100)),
    taxCategory: first?.taxCategoryName ?? "対象外",
    businessCategory: first?.businessCategoryName ?? "対象外",
    localId: record.localId ?? undefined,
  };
}

export const FIRST_VERSION_JOURNAL_EXPORT_RECORDS =
  JOURNAL_EXPORT_RECORDS.map(firstVersionRecord);

export function writeFirstVersionJournalExports(releaseExports, outputDir) {
  writeFileSync(
    join(outputDir, "journal-export.csv"),
    releaseExports.exportEntriesAsCsv(FIRST_VERSION_JOURNAL_EXPORT_RECORDS),
  );
  writeFileSync(
    join(outputDir, "journal-export.json"),
    releaseExports.exportEntriesAsJson(FIRST_VERSION_JOURNAL_EXPORT_RECORDS),
  );
}
