import { describe, expect, it } from "vitest";

import { LEGACY_OPENING_CAPITAL_CASES } from "../../../test-support/legacy/legacy-opening-capital-cases.js";
import { withLegacyBalancingCapital } from "./legacy-opening-capital.js";

const line = (accountId: string, amount: number) => ({
  id: accountId,
  accountId,
  amount,
});

describe("withLegacyBalancingCapital", () => {
  it.each(LEGACY_OPENING_CAPITAL_CASES)(
    "sets the capital of a completed opening that does not balance to assets minus liabilities, as the carryovers of 26.1 left it out or wrong: $opening",
    ({ completed, stored, read }) => {
      expect(
        withLegacyBalancingCapital(
          stored.map(([accountId, amount]) => line(accountId, amount)),
          completed,
        ),
      ).toEqual(read.map(([accountId, amount]) => line(accountId, amount)));
    },
  );

  it("leaves an opening that is not made of amount lines as it is", () => {
    const malformed = [{ accountId: "a:現金", amount: "1000" }];

    expect([
      withLegacyBalancingCapital(malformed, true),
      withLegacyBalancingCapital("not lines", true),
    ]).toEqual([malformed, "not lines"]);
  });
});
