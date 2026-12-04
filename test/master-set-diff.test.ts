import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { diffMasterSets } from "../scripts/diff-master-sets.mjs";

const DIFF_SCRIPT = path.resolve(
  import.meta.dirname,
  "../scripts/diff-master-sets.mjs",
);

function account(id: string, name: string, accountType: string) {
  return {
    id,
    name,
    description: name,
    kana: "ｶﾅ",
    normalBalanceSide: accountType === "expense" ? "debit" : "credit",
    accountType,
    balanceSheetSection: accountType === "asset" ? "fixed_asset" : "none",
    sortOrder: 1,
  };
}

function smallVersion() {
  return {
    bookAccounts: [
      account("acct_cash", "現金", "asset"),
      account("acct_meeting", "会議費", "expense"),
      account("acct_software", "ソフトウエア", "asset"),
    ],
    taxCategories: [{ id: "tax_10", name: "課税 10%", rate: 1000 }],
    businessCategories: [{ id: "biz_none", name: "対象外" }],
    balanceSheetRows: [
      {
        asset: {
          kind: "account",
          label: "現金",
          accountIds: ["acct_cash", "acct_software"],
        },
        liability: { kind: "blank" },
      },
    ],
    profitAndLossRows: [{ row: 25, accountIds: ["acct_meeting"] }],
    depreciableFixedAssetAccounts: [
      { accountId: "acct_software", memorandumBookValue: 0 },
    ],
    straightLineDepreciationRates: [
      { usefulLife: 2, ratePerMille: 500 },
      { usefulLife: 3, ratePerMille: 334 },
    ],
    accountsCarriedIntoCapital: ["acct_capital"],
    accountsReversedAtOpening: [
      { accountId: "acct_accrued_expense", accrual: false },
    ],
  };
}

describe("diffMasterSets", () => {
  it("finds nothing between a version and itself", () => {
    expect(diffMasterSets(smallVersion(), smallVersion())).toEqual([]);
  });

  it("lists what a new version adds, removes and changes, from accounts to the rows of the statements, the depreciable accounts and the depreciation rates", () => {
    const newer = smallVersion();
    newer.bookAccounts = [
      { ...account("acct_cash", "現金", "asset"), kana: "ｹﾞﾝｷﾝ" },
      account("acct_software", "ソフトウエア", "asset"),
      account("acct_training", "研修費", "expense"),
      account("acct_building", "建物", "asset"),
    ];
    newer.taxCategories = [{ id: "tax_10", name: "課税 10%", rate: 1200 }];
    newer.balanceSheetRows = [
      {
        asset: { kind: "account", label: "現金", accountIds: ["acct_cash"] },
        liability: { kind: "blank" },
      },
    ];
    newer.profitAndLossRows = [{ row: 25, accountIds: ["acct_training"] }];
    newer.depreciableFixedAssetAccounts = [
      { accountId: "acct_software", memorandumBookValue: 1 },
      { accountId: "acct_building", memorandumBookValue: 1 },
    ];
    newer.straightLineDepreciationRates = [
      { usefulLife: 2, ratePerMille: 510 },
    ];

    expect(diffMasterSets(smallVersion(), newer)).toEqual([
      "科目を変えた: acct_cash 現金 (読み ｶﾅ → ｹﾞﾝｷﾝ)",
      "科目を足した: acct_training 研修費",
      "科目を足した: acct_building 建物",
      "科目を消した: acct_meeting 会議費",
      "税区分を変えた: tax_10 課税 10% (率 1000 → 1200)",
      "貸借対照表の 1 行目の資産を変えた: 「現金」 acct_cash, acct_software → 「現金」 acct_cash",
      "損益計算書の 25 行を変えた: acct_meeting → acct_training",
      "減価償却する科目の備忘価額を変えた: acct_software 0 円 → 1 円",
      "減価償却する科目を足した: acct_building (備忘価額 1 円)",
      "定額法の償却率を変えた: 耐用年数 2 年 500 → 510 (1,000 分の 1)",
      "定額法の償却率を変えた: 耐用年数 3 年 334 → なし (1,000 分の 1)",
    ]);
  });

  it("lists an account whose carryover the new version changes, adds or stops", () => {
    const newer = smallVersion();
    newer.accountsCarriedIntoCapital = [];
    newer.accountsReversedAtOpening = [
      { accountId: "acct_accrued_expense", accrual: true },
      { accountId: "acct_prepaid_expense", accrual: true },
    ];

    expect(diffMasterSets(smallVersion(), newer)).toEqual([
      "引き継ぎの扱いを変えた: acct_capital 元入金にまとめる → 行に集める",
      "引き継ぎの扱いを変えた: acct_accrued_expense 期首に再振替する → 期首に再振替する (経過勘定)",
      "引き継ぎの扱いを変えた: acct_prepaid_expense 行に集める → 期首に再振替する (経過勘定)",
    ]);
  });

  it("lists a depreciable account the new version no longer depreciates", () => {
    const newer = smallVersion();
    newer.depreciableFixedAssetAccounts = [];

    expect(diffMasterSets(smallVersion(), newer)).toEqual([
      "減価償却する科目から外した: acct_software",
    ]);
  });
});

describe("npm run diff-master-sets", () => {
  it("compares the two versions it is given, and refuses a single one instead of comparing others", () => {
    const run = (...ids: string[]) =>
      spawnSync(process.execPath, [DIFF_SCRIPT, ...ids], { encoding: "utf8" });

    expect(run("jp-2026", "jp-2026").stdout).toContain(
      "jp-2026 → jp-2026: 違いは 0 件",
    );
    const single = run("jp-2026");
    expect(single.status).not.toBe(0);
    expect(single.stderr).toContain("比べる版を 2 つ挙げるか");
  });
});
