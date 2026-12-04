import { describe, expect, it } from "vitest";

import { unknownCategoryMessages } from "./unknown-category-messages.js";

describe("unknownCategoryMessages", () => {
  it("asks once for the tax and once for the business categories it does not know", () => {
    expect(
      unknownCategoryMessages({ tax: ["課税8%"], business: ["第7種"] }),
    ).toEqual([
      "未知の税区分があります。カスタム値(課税8%)として取り込みますか？",
      "未知の事業区分があります。カスタム値(第7種)として取り込みますか？",
    ]);
  });

  it("names up to three values and counts the rest, and says nothing when all are known", () => {
    expect(
      unknownCategoryMessages({ tax: ["a", "b", "c", "d"], business: [] }),
    ).toEqual([
      "未知の税区分があります。カスタム値(a、b、c ほか 1 件)として取り込みますか？",
    ]);
    expect(unknownCategoryMessages({ tax: [], business: [] })).toEqual([]);
  });
});
