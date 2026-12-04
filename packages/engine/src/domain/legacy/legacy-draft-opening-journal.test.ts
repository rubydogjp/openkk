import { describe, expect, it } from "vitest";

import {
  openingWithoutLegacyDraftJournals,
  withoutLegacyDraftOpeningJournals,
} from "./legacy-draft-opening-journal.js";

describe("withoutLegacyDraftOpeningJournals", () => {
  const reversal = {
    id: "journal-1",
    lines: [
      { side: "debit", amount: 12_000 },
      { side: "credit", amount: 12_000 },
    ],
  };
  const draftSavedByAnEarlierVersion = {
    id: "journal-2",
    lines: [
      { side: "debit", amount: 0 },
      { side: "credit", amount: 0 },
    ],
  };
  const draftWithoutLines = { id: "journal-3", lines: [] };

  it("drops the reversals that move no amount and keeps the others in order", () => {
    const reversalListedFirst = {
      id: "journal-5",
      lines: [
        { side: "debit", amount: 3_000 },
        { side: "credit", amount: 3_000 },
      ],
    };
    expect(
      withoutLegacyDraftOpeningJournals([
        reversalListedFirst,
        draftSavedByAnEarlierVersion,
        reversal,
        draftWithoutLines,
      ]),
    ).toEqual([reversalListedFirst, reversal]);
  });

  it("keeps a reversal as long as one of its lines has an amount", () => {
    const halfEntered = {
      id: "journal-4",
      lines: [
        { side: "debit", amount: 500 },
        { side: "credit", amount: 0 },
      ],
    };
    expect(withoutLegacyDraftOpeningJournals([halfEntered])).toEqual([
      halfEntered,
    ]);
  });

  it("drops the drafts from a stored opening before its rules are checked, and leaves what it cannot read to those rules", () => {
    expect(
      openingWithoutLegacyDraftJournals({
        balanceLines: [],
        journals: [draftWithoutLines, reversal, draftSavedByAnEarlierVersion],
      }),
    ).toEqual({ balanceLines: [], journals: [reversal] });
    const unreadable = { id: "journal-6", lines: "no lines" };
    expect(
      openingWithoutLegacyDraftJournals({ journals: [unreadable] }),
    ).toEqual({ journals: [unreadable] });
    expect(openingWithoutLegacyDraftJournals(null)).toBeNull();
  });
});
