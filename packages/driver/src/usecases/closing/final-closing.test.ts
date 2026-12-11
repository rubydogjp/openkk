import { describe, expect, it } from "vitest";

import type { FixedAsset } from "../../domain/index.js";
import { buildFinalClosingPayload } from "./final-closing.js";

const SOLD_LAND: FixedAsset = {
  id: "fa-land",
  fiscalPeriodId: "fp-2025",
  name: "店舗の土地",
  accountName: "土地",
  bookAccountId: "acct_land",
  status: "sold",
  acquisitionDate: "2020-04-01",
  acquisitionCost: 5_000_000,
  acquisitionPaidFrom: null,
  usefulLife: 1,
  depreciationRate: 1,
  openingBookValue: 5_000_000,
  businessRate: 1,
  disposalDate: "2025-09-30",
  disposalPrice: 6_000_000,
  disposalProceedsTo: null,
  depreciationStartLabel: "",
  remainingDepreciationLabel: "",
  depreciationProgress: 0,
  currentBookValue: 5_000_000,
};

describe("buildFinalClosingPayload", () => {
  it("refuses to close while a sale or disposal recorded on a fixed asset outside the ledger would go unbooked", () => {
    expect(() =>
      buildFinalClosingPayload(
        {
          fiscalPeriod: {
            id: "fp-2025",
            name: "2025年分",
            phase: "pre_closing",
            startDate: "2025-01-01",
            endDate: "2025-12-31",
            masterSetId: "jp-2026",
            opening: { balanceLines: [] },
          },
          entries: [],
          assets: [SOLD_LAND],
          carryovers: [],
        },
        {
          accounts: [],
          otherAccounts: [],
          taxCategories: [],
          businessCategories: [],
        },
      ),
    ).toThrow(
      expect.objectContaining({
        messageForUser:
          "「店舗の土地」の売却は本締めで仕訳になりません。仕訳で入れてから資産を消してください。",
      }),
    );
  });
});
