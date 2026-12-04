import { describe, expect, it } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import {
  countEntriesLikeStoredOnes,
  entriesToTakeIn,
} from "./duplicate-entries.js";

const phoneBill = (overrides: Parameters<typeof entryRecord>[0] = {}) =>
  entryRecord({
    id: "entry-1",
    date: "2026-04-01",
    description: "回線",
    debit: "通信費",
    debitAmount: "8,000",
    credit: "普通預金",
    creditAmount: "8,000",
    ...overrides,
  });

describe("countEntriesLikeStoredOnes", () => {
  it("counts an entry whose date, description, accounts and amounts are all stored already", () => {
    expect(
      countEntriesLikeStoredOnes(
        [phoneBill({ id: "new-1", debitAmount: "8000", creditAmount: "8000" })],
        [phoneBill()],
      ),
    ).toBe(1);
  });

  it("does not count an entry that differs in any of them", () => {
    for (const changed of [
      { date: "2026-04-02" },
      { description: "回線 (5 月)" },
      { debit: "消耗品費" },
      { debitAmount: "8,001", creditAmount: "8,001" },
    ]) {
      expect(
        countEntriesLikeStoredOnes(
          [phoneBill({ id: "new-1", ...changed })],
          [phoneBill()],
        ),
      ).toBe(0);
    }
  });

  it("counts each stored entry once, so two same rows against one stored entry count one", () => {
    expect(
      countEntriesLikeStoredOnes(
        [phoneBill({ id: "new-1" }), phoneBill({ id: "new-2" })],
        [phoneBill()],
      ),
    ).toBe(1);
  });

  it("does not count an entry that is skipped by its number anyway", () => {
    expect(
      countEntriesLikeStoredOnes(
        [phoneBill({ id: "new-1", localId: "entry-1" })],
        [phoneBill()],
      ),
    ).toBe(0);
  });
});

describe("entriesToTakeIn", () => {
  it("leaves out the entries stored by their number and the ones the closing makes, which are neither taken in nor counted as duplicates", () => {
    const stored = phoneBill({ localId: "J-1" });
    const incoming = [
      phoneBill({ id: "again", localId: "J-1" }),
      phoneBill({ id: "generated", localId: "virtual:business-rate-transfer" }),
      phoneBill({ id: "new", localId: "J-2", date: "2026-05-01" }),
    ];

    expect(
      entriesToTakeIn(incoming, [stored]).map((entry) => entry.id),
    ).toEqual(["new"]);
    expect(
      countEntriesLikeStoredOnes(
        [phoneBill({ id: "generated", localId: "virtual:closing" })],
        [phoneBill()],
      ),
    ).toBe(0);
  });
});
