import { describe, expect, it, vi } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import type { FixedAsset } from "../assist/fixed-asset-data.js";
import {
  depreciableFixedAssetAccountsOf,
  memorandumBookValueOf,
  straightLineDepreciationRate,
} from "../assist/fixed-asset-depreciation.js";
import {
  buildFiscalPeriodReport,
  fiscalPeriodFsAggregate,
} from "../print/fiscal-period-reports.js";
import {
  balanceSheetLayoutOf,
  balanceSheetRowLabel,
} from "../shared/balance-sheet-layout.js";
import {
  accountNamesOfProfitAndLossRow,
  PROFIT_AND_LOSS_ROWS,
  profitAndLossLayoutOf,
  profitAndLossRowOf,
} from "../shared/profit-and-loss-layout.js";
import { masterSetNamesOf } from "./master-set-names.js";
import { builtInMasterSetOf } from "./master-set-lookup.js";
import { withClosingVirtualEntries } from "./virtual-entries.js";

vi.mock("./generated-master-data.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./generated-master-data.js")>();
  const first = actual.MASTER_SETS[0]!;
  const meetingRow = 25;
  const droppedAccountId = "acct_asset_その他の無形固定資産";
  const meeting = first.bookAccounts.find(
    (account) => account.id === "acct_expense_会議費",
  )!;
  const later = {
    ...first,
    id: "jp-2099",
    name: "2099年版",
    effectiveFrom: "2099-01-01",
    taxCategories: first.taxCategories.map((category) =>
      category.id === "tax_out_of_scope"
        ? { ...category, name: "不課税" }
        : category,
    ),
    balanceSheetRows: first.balanceSheetRows.map((row) =>
      row.asset.kind === "account" && row.asset.label === "現金"
        ? { ...row, asset: { ...row.asset, accountIds: ["acct_cash"] } }
        : row,
    ),
    profitAndLossRows: first.profitAndLossRows
      .filter(({ row }) => row !== meetingRow)
      .map((row) =>
        row.accountIds.includes("acct_misc_expense")
          ? {
              ...row,
              accountIds: [
                ...row.accountIds,
                "acct_expense_会議費",
                "acct_expense_会議費_2",
              ],
            }
          : row,
      ),
    bookAccounts: [
      ...first.bookAccounts.filter(
        (account) => account.id !== droppedAccountId,
      ),
      {
        id: "acct_asset_コンテンツ",
        name: "コンテンツ",
        description: "コンテンツ",
        kana: "ｺﾝﾃﾝﾂ",
        normalBalanceSide: "debit" as const,
        accountType: "asset" as const,
        balanceSheetSection: "fixed_asset" as const,
        sortOrder: first.bookAccounts.at(-1)!.sortOrder + 1,
      },
      {
        ...meeting,
        id: "acct_expense_会議費_2",
        sortOrder: first.bookAccounts.at(-1)!.sortOrder + 2,
      },
    ],
    depreciableFixedAssetAccounts: [
      ...first.depreciableFixedAssetAccounts.filter(
        (account) => account.accountId !== droppedAccountId,
      ),
      { accountId: "acct_asset_コンテンツ", memorandumBookValue: 0 },
    ],
    straightLineDepreciationRates: first.straightLineDepreciationRates.map(
      (rate) => (rate.usefulLife === 5 ? { ...rate, ratePerMille: 210 } : rate),
    ),
  };
  return { ...actual, MASTER_SETS: [first, later], LATEST_MASTER_SET: later };
});

const FIRST = "jp-2026";
const LATER = "jp-2099";

function period(masterSetId: string) {
  return {
    id: "fp-1",
    name: "2026年分",
    phase: "pre_closing" as const,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    masterSetId,
    opening: { balanceLines: [] },
  };
}

const MEETING = entryRecord({
  id: "meeting",
  date: "2026-05-01",
  debit: "会議費",
  debitType: "expense",
  debitAmount: "5,000",
  credit: "現金",
  creditType: "asset",
  creditAmount: "5,000",
});

const PRINTER: FixedAsset = {
  id: "fa-1",
  fiscalPeriodId: "fp-1",
  name: "プリンター",
  accountName: "工具器具備品",
  bookAccountId: "acct_equipment",
  status: "active",
  acquisitionDate: "2026-01-10",
  acquisitionCost: 120_000,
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
  currentBookValue: 120_000,
};

const accountNamesOf = (masterSetId: string) =>
  depreciableFixedAssetAccountsOf(masterSetId).map((account) => account.name);

