import { describe, expect, it } from "vitest";

import {
  accountNamesOfProfitAndLossRow,
  profitAndLossLayoutOf,
  profitAndLossRowOf,
} from "./profit-and-loss-layout.js";

describe("profitAndLossLayoutOf", () => {
  it("reads the rows of the form that gather accounts from the version of accounts, by the names it gives them", () => {
    const layout = profitAndLossLayoutOf("jp-2026");

    expect(
      layout.rows.map(({ row, accountType, accountNames }) => [
        row,
        accountType,
        accountNames,
      ]),
    ).toEqual([
      [
        1,
        "revenue",
        ["売上", "非課税売上高", "売上値引戻り高", "売上割戻し高"],
      ],
      [2, "cost_of_sales", ["期首商品棚卸高", "期首製品棚卸高"]],
      [5, "cost_of_sales", ["期末商品棚卸高", "期末製品棚卸高"]],
      [8, "expense", ["租税公課"]],
      [9, "expense", ["荷造運賃"]],
      [10, "expense", ["水道光熱費"]],
      [11, "expense", ["旅費交通費"]],
      [12, "expense", ["通信費"]],
      [13, "expense", ["広告宣伝費"]],
      [14, "expense", ["接待交際費"]],
      [15, "expense", ["保険料"]],
      [16, "expense", ["修繕費"]],
      [17, "expense", ["消耗品費"]],
      [18, "expense", ["減価償却費"]],
      [19, "expense", ["福利厚生費"]],
      [20, "expense", ["給与手当", "賞与", "雑給"]],
      [21, "expense", ["外注費"]],
      [22, "expense", ["支払利息"]],
      [23, "expense", ["地代家賃"]],
      [24, "expense", ["貸倒損失"]],
      [25, "expense", ["会議費"]],
      [31, "expense", ["雑費"]],
      [34, "revenue", ["貸倒引当金戻入"]],
      [38, "expense", ["専従者給与"]],
      [39, "expense", ["貸倒引当金繰入"]],
    ]);
  });

  it("finds the row of an account only among the rows of its type, and none for an account the rows leave out", () => {
    const layout = profitAndLossLayoutOf("jp-2026");

    expect([
      profitAndLossRowOf(layout, "expense", "雑費"),
      profitAndLossRowOf(layout, "cost_of_sales", "雑費"),
      profitAndLossRowOf(layout, "expense", "新聞図書費"),
      accountNamesOfProfitAndLossRow(layout, 3),
      profitAndLossRowOf(layout, "expense", "賞与"),
      profitAndLossRowOf(layout, "cost_of_sales", "賞与"),
    ]).toEqual([31, null, null, [], 20, null]);
  });
});
