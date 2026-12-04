import { describe, expect, it } from "vitest";

import { masterSetNamesOf } from "./master-set-names.js";

describe("masterSetNamesOf", () => {
  it("names the accounts and categories the generated entries write as the period's version of accounts names them", () => {
    const names = masterSetNamesOf("jp-2026");

    expect([
      names.account("acct_bank"),
      names.account("acct_proprietor_loan"),
      names.taxCategoryName("tax_10"),
      names.businessCategoryName("biz_none"),
    ]).toEqual([
      {
        accountName: "普通預金",
        accountType: "asset",
        bookAccountId: "acct_bank",
      },
      {
        accountName: "事業主借",
        accountType: "equity",
        bookAccountId: "acct_proprietor_loan",
      },
      "課税 10%",
      "対象外",
    ]);
  });

  it("refuses an id no version has, as the generated entries write only the ids every version holds", () => {
    const names = masterSetNamesOf("jp-2026");

    expect(() => names.account("acct_unknown")).toThrow(/acct_unknown/);
    expect(() => names.taxCategoryName("tax_unknown")).toThrow(/tax_unknown/);
    expect(() => names.businessCategoryName("biz_unknown")).toThrow(
      /biz_unknown/,
    );
  });
});
