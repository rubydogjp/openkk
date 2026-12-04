import { describe, expect, it } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import { unknownCategoryValues } from "./unknown-categories.js";

const MASTER = {
  taxCategories: [{ id: "tax_10" }, { id: "tax_out_of_scope" }],
  businessCategories: [{ id: "biz_none" }],
};

const withTax = (id: string, taxCategoryId: string) =>
  entryRecord({
    id,
    debitTaxCategoryId: taxCategoryId,
    creditTaxCategoryId: taxCategoryId,
  });

describe("unknownCategoryValues", () => {
  it("lists each custom value once, leaving out the categories of the list", () => {
    expect(
      unknownCategoryValues(
        [
          withTax("a", "課税8%"),
          withTax("b", "課税8%"),
          withTax("c", "tax_10"),
        ],
        [],
        MASTER,
      ).tax,
    ).toEqual(["課税8%"]);
  });

  it("does not ask about a custom value the period already holds", () => {
    expect(
      unknownCategoryValues(
        [withTax("a", "課税8%")],
        [withTax("stored", "課税8%")],
        MASTER,
      ).tax,
    ).toEqual([]);
  });
});
