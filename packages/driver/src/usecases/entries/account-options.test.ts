import { describe, expect, it } from "vitest";

import {
  accountMatchesQuery,
  buildEntryMasterAccountOptions,
} from "./account-options.js";
import { MASTER_SETS } from "../../domain/entries/generated-master-data.js";
import type { MasterBookAccountApiRecord } from "../../ports/index.js";

describe("buildEntryMasterAccountOptions", () => {
  it("labels same-name accounts with their balance-sheet section", () => {
    const options = buildEntryMasterAccountOptions([
      account({
        id: "allowance-current",
        balanceSheetSection: "current_asset",
      }),
      account({ id: "allowance-fixed", balanceSheetSection: "fixed_asset" }),
    ]);

    expect(options.map((option) => option.selectionLabel)).toEqual([
      "貸倒引当金（流動資産）",
      "貸倒引当金（固定資産）",
    ]);
  });

  it("does not add redundant section text to a unique account", () => {
    const [option] = buildEntryMasterAccountOptions([
      account({
        id: "cash",
        name: "現金",
        balanceSheetSection: "current_asset",
      }),
    ]);

    expect(option?.selectionLabel).toBe("現金");
  });

  it("falls back to ids when duplicate names have no distinct section", () => {
    const options = buildEntryMasterAccountOptions([
      account({
        id: "fee-primary",
        name: "手数料",
        accountType: "expense",
        balanceSheetSection: "none",
      }),
      account({
        id: "fee-secondary",
        name: "手数料",
        accountType: "expense",
        balanceSheetSection: "none",
      }),
    ]);

    expect(options.map((option) => option.selectionLabel)).toEqual([
      "手数料（fee-primary）",
      "手数料（fee-secondary）",
    ]);
  });
});

describe("accountMatchesQuery", () => {
  const [bank, cash, pettyCash] = buildEntryMasterAccountOptions([
    account({ id: "acct_bank", name: "普通預金", kana: "ﾌﾂｳﾖｷ" }),
    account({ id: "acct_cash", name: "現金", kana: "ｹﾞﾝｷﾝ" }),
    account({ id: "acct_petty_cash", name: "小口現金", kana: "ｺｸﾞﾁｹ" }),
  ]);

  it("keeps the reading in one form whatever kana it was written in", () => {
    expect(bank?.searchKana).toBe("フツウヨキ");
    expect(cash?.searchKana).toBe("ゲンキン");
  });

  it("finds an account by its name or by the start of its reading in hiragana or katakana", () => {
    for (const query of [
      "普通",
      "預金",
      "ふつう",
      "フツウ",
      "ﾌﾂｳ",
      " ふつうよき ",
    ]) {
      expect([query, accountMatchesQuery(bank!, query)]).toEqual([query, true]);
    }
    expect(accountMatchesQuery(cash!, "げんきん")).toBe(true);
    expect(accountMatchesQuery(cash!, "ふつう")).toBe(false);
    expect(accountMatchesQuery(bank!, "よきん")).toBe(false);
  });

  it("finds an account when the whole reading is typed past the short search key", () => {
    expect(accountMatchesQuery(bank!, "ふつうよきん")).toBe(true);
    expect(accountMatchesQuery(cash!, "げんきんすいとう")).toBe(true);
  });

  it("finds an account whose search key was cut before a voiced sound mark, and reads a reading with or without the marks alike", () => {
    expect(accountMatchesQuery(pettyCash!, "こぐちげんきん")).toBe(true);
    expect(accountMatchesQuery(pettyCash!, "コグチゲ")).toBe(true);
    expect(accountMatchesQuery(cash!, "けんきん")).toBe(true);
    expect(accountMatchesQuery(pettyCash!, "こくりつ")).toBe(false);
  });

  it("finds the expenses of every master set whose names start with another word by the start of their names", () => {
    for (const masterSet of MASTER_SETS) {
      const expense = (name: string) =>
        buildEntryMasterAccountOptions(
          masterSet.bookAccounts.map((stored) => account(stored)),
        ).find(
          (option) => option.name === name && option.accountType === "expense",
        )!;
      expect([
        masterSet.id,
        accountMatchesQuery(expense("荷造運賃"), "にづくり"),
        accountMatchesQuery(expense("接待交際費"), "せったい"),
      ]).toEqual([masterSet.id, true, true]);
    }
  });

  it("lists every account for an empty query and none for a reading it does not have", () => {
    expect(accountMatchesQuery(bank!, "  ")).toBe(true);
    expect(
      accountMatchesQuery(
        buildEntryMasterAccountOptions([account({ kana: "" })])[0]!,
        "かしだおれ",
      ),
    ).toBe(false);
  });
});

function account(
  overrides: Partial<MasterBookAccountApiRecord>,
): MasterBookAccountApiRecord {
  const base: MasterBookAccountApiRecord = {
    id: "allowance",
    name: "貸倒引当金",
    description: "",
    kana: "",
    normalBalanceSide: "credit",
    accountType: "asset",
    balanceSheetSection: "current_asset",
    sortOrder: 1,
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
  };
  return Object.assign(base, overrides);
}