describe("the version of accounts and categories of a period, when this app knows two", () => {
  it("reads a period of a version it does not know as one of the latest version, in every lookup by version", () => {
    const UNKNOWN = "jp-2999";

    expect([
      builtInMasterSetOf(FIRST).id,
      builtInMasterSetOf(LATER).id,
      builtInMasterSetOf(UNKNOWN).id,
    ]).toEqual([FIRST, LATER, LATER]);
    expect(masterSetNamesOf(UNKNOWN)).toBe(masterSetNamesOf(LATER));
    expect(balanceSheetLayoutOf(UNKNOWN)).toBe(balanceSheetLayoutOf(LATER));
    expect(profitAndLossLayoutOf(UNKNOWN)).toBe(profitAndLossLayoutOf(LATER));
    expect([
      straightLineDepreciationRate(FIRST, 5),
      straightLineDepreciationRate(UNKNOWN, 5),
    ]).toEqual([0.2, 0.21]);
    expect(accountNamesOf(UNKNOWN)).toEqual(accountNamesOf(LATER));
  });

  it("names the categories of the generated entries as the period's version does", () => {
    const depreciationOf = (masterSetId: string) =>
      withClosingVirtualEntries({
        fiscalPeriodId: "fp-1",
        masterSetId,
        phase: "pre_closing",
        periodStartDate: "2026-01-01",
        periodEndDate: "2026-12-31",
        entries: [],
        assets: [PRINTER],
        carryovers: [],
      }).flatMap((entry) => entry.lines.map((line) => line.taxCategoryName));

    expect(depreciationOf(FIRST)).toEqual(["対象外", "対象外"]);
    expect(depreciationOf(LATER)).toEqual(["不課税", "不課税"]);
  });

  it("gathers the accounts into the rows of the period's version on the statements", () => {
    const rowsOf = (masterSetId: string) => {
      const { amounts } = fiscalPeriodFsAggregate({
        fiscalPeriod: period(masterSetId),
        entries: [MEETING],
        assets: [],
        carryovers: [],
      });
      return [
        amounts[PROFIT_AND_LOSS_ROWS.lastNamedExpense],
        amounts[PROFIT_AND_LOSS_ROWS.miscellaneousExpense],
      ];
    };

    expect(rowsOf(FIRST)).toEqual([5_000, null]);
    expect(rowsOf(LATER)).toEqual([null, 5_000]);
    expect(
      accountNamesOfProfitAndLossRow(
        profitAndLossLayoutOf(LATER),
        PROFIT_AND_LOSS_ROWS.miscellaneousExpense,
      ),
    ).toEqual(["雑費", "会議費"]);
    expect([
      profitAndLossRowOf(profitAndLossLayoutOf(FIRST), "expense", "会議費"),
      profitAndLossRowOf(profitAndLossLayoutOf(LATER), "expense", "会議費"),
    ]).toEqual([
      PROFIT_AND_LOSS_ROWS.lastNamedExpense,
      PROFIT_AND_LOSS_ROWS.miscellaneousExpense,
    ]);
    expect([
      balanceSheetRowLabel(balanceSheetLayoutOf(FIRST), "asset", "小口現金"),
      balanceSheetRowLabel(balanceSheetLayoutOf(LATER), "asset", "小口現金"),
    ]).toEqual(["現金", null]);
  });

  it("offers the depreciable accounts of the period's version, and reads the remaining value of an account from the version that has it", () => {
    expect(accountNamesOf(FIRST)).not.toContain("コンテンツ");
    expect(accountNamesOf(LATER)).toContain("コンテンツ");
    expect(accountNamesOf(LATER)).not.toContain("その他の無形固定資産");
    expect([
      memorandumBookValueOf("acct_asset_コンテンツ"),
      memorandumBookValueOf("acct_asset_その他の無形固定資産"),
    ]).toEqual([0, 0]);
  });

  it("names the row of the form that is blank on the paper after the accounts the period's version gathers in it", () => {
    const labelOfRow = (html: string, row: number) =>
      new RegExp(
        `>${row}</span></div>\\s*<div[^>]*>\\s*<span[^>]*>([^<]*)</span>`,
      ).exec(html)?.[1] ?? null;
    const statementsOf = (masterSetId: string) =>
      buildFiscalPeriodReport(
        "financialStatements",
        {
          fiscalPeriod: period(masterSetId),
          entries: [MEETING],
          assets: [],
          carryovers: [],
        },
        new Date(2027, 0, 31),
      );

    expect(labelOfRow(statementsOf(FIRST), 25)).toBe("会議費");
    expect(labelOfRow(statementsOf(LATER), 25)).toBe("");
    expect(labelOfRow(statementsOf(LATER), 9)).toBe("荷造運賃");
  });
});
