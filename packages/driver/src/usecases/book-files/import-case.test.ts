import { describe, expect, it } from "vitest";

import type { OpenkkInAppBookRelation } from "../../ports/index.js";

import { bookImportCase } from "./import-case.js";

const existing = {
  id: "fp-1",
  userId: "user-1",
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  phase: "journalizing" as const,
  archiveStatus: "active" as const,
  archivedAt: null,
  openingBalancesCompleted: true,
  documentsReceivedCompleted: false,
  masterSetId: "jp-2026",
  opening: { balanceLines: [], journals: [] },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function samePeriod(inApp: number): OpenkkInAppBookRelation {
  return { kind: "same_period", existing, existingLastChangedAt: inApp };
}

describe("bookImportCase", () => {
  it.each([
    {
      label: "the file is what the app holds",
      inFile: 100,
      inApp: 100,
      saved: 100,
      expected: "same",
      sameRecords: true,
    },
    {
      label: "the file has the stamp the app holds but other records",
      inFile: 100,
      inApp: 100,
      saved: 100,
      expected: "changed_both",
      sameRecords: false,
    },
    {
      label: "the file is what the app holds, never saved here",
      inFile: 100,
      inApp: 100,
      saved: null,
      expected: "same",
      sameRecords: true,
    },
    {
      label:
        "the file holds the records the app holds, with a later stamp of the whole book it was copied from",
      inFile: 150,
      inApp: 100,
      saved: 100,
      expected: "same",
      sameRecords: true,
    },
    {
      label:
        "the file holds the records the app holds, and the app was never saved here",
      inFile: 50,
      inApp: 100,
      saved: null,
      expected: "same",
      sameRecords: true,
    },
    {
      label: "the file was changed outside after it was saved",
      inFile: 150,
      inApp: 100,
      saved: 100,
      expected: "changed_outside",
      sameRecords: false,
    },
    {
      label: "the app was changed after the file was saved",
      inFile: 100,
      inApp: 150,
      saved: 100,
      expected: "replaces_app_changes",
      sameRecords: false,
    },
    {
      label: "both the file and the app were changed after the save",
      inFile: 150,
      inApp: 160,
      saved: 100,
      expected: "changed_both",
      sameRecords: false,
    },
    {
      label: "the file is older than the last save",
      inFile: 50,
      inApp: 100,
      saved: 100,
      expected: "file_is_older",
      sameRecords: false,
    },
    {
      label: "the file is older than the last save and the app changed again",
      inFile: 50,
      inApp: 150,
      saved: 100,
      expected: "replaces_app_changes",
      sameRecords: false,
    },
    {
      label: "never saved here and the file is newer than the app",
      inFile: 150,
      inApp: 100,
      saved: null,
      expected: "changed_both",
      sameRecords: false,
    },
    {
      label: "never saved here and the file is older than the app",
      inFile: 50,
      inApp: 100,
      saved: null,
      expected: "replaces_app_changes",
      sameRecords: false,
    },
    {
      label: "the file has no stamp",
      inFile: null,
      inApp: 100,
      saved: 100,
      expected: "file_is_older",
      sameRecords: false,
    },
  ])("$label", ({ inFile, inApp, saved, expected, sameRecords }) => {
    expect(
      bookImportCase(
        {
          lastChangedAt: inFile,
          relation: samePeriod(inApp),
          holdsTheSameRecordsAsTheApp: sameRecords,
        },
        saved,
      ),
    ).toBe(expected);
  });

  it("passes through the cases that do not depend on stamps", () => {
    expect(
      bookImportCase(
        {
          holdsTheSameRecordsAsTheApp: false,
          lastChangedAt: 1,
          relation: { kind: "new" },
        },
        null,
      ),
    ).toBe("new");
    expect(
      bookImportCase(
        {
          holdsTheSameRecordsAsTheApp: false,
          lastChangedAt: 1,
          relation: {
            kind: "same_dates",
            existing,
            existingLastChangedAt: 1,
          },
        },
        1,
      ),
    ).toBe("same_dates");
    expect(
      bookImportCase(
        {
          holdsTheSameRecordsAsTheApp: false,
          lastChangedAt: 1,
          relation: { kind: "overlapping", existing: [existing] },
        },
        null,
      ),
    ).toBe("overlapping");
  });

  it.each([
    [true, "replaces_unreadable_book"],
    [false, "held_by_newer_version"],
  ] as const)(
    "asks to overwrite a book the app could not read only when it may be replaced, and says when a newer version wrote it (%s)",
    (replaceable, expected) => {
      expect(
        bookImportCase(
          {
            holdsTheSameRecordsAsTheApp: false,
            lastChangedAt: 1,
            relation: {
              kind: "unreadable_book",
              existing: {
                name: "2026年分",
                startDate: "2026-01-01",
                endDate: "2026-12-31",
              },
              replaceable,
            },
          },
          null,
        ),
      ).toBe(expected);
    },
  );

  it("refuses a book on the dates of a period in a book the app could not read, as one on the dates of another period", () => {
    expect(
      bookImportCase(
        {
          holdsTheSameRecordsAsTheApp: false,
          lastChangedAt: 1,
          relation: {
            kind: "overlapping_unreadable_book",
            existing: {
              name: "2026年分",
              startDate: "2026-01-01",
              endDate: "2026-12-31",
            },
          },
        },
        null,
      ),
    ).toBe("overlapping");
  });
});
