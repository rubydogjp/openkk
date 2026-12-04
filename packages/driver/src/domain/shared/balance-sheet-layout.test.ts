import { describe, expect, it } from "vitest";

import { MASTER_SETS } from "../entries/generated-master-data.js";
import {
  balanceAccountLabel,
  balanceSheetLayoutOf,
  balanceSheetRowLabel,
  balanceSheetSlots,
} from "./balance-sheet-layout.js";

const LAYOUT = balanceSheetLayoutOf("jp-2026");

describe("balanceSheetLayoutOf", () => {
  it("gathers the accounts of entries into the rows of the 2026 form", () => {
    const rowOf = (side: "asset" | "liability", names: string[]) =>
      names.map((name) => balanceSheetRowLabel(LAYOUT, side, name));

    expect(rowOf("asset", ["現金", "小口現金"])).toEqual(["現金", "現金"]);
    expect(
      rowOf("asset", ["普通預金", "貯蓄預金", "納税準備預金", "その他の預金"]),
    ).toEqual(["その他の預金", "その他の預金", "その他の預金", "その他の預金"]);
    expect(rowOf("asset", ["定期預金", "定期積金"])).toEqual([
      "定期預金",
      "定期預金",
    ]);
    expect(rowOf("asset", ["商品", "製品", "原材料", "貯蔵品"])).toEqual([
      "棚卸資産",
      "棚卸資産",
      "棚卸資産",
      "棚卸資産",
    ]);
    expect(rowOf("asset", ["前払費用", "前渡金"])).toEqual([
      "前払金",
      "前払金",
    ]);
    expect(rowOf("liability", ["短期借入金", "長期借入金"])).toEqual([
      "借入金",
      "借入金",
    ]);
    expect(rowOf("asset", ["ソフトウエア", "未収入金", "借入金"])).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("names every row after an account of its own master set", () => {
    for (const masterSet of MASTER_SETS) {
      const layout = balanceSheetLayoutOf(masterSet.id);
      for (const side of ["asset", "liability"] as const) {
        for (const slot of balanceSheetSlots(layout, side)) {
          if (slot.kind !== "account") continue;
          expect(layout.balanceAccountNames.has(slot.label)).toBe(true);
        }
      }
    }
  });
});

describe("balanceAccountLabel", () => {
  it("marks a name outside the master set as a custom one, once", () => {
    expect(balanceAccountLabel(LAYOUT, "普通預金")).toBe("普通預金");
    expect(balanceAccountLabel(LAYOUT, "敷金")).toBe("カスタム値(敷金)");
    expect(balanceAccountLabel(LAYOUT, "カスタム値(acct_x)")).toBe(
      "カスタム値(acct_x)",
    );
    expect(balanceAccountLabel(LAYOUT, "売上")).toBe("カスタム値(売上)");
  });
});
