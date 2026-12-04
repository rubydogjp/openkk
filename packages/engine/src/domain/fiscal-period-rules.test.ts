import { describe, expect, it } from "vitest";

import { assertFiscalPeriodPatchMatchesPhase } from "./fiscal-period-rules.js";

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
