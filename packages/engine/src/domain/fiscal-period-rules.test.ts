import { describe, expect, it } from "vitest";

import {
  assertFiscalPeriodPatchMatchesPhase,
  assertFiscalPeriodStartKeepsItsOpening,
  findOverlappingActiveFiscalPeriod,
  FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
} from "./fiscal-period-rules.js";

describe("assertFiscalPeriodPatchMatchesPhase", () => {
  it("refuses a key it does not know as malformed input, whatever the phase", () => {
    for (const phase of [
      "pre_opening",
      "journalizing",
      "pre_closing",
      "post_closing",
    ] as const) {
      for (const key of ["foo", "phase", "id", "archivedAt"]) {
        expect(() =>
          assertFiscalPeriodPatchMatchesPhase(
            { id: "fp-1", phase },
            { [key]: "x" },
          ),
        ).toThrow(
          expect.objectContaining({
            statusCode: 400,
            messageForDeveloper: `Fiscal period patch has an unknown key: ${key}`,
          }),
        );
      }
    }
  });

  it("still refuses a known key that the phase locks as a conflict", () => {
    expect(() =>
      assertFiscalPeriodPatchMatchesPhase(
        { id: "fp-1", phase: "journalizing" },
        { name: "2026年分" },
      ),
    ).toThrow(expect.objectContaining({ statusCode: 409 }));
  });

  it("tells why a locked key cannot change in each phase", () => {
    const messageOf = (
      phase: "pre_opening" | "journalizing" | "pre_closing",
      changes: Record<string, unknown>,
    ) => {
      try {
        assertFiscalPeriodPatchMatchesPhase({ id: "fp-1", phase }, changes);
      } catch (error) {
        return (error as { messageForUser: string }).messageForUser;
      }
      return null;
    };

    expect(messageOf("pre_opening", { documentsReceivedCompleted: true })).toBe(
      "書類の受け取りは本締めのあとに記録してください",
    );
    expect(
      messageOf("journalizing", { documentsReceivedCompleted: true }),
    ).toBe("書類の受け取りは本締めのあとに記録してください");
    expect(messageOf("journalizing", { startDate: "2026-02-01" })).toBe(
      "開始後は会計期間の設定を変更できません",
    );
    expect(messageOf("pre_closing", { openingBalancesCompleted: true })).toBe(
      "仮締め中の会計期間は変更できません",
    );
  });
});

describe("assertFiscalPeriodStartKeepsItsOpening", () => {
  const period = (amounts: number[]) => ({
    id: "fp-1",
    startDate: "2027-01-01",
    opening: { balanceLines: amounts.map((amount) => ({ amount })) },
  });

  it("refuses a new start while opening balances or an asset bought before the start hold values of the stored start", () => {
    for (const [held, fixedAssets] of [
      [period([100_000, 100_000]), []],
      [period([]), [{ openingBookValue: 90_000 }]],
    ] as const) {
      expect(() =>
        assertFiscalPeriodStartKeepsItsOpening(held, "2027-02-01", fixedAssets),
      ).toThrow(
        expect.objectContaining({
          statusCode: 409,
          messageForUser: FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
        }),
      );
    }
  });

  it("lets the start move when it stays, or when the opening is empty or all 0 and every asset was bought in the period", () => {
    expect(() =>
      assertFiscalPeriodStartKeepsItsOpening(period([100_000]), "2027-01-01", [
        { openingBookValue: 90_000 },
      ]),
    ).not.toThrow();
    expect(() =>
      assertFiscalPeriodStartKeepsItsOpening(period([0, 0]), "2027-02-01", [
        { openingBookValue: null },
      ]),
    ).not.toThrow();
  });
});

describe("findOverlappingActiveFiscalPeriod", () => {
  it("counts periods that share only one day, at either end, as overlapping, and the next day as apart", () => {
    const other = {
      id: "fp-other",
      archiveStatus: "active" as const,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    };

    expect(
      findOverlappingActiveFiscalPeriod(
        { startDate: "2025-01-02", endDate: "2026-01-01" },
        [other],
      ),
    ).toBe(other);
    expect(
      findOverlappingActiveFiscalPeriod(
        { startDate: "2026-12-31", endDate: "2027-12-30" },
        [other],
      ),
    ).toBe(other);
    expect(
      findOverlappingActiveFiscalPeriod(
        { startDate: "2027-01-01", endDate: "2027-12-31" },
        [other],
      ),
    ).toBeNull();
  });
});
