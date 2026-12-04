import { describe, expect, it } from "vitest";

import { LEGACY_RECORDS_MASTER_SET_ID } from "./legacy/legacy-records-master-set.js";
import {
  assertKnownMasterSetId,
  bookAccountsOfMasterSet,
  getDefaultBookAccount,
  MASTER_SETS,
  masterSetForStartDate,
} from "./master-data.js";
import { masterSetOnDate } from "./master-set-lookup.js";

const TWO_SETS = [
  { id: "jp-2026", effectiveFrom: "2000-01-01" },
  { id: "jp-2028", effectiveFrom: "2028-01-01" },
];

describe("master sets", () => {
  it("starts with the version that records without one are read as", () => {
    expect(MASTER_SETS[0]!.id).toBe("jp-2026");
    expect(LEGACY_RECORDS_MASTER_SET_ID).toBe("jp-2026");
  });

  it("picks the newest version in effect on the start date", () => {
    expect(masterSetOnDate("2027-12-31", TWO_SETS)?.id).toBe("jp-2026");
    expect(masterSetOnDate("2028-01-01", TWO_SETS)?.id).toBe("jp-2028");
    expect(masterSetOnDate("2030-04-01", TWO_SETS)?.id).toBe("jp-2028");
    expect(masterSetOnDate("1999-01-01", TWO_SETS)?.id).toBe("jp-2026");
    expect(masterSetOnDate("2026-01-01", [])).toBeNull();
    expect(masterSetForStartDate("2026-01-01").id).toBe("jp-2026");
  });

  it("knows only the versions this app carries", () => {
    expect(() => assertKnownMasterSetId("jp-2026")).not.toThrow();
    for (const unknown of ["jp-2099", "", 2026, null]) {
      expect(() => assertKnownMasterSetId(unknown)).toThrow(
        /Unknown master set/,
      );
    }
  });

  it("finds an account of any version by its id", () => {
    expect(getDefaultBookAccount("acct_cash")?.name).toBe("現金");
    expect(getDefaultBookAccount("acct_unknown")).toBeNull();
  });
});

describe("bookAccountsOfMasterSet", () => {
  const [base] = MASTER_SETS;
  const account = (id: string, accountType: "expense" | "asset") => ({
    ...base!.bookAccounts[0]!,
    id,
    accountType,
  });
  const older = {
    ...base!,
    id: "older",
    bookAccounts: [
      account("acct_shared", "expense"),
      account("acct_old", "asset"),
    ],
  };
  const newer = {
    ...base!,
    id: "newer",
    bookAccounts: [account("acct_shared", "asset")],
  };

  it("takes the kind of an account from the period's version, and the accounts only other versions know from them", () => {
    const typeOf = (masterSetId: string) =>
      new Map(
        bookAccountsOfMasterSet(masterSetId, [older, newer]).map((item) => [
          item.id,
          item.accountType,
        ]),
      );

    expect(typeOf("older").get("acct_shared")).toBe("expense");
    expect(typeOf("newer").get("acct_shared")).toBe("asset");
    expect(typeOf("newer").get("acct_old")).toBe("asset");
    expect(typeOf("unknown").get("acct_shared")).toBe("asset");
  });
});
