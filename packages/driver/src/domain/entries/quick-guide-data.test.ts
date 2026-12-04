import { describe, expect, it } from "vitest";

import { DEFAULT_BOOK_ACCOUNTS } from "./generated-master-data.js";
import {
  guideOptions,
  guideTitle,
  resolveGuideBookAccount,
  type QuickGuidePage,
} from "./quick-guide-data.js";

describe("quick guide data", () => {
  it("offers the withheld income tax as a second debit on 事業主貸 for a payment received after withholding", () => {
    const templateOf = (page: QuickGuidePage, title: string) =>
      guideOptions(page).find((option) => option.title === title)?.template ??
      null;
    expect(
      templateOf("receivableCollection", "源泉徴収されて振り込まれた"),
    ).toMatchObject({
      debitAccountName: "普通預金",
      creditAccountName: "売掛金",
      withheldTaxAccountName: "事業主貸",
    });
    expect(templateOf("salesAccrual", "即日入金 (源泉徴収あり)")).toMatchObject(
      {
        debitAccountName: "普通預金",
        creditAccountName: "売上",
        withheldTaxAccountName: "事業主貸",
      },
    );
    expect(
      templateOf("receivableCollection", "口座振り込み")
        ?.withheldTaxAccountName,
    ).toBeNull();
  });

  it("keeps personal taxes and the owner's own welfare out of the expenses, and sales on credit on 売掛金", () => {
    const templateOf = (page: QuickGuidePage, title: string) =>
      guideOptions(page).find((option) => option.title === title)?.template ??
      null;
    for (const page of ["expensePayable", "expenseImmediateCash"] as const) {
      expect(
        templateOf(page, "所得税・住民税・国民健康保険")?.debitAccountName,
      ).toBe("事業主貸");
      expect(templateOf(page, "事業の税金・証明書")?.debitAccountName).toBe(
        "租税公課",
      );
      expect(templateOf(page, "従業員の福利厚生")?.debitAccountName).toBe(
        "福利厚生費",
      );
    }
    expect(
      templateOf("expenseOwnerBorrow", "所得税・住民税・国民健康保険"),
    ).toBeNull();
    expect(
      guideOptions("otherSales").some(
        (option) => option.template?.debitAccountName === "未収入金",
      ),
    ).toBe(false);
  });

  it("does not expose unresolved fallback text", () => {
    const pages = collectReachablePages();

    for (const page of pages) {
      expect(guideTitle(page)).not.toContain("未対応");
      expect(
        guideOptions(page).some((option) => option.title.includes("未対応")),
      ).toBe(false);
    }
  });

  it("uses account names that resolve to default master data", () => {
    for (const page of collectReachablePages()) {
      for (const option of guideOptions(page)) {
        if (option.template == null) continue;

        expect(
          resolveAccountName(option.template.debitAccountName),
        ).toBeTruthy();
        expect(
          resolveAccountName(option.template.creditAccountName),
        ).toBeTruthy();
      }
    }
  });

  it("shows the debits and the credit of a template in that order", () => {
    for (const page of collectReachablePages()) {
      for (const option of guideOptions(page)) {
        if (option.template == null || option.subtitle == null) continue;

        const debits = [
          option.template.debitAccountName,
          ...(option.template.withheldTaxAccountName == null
            ? []
            : [option.template.withheldTaxAccountName]),
        ];
        expect(option.subtitle).toBe(
          `${debits.join("・")} | ${option.template.creditAccountName}`,
        );
      }
    }
  });

  it("names the option for putting own money into the business account after what it does", () => {
    expect(guideOptions("ownerDeposit").map((option) => option.title)).toEqual([
      "プライベート資金を入金した",
    ]);
  });

  it("resolves duplicated expense names to the 販管費 account, not 製造原価", () => {
    const expenseNames = [
      "保険料",
      "消耗品費",
      "通信費",
      "水道光熱費",
      "旅費交通費",
      "租税公課",
      "福利厚生費",
      "雑費",
    ];
    for (const name of expenseNames) {
      const resolved = resolveGuideBookAccount(name, DEFAULT_BOOK_ACCOUNTS);
      expect(resolved?.name).toBe(name);
      expect(resolved?.accountType).toBe("expense");
    }
  });
});

function collectReachablePages(): QuickGuidePage[] {
  const seen = new Set<QuickGuidePage>();
  const queue: QuickGuidePage[] = ["top"];
  while (queue.length > 0) {
    const page = queue.shift()!;
    if (seen.has(page)) continue;
    seen.add(page);
    for (const option of guideOptions(page)) {
      if (option.nextPage != null) queue.push(option.nextPage);
    }
  }
  return [...seen];
}

function resolveAccountName(name: string) {
  return resolveGuideBookAccount(name, DEFAULT_BOOK_ACCOUNTS);
}
