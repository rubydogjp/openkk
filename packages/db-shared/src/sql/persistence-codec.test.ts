import { describe, expect, it } from "vitest";
import {
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_IMPORT_LINES,
  MAX_ENTRY_LINES,
} from "@rubydogjp/openkk-engine";
import type {
  FiscalPeriodDbRecord,
  FiscalPeriodOpeningDbRecord,
} from "@rubydogjp/openkk-engine";

import {
  parseFiscalPeriodDbData,
  parseFixedAssetDbData,
  serializeFiscalPeriodDbData,
  serializeFixedAssetDbData,
  validateOpeningDbRecord,
} from "./persistence-codec.js";

describe("SQLite persistence codecs", () => {
  it("reads a stored period as it is stored, active or purged, as the migration to version 6 leaves no archived one", () => {
    const stored = (archiveStatus: string, archivedAt: string | null) =>
      JSON.stringify({
        id: "fp-1",
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        phase: "post_closing",
        archiveStatus,
        archivedAt,
        openingBalancesCompleted: true,
        documentsReceivedCompleted: true,
        masterSetId: "jp-2026",
      });

    expect(parseFiscalPeriodDbData(stored("active", null))).toMatchObject({
      archiveStatus: "active",
      archivedAt: null,
    });
    expect(
      parseFiscalPeriodDbData(stored("purged", "2026-12-31T00:00:00.000Z")),
    ).toMatchObject({
      archiveStatus: "purged",
      archivedAt: "2026-12-31T00:00:00.000Z",
    });
    expect(() =>
      parseFiscalPeriodDbData(stored("archived", "2026-12-31T00:00:00.000Z")),
    ).toThrow(/Invalid .* data in SQLite/);
  });

  it.each([
    ["fiscal period", parseFiscalPeriodDbData, { id: "fp-1" }],
    ["fixed asset", parseFixedAssetDbData, { id: "fa-1", usefulLife: null }],
  ])("rejects malformed %s JSON", (_label, parse, value) => {
    expect(() => parse(JSON.stringify(value))).toThrow(
      /Invalid .* data in SQLite/,
    );
  });

  it("does not persist column-backed fields inside fiscal period JSON", () => {
    const record: FiscalPeriodDbRecord = {
      id: "fp-1",
      userId: "user-1",
      name: "FY2026",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "pre_opening",
      archiveStatus: "active",
      openingBalancesCompleted: false,
      documentsReceivedCompleted: false,
      masterSetId: "jp-2026",
      createdAt: "1970-01-01T00:00:00.000Z",
      updatedAt: "1970-01-01T00:00:00.000Z",
      opening: {
        balanceLines: [],
        journals: [],
      },
      archivedAt: null,
    };
    const json = serializeFiscalPeriodDbData(record);
    const parsed = JSON.parse(json);
    expect(parsed).not.toHaveProperty("opening");
    expect(parsed).not.toHaveProperty("userId");
    expect(parsed).not.toHaveProperty("createdAt");
    expect(parsed).not.toHaveProperty("updatedAt");
  });

  it("keeps a version of accounts and categories it does not know, and refuses a period without one, which the migration to version 6 fills", () => {
    const stored = {
      id: "fp-1",
      name: "FY2026",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "journalizing",
      archiveStatus: "active",
      archivedAt: null,
      openingBalancesCompleted: true,
      documentsReceivedCompleted: false,
    };

    expect(() => parseFiscalPeriodDbData(JSON.stringify(stored))).toThrow(
      /Invalid .* data in SQLite/,
    );
    const later = parseFiscalPeriodDbData(
      JSON.stringify({ ...stored, masterSetId: "jp-2099" }),
    );
    expect(later.masterSetId).toBe("jp-2099");
    expect(JSON.parse(serializeFiscalPeriodDbData(later)).masterSetId).toBe(
      "jp-2099",
    );
  });

  it.each([
    ["an inverted range", { startDate: "2027-01-01" }],
    ["a blank name", { name: "   " }],
    [
      "inconsistent lifecycle fields",
      { phase: "pre_closing", openingBalancesCompleted: false },
    ],
    ["an unknown archive status", { archiveStatus: "deleted" }],
    ["an active archive timestamp", { archivedAt: "2026-12-31T00:00:00.000Z" }],
    ["a missing archivedAt field", { archivedAt: undefined }],
    ["a blank version of accounts and categories", { masterSetId: " " }],
    ["a version that is not text", { masterSetId: 2026 }],
  ])("rejects a fiscal period with %s", (_label, patch) => {
    expect(() =>
      parseFiscalPeriodDbData(
        JSON.stringify({
          id: "fp-1",
          name: "FY2026",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          archiveStatus: "active",
          archivedAt: null,
          openingBalancesCompleted: true,
          documentsReceivedCompleted: false,
          ...patch,
        }),
      ),
    ).toThrow(/Invalid fiscal period data in SQLite/);
  });

  it("rejects malformed opening records before normalized persistence", () => {
    expect(() =>
      validateOpeningDbRecord({
        balanceLines: [],
        journals: [
          {
            id: "journal-1",
            date: "2026-01-01",
            description: "carryover",
            businessRate: 1,
            lines: [
              {
                id: "line-1",
                side: "debit",
                bookAccountId: "acct_cash",
                amount: 1000,
                partnerName: "",
                taxCategoryId: "tax_out_of_scope",
                businessCategoryId: "",
              },
            ],
          },
        ],
      }),
    ).toThrow(/positive debit and credit lines/);
  });

  it("rejects oversized opening records before JSON serialization", () => {
    const opening = validOpening();
    expect(() =>
      validateOpeningDbRecord({
        ...opening,
        balanceLines: Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill({
          id: "balance",
          accountId: "a:現金",
          amount: 0,
        }),
      }),
    ).toThrow(/Stored opening balance lines exceed the 10,000 item limit/);

    expect(() =>
      validateOpeningDbRecord({
        ...opening,
        journals: Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill({
          id: "journal",
          date: "2026-01-01",
          description: "",
          businessRate: 1,
          lines: [],
        }),
      }),
    ).toThrow(/Stored opening journals exceed the 10,000 item limit/);
  });

  it("rejects excessive aggregate opening lines before JSON serialization", () => {
    const opening = validOpening();
    const line = {
      id: "line",
      side: "debit" as const,
      bookAccountId: "acct_cash",
      amount: 0,
      partnerName: "",
      taxCategoryId: "",
      businessCategoryId: "",
    };
    const lines = Array(MAX_ENTRY_LINES).fill(line);
    const openingJournals = Array.from(
      { length: MAX_ENTRY_IMPORT_LINES / MAX_ENTRY_LINES + 1 },
      (_, index) => ({
        id: `journal-${index}`,
        date: "2026-01-01",
        description: "",
        businessRate: 1,
        lines,
      }),
    );

    expect(() =>
      validateOpeningDbRecord({ ...opening, journals: openingJournals }),
    ).toThrow(/Stored opening journal lines exceed the 100,000 line limit/);
  });

  it("reads a fixed asset whose rate is written as null like one written without a rate, and serializes it back so", () => {
    const stored = {
      id: "fa-1",
      fiscalPeriodId: "fp-1",
      name: "Camera",
      acquisitionDate: "2026-01-01",
      acquisitionCost: 300_000,
      usefulLife: 3,
      depreciationMethod: "straight_line",
      businessRate: 1,
      status: "active",
      disposalDate: null,
      disposalPrice: null,
      disposalProceedsTo: null,
      bookAccountId: "acct_equipment",
    };

    const withoutRate = parseFixedAssetDbData(JSON.stringify(stored));
    const withNullRate = parseFixedAssetDbData(
      JSON.stringify({ ...stored, depreciationRate: null }),
    );

    expect(withoutRate.depreciationRate).toBeNull();
    expect(withNullRate).toEqual(withoutRate);
    expect(
      parseFixedAssetDbData(serializeFixedAssetDbData(withNullRate)),
    ).toEqual(withoutRate);
    expect(() =>
      parseFixedAssetDbData(
        JSON.stringify({ ...stored, depreciationRate: "0.334" }),
      ),
    ).toThrow(/depreciationRate/);
  });

  it("rejects zero-cost fixed assets loaded from SQLite", () => {
    expect(() =>
      parseFixedAssetDbData(
        JSON.stringify({
          id: "fa-1",
          fiscalPeriodId: "fp-1",
          name: "Camera",
          acquisitionDate: "2026-01-01",
          acquisitionCost: 0,
          usefulLife: 3,
          depreciationMethod: "straight_line",
          businessRate: 1,
          status: "active",
          disposalDate: null,
          disposalPrice: null,
          bookAccountId: "acct_equipment",
        }),
      ),
    ).toThrow(/acquisitionCost must be a positive safe integer/);
  });
});

function validOpening(): FiscalPeriodOpeningDbRecord {
  return {
    balanceLines: [],
    journals: [],
  };
}
