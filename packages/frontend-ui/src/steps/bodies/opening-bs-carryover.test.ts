import { describe, expect, it } from "vitest";

import type { FiscalPeriod } from "@rubydogjp/openkk-driver";

import {
  canApplyCarryover,
  carryItemLabel,
  carryoverRefusal,
  defaultCarryItems,
  earlierFiscalPeriods,
  isDayBefore,
  reversalCandidatesMessage,
  differingFixedAssetsMessage,
} from "./opening-bs-carryover.js";

const TRANSFER_ONLY = { bs: false, transfer: true, fixed: false };

describe("reversal candidates of a carryover", () => {
  it("does not say there are no candidates while they are loading or failed to load", () => {
    expect(reversalCandidatesMessage({ kind: "loading" }, 0)).toBe(
      "候補の仕訳を読み込んでいます",
    );
    expect(reversalCandidatesMessage({ kind: "failed" }, 0)).toBe(
      "候補の仕訳を読み込めませんでした",
    );
    expect(reversalCandidatesMessage({ kind: "loaded", entries: [] }, 0)).toBe(
      "候補の仕訳はありません",
    );
  });

  it("does not let the reversal journals be overwritten before the candidates are loaded", () => {
    expect(canApplyCarryover(TRANSFER_ONLY, { kind: "loading" })).toBe(false);
    expect(canApplyCarryover(TRANSFER_ONLY, { kind: "failed" })).toBe(false);
    expect(
      canApplyCarryover(TRANSFER_ONLY, { kind: "loaded", entries: [] }),
    ).toBe(true);
    expect(
      canApplyCarryover(
        { bs: true, transfer: false, fixed: false },
        { kind: "loading" },
      ),
    ).toBe(true);
  });
});

function period(overrides: Partial<FiscalPeriod>): FiscalPeriod {
  return {
    id: "fp-2026",
    name: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    phase: "post_closing",
    documentsReceivedCompleted: true,
    archiveStatus: "active",
    ...overrides,
  } as FiscalPeriod;
}

const TARGET_2027 = period({
  id: "fp-2027",
  name: "2027年分",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  phase: "journalizing",
  documentsReceivedCompleted: false,
});

describe("carryover sources", () => {
  it("lists every period that ends before the target, the latest first, so a period not closed yet can be chosen and told about", () => {
    const year2025 = period({
      id: "fp-2025",
      name: "2025年分",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
    const year2026 = period({ phase: "journalizing" });

    expect(
      earlierFiscalPeriods(TARGET_2027, [year2025, TARGET_2027, year2026]).map(
        ({ id }) => id,
      ),
    ).toEqual(["fp-2026", "fp-2025"]);
  });

  it("tells why a chosen period cannot be carried over, and nothing when it can", () => {
    expect(carryoverRefusal(period({}), TARGET_2027)).toBeNull();
    expect(
      carryoverRefusal(period({ phase: "journalizing" }), TARGET_2027),
    ).toBe("「2026年分」はまだ本締めしていないので、引き継げません");
    expect(
      carryoverRefusal(
        period({ documentsReceivedCompleted: false }),
        TARGET_2027,
      ),
    ).toBe("「2026年分」は書類の受け取りが済んでいないので、引き継げません");
    expect(
      carryoverRefusal(
        period({
          name: "2025年分",
          startDate: "2025-01-01",
          endDate: "2025-12-31",
        }),
        TARGET_2027,
      ),
    ).toBe("「2025年分」はすぐ前の期間ではないので、引き継げません");
  });

  it("offers only the period that ends the day before the target starts", () => {
    expect(isDayBefore("2025-12-31", "2026-01-01")).toBe(true);
    expect(isDayBefore("2024-02-28", "2024-02-29")).toBe(true);
    expect(isDayBefore("2024-12-31", "2026-01-01")).toBe(false);
    expect(isDayBefore("2025-12-30", "2026-01-01")).toBe(false);
  });
});

describe("defaultCarryItems", () => {
  it("offers to carry fixed assets only when the period has none bought before it that would be removed", () => {
    expect(defaultCarryItems(0, true)).toEqual({
      bs: true,
      transfer: false,
      fixed: true,
    });
    expect(defaultCarryItems(1, true).fixed).toBe(false);
    expect(defaultCarryItems(null, true).fixed).toBe(false);
  });

  it("offers the reversals of the year before only while the period has none, so a carryover done again does not empty them by default", () => {
    expect(defaultCarryItems(0, false).transfer).toBe(true);
    expect(defaultCarryItems(0, true).transfer).toBe(false);
  });

  it("says on the item how many assets choosing it removes", () => {
    expect(carryItemLabel("fixed", 0)).toBe("固定資産データ");
    expect(carryItemLabel("fixed", null)).toBe("固定資産データ");
    expect(carryItemLabel("fixed", 2)).toBe(
      "固定資産データ (今の 2 件を消して入れ替える)",
    );
    expect(carryItemLabel("bs", 2)).toBe("期末のBS → 期首のBS");
  });
});

describe("differingFixedAssetsMessage", () => {
  it("names up to three differing assets and counts the rest", () => {
    expect(differingFixedAssetsMessage(["仕事用のパソコン"])).toBe(
      "内容が異なるものは上書きされます (仕事用のパソコン)。",
    );
    expect(
      differingFixedAssetsMessage(["机", "椅子", "棚", "車", "カメラ"]),
    ).toBe("内容が異なるものは上書きされます (机、椅子、棚 ほか 2 件)。");
  });

  it("still warns without names when the source could not be read", () => {
    expect(differingFixedAssetsMessage(null)).toBe(
      "内容が異なるものは上書きされます。",
    );
  });
});
