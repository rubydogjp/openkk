import { describe, expect, it } from "vitest";

import { virtualEntryNote, virtualEntryTitle } from "./virtual-entry-text.js";

const FIXED_ASSET = {
  id: "fixed-asset-a",
  kind: "fixed_asset" as const,
  sourceId: "a",
  label: "固定資産",
  assistHref: "/assist/fixed-assets?asset=a",
};
const REVERSAL = {
  id: "opening-carryover-r",
  kind: "opening_carryover" as const,
  sourceId: "r",
  label: "再振替",
  assistHref: null,
};
const BUSINESS_SHARE = {
  id: "business-rate-transfer",
  kind: "business_rate_transfer" as const,
  sourceId: "business-rate-transfer",
  label: "家事按分",
  assistHref: null,
};

describe("virtual entry texts", () => {
  it("names the assist screen only for the rows made from one", () => {
    expect(virtualEntryTitle(FIXED_ASSET)).toBe("補助 / 固定資産");
    expect(virtualEntryTitle(REVERSAL)).toBe("再振替");
    expect(virtualEntryTitle(BUSINESS_SHARE)).toBe("家事按分");
  });

  it("tells where each row comes from", () => {
    expect(virtualEntryNote(FIXED_ASSET)).toContain("補助の画面に入れた内容");
    expect(virtualEntryNote(REVERSAL)).toContain(
      "前の期間から引き継いだ再振替",
    );
    expect(virtualEntryNote(BUSINESS_SHARE)).toContain("各仕訳の事業割合");
  });
});
