import { describe, expect, it } from "vitest";

import {
  AppError,
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES,
  masterSetForStartDate,
} from "../domain/index.js";
import {
  normalizeArchiveImportInput,
  type UnvalidatedFiscalPeriodArchive,
} from "./archive-import.js";

describe("normalizeArchiveImportInput", () => {
  it("puts the business rates an earlier version wrote finer than one millionth on that unit, for entries, fixed assets and opening reversals", () => {
    const input = validArchiveInput();
    input.entries[0]!.businessRate = 1 / 3;
    input.fixedAssets[0]!.businessRate = 2 / 3;
    (
      input.fiscalPeriod.opening as {
        journals: Array<{ businessRate: number }>;
      }
    ).journals[0]!.businessRate = 1 / 7;

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.entries[0]?.businessRate).toBe(0.333333);
    expect(normalized.fixedAssets[0]?.businessRate).toBe(0.666667);
    expect(normalized.fiscalPeriod.opening.journals[0]?.businessRate).toBe(
      0.142857,
    );
  });

  it("normalizes archived fiscal period payload for db import", () => {
    const input = validArchiveInput();
    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod).toMatchObject({
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "post_closing",
      openingBalancesCompleted: true,
      documentsReceivedCompleted: true,
    });
    expect(normalized.entries).toEqual([
      {
        date: "2026-04-01",
        description: "売上",
        localId: null,
        businessRate: 1,
        lines: [
          {
            side: "debit",
            bookAccountId: "acct_cash",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "",
            businessCategoryId: "",
          },
          {
            side: "credit",
            bookAccountId: "acct_sales",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "",
            businessCategoryId: "",
          },
        ],
      },
    ]);
    expect(normalized.fixedAssets[0]).toMatchObject({
      name: "PC",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 240000,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      businessRate: 0.5,
      bookAccountId: "acct_equipment",
      status: "sold",
      disposalDate: "2026-12-01",
      disposalPrice: 120000,
    });
  });

  it.each([
    "pre_opening",
    "journalizing",
    "pre_closing",
    "post_closing",
  ] as const)("keeps the phase an archive was captured in (%s)", (phase) => {
    const input = validArchiveInput();
    configureArchivePhase(input, phase);

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod.phase).toBe(phase);
  });

  it("restores carried opening balances before next-period settings start", () => {
    const input = validArchiveInput();
    configureArchivePhase(input, "pre_opening");
    input.fiscalPeriod.openingBalancesCompleted = true;

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod).toMatchObject({
      phase: "pre_opening",
      openingBalancesCompleted: true,
    });
    expect(normalized.fiscalPeriod.opening.balanceLines).toEqual([
      { id: "cash", accountId: "a:現金", amount: 1000 },
      { id: "capital", accountId: "l:元入金", amount: 1000 },
    ]);
  });

  it("keeps the version of accounts and categories written in the archive, and gives an archive without one the first version", () => {
    const written = validArchiveInput();
    written.fiscalPeriod.masterSetId = "jp-2099";
    expect(normalizeArchiveImportInput(written).fiscalPeriod.masterSetId).toBe(
      "jp-2099",
    );
    expect(
      normalizeArchiveImportInput(validArchiveInput()).fiscalPeriod.masterSetId,
    ).toBe("jp-2026");
    for (const invalid of ["", " jp-2026", 2026]) {
      const input = validArchiveInput();
      input.fiscalPeriod.masterSetId = invalid;
      expect(() => normalizeArchiveImportInput(input)).toThrow(
        /masterSetId is invalid/,
      );
    }
  });

  it("leaves out the entries that only closing makes from a period not closed yet, as cancelling the pre-closing does", () => {
    const input = validArchiveInput();
    input.fiscalPeriod.phase = "pre_closing";
    input.fiscalPeriod.documentsReceivedCompleted = false;
    input.closings = [
      { fiscalPeriodId: "period-1", year: 2026, kind: "pre_closing" },
    ];
    const ordinary = input.entries[0]!;
    input.entries.push({
      ...ordinary,
      id: "entry-made-at-closing",
      date: "2026-12-31",
      description: "家事按分の振替",
      localId: "virtual:business-rate-transfer",
    });

    expect(
      normalizeArchiveImportInput(input).entries.map((entry) => entry.localId),
    ).toEqual([ordinary.localId]);
  });

  it("keeps the entries that closing made in a closed period", () => {
    const input = validArchiveInput();
    input.entries[0]!.localId = "virtual:business-rate-transfer";

    expect(normalizeArchiveImportInput(input).entries[0]?.localId).toBe(
      "virtual:business-rate-transfer",
    );
  });

  it("rejects fiscal period id mismatch", () => {
    const input = validArchiveInput();
    input.fiscalPeriod.id = "another-period";

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive fiscalPeriod id does not match manifest",
    );
    expect((error as AppError).messageForUser).toContain("入力内容");
    expect((error as AppError).statusCode).toBe(400);
  });

  it.each([
    ["name", "別の名前"],
    ["startDate", "2026-01-02"],
    ["endDate", "2026-12-30"],
  ] as const)(
    "rejects a manifest whose %s is not that of the fiscal period",
    (field, value) => {
      const input = validArchiveInput();
      input.manifest[field] = value;

      const error = captureError(() => normalizeArchiveImportInput(input));

      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).messageForDeveloper).toBe(
        "archive manifest fiscal-period metadata does not match fiscalPeriod",
      );
      expect((error as AppError).statusCode).toBe(400);
    },
  );

  it("rejects invalid fiscal period date ranges", () => {
    const input = validArchiveInput();
    input.fiscalPeriod.startDate = "2027-01-01";

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive fiscalPeriod start date must be on or before end date",
    );
  });

  it("rejects invalid archived entry dates", () => {
    const input = validArchiveInput();
    input.entries[0]!.date = "2026-02-29";

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive entry.date is invalid",
    );
  });

  it("rejects archived entries outside the fiscal period", () => {
    const input = validArchiveInput();
    input.entries[0]!.date = "2027-01-01";

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /archive entry date 2027-01-01 must be within fiscal period/,
    );
  });

  it("rejects malformed top-level archive collections", () => {
    const input = validArchiveInput();
    (input as unknown as { entries: unknown }).entries = undefined;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive entries must be an array",
    );

    expect(() =>
      normalizeArchiveImportInput(
        null as unknown as UnvalidatedFiscalPeriodArchive,
      ),
    ).toThrow(/archive must be an object/);
  });

  it("accepts archive collections larger than a single entry import batch", () => {
    const input = validArchiveInput();
    input.entries = Array.from(
      { length: MAX_ENTRY_IMPORT_ITEMS + 1 },
      (_, index) => ({
        ...input.entries[0],
        id: `entry-${index}`,
      }),
    );
    input.fixedAssets = Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill(
      input.fixedAssets[0],
    );
    const result = normalizeArchiveImportInput(input);
    expect(result.entries).toHaveLength(MAX_ENTRY_IMPORT_ITEMS + 1);
    expect(result.fixedAssets).toHaveLength(MAX_ENTRY_IMPORT_ITEMS + 1);
  });

  it("rejects oversized archive sections before normalization", () => {
    const input = validArchiveInput();
    input.entries[0]!.description = "資".repeat(
      Math.ceil(MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES / 3),
    );
    input.entries.push({
      ...validArchiveInput().entries[0]!,
      id: "entry-with-no-such-date",
      date: "2026-02-30",
    });
    expect(() => normalizeArchiveImportInput(input)).toThrow(/size limit/);
  });

  it("rejects excessive closing records", () => {
    const input = validArchiveInput();
    input.closings = Array(3).fill(input.closings[0]);
    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /closings exceeds the 2 item limit/,
    );
  });

  it("rejects non-boolean lifecycle flags instead of silently clearing them", () => {
    const input = validArchiveInput();
    input.fiscalPeriod.documentsReceivedCompleted = "true";

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /documentsReceivedCompleted must be a boolean/,
    );
  });

  it("rejects non-object items in archive collections", () => {
    const input = validArchiveInput();
    (input.entries as unknown[])[0] = null;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive entry must be an object",
    );
  });

  it("rejects wrong types in entry-line strings", () => {
    const invalidPartner = validArchiveInput();
    const partnerLine = (
      invalidPartner.entries[0] as { lines: Array<Record<string, unknown>> }
    ).lines[0]!;
    partnerLine.partnerName = { corrupted: true };
    expect(() => normalizeArchiveImportInput(invalidPartner)).toThrow(
      /entry\.line\.partnerName must be a string/,
    );

    const invalidCategory = validArchiveInput();
    const categoryLine = (
      invalidCategory.entries[0] as { lines: Array<Record<string, unknown>> }
    ).lines[0]!;
    categoryLine.taxCategoryId = 10;
    expect(() => normalizeArchiveImportInput(invalidCategory)).toThrow(
      /entry\.line\.taxCategoryId must be a string/,
    );
  });

  it("rejects wrong types instead of substituting defaults", () => {
    const invalidLocalId = validArchiveInput();
    invalidLocalId.entries[0]!.localId = 123;
    expect(() => normalizeArchiveImportInput(invalidLocalId)).toThrow(
      /entry\.localId must be a string or null/,
    );

    const invalidLineId = validArchiveInput();
    const openingLine = archiveOpening(invalidLineId).journals[0]!
      .lines[0]! as { id: unknown };
    openingLine.id = { corrupted: true };
    expect(() => normalizeArchiveImportInput(invalidLineId)).toThrow(
      /archive opening journal line id is required/,
    );

    const invalidStatus = validArchiveInput();
    invalidStatus.fixedAssets[0]!.status = 1;
    expect(() => normalizeArchiveImportInput(invalidStatus)).toThrow(
      /fixedAsset\.status must be a string/,
    );
  });

  it("requires version 2 fields to be explicit", () => {
    const missingOpening = validArchiveInput();
    delete missingOpening.fiscalPeriod.opening;
    expect(() => normalizeArchiveImportInput(missingOpening)).toThrow(
      /archive opening must be an object/,
    );

    const missingLocalId = validArchiveInput();
    delete missingLocalId.entries[0]!.localId;
    expect(() => normalizeArchiveImportInput(missingLocalId)).toThrow(
      /entry\.localId must be a string or null/,
    );

    const missingLineMetadata = validArchiveInput();
    delete (
      missingLineMetadata.entries[0]!.lines as Array<Record<string, unknown>>
    )[0]!.partnerName;
    expect(() => normalizeArchiveImportInput(missingLineMetadata)).toThrow(
      /entry\.line\.partnerName must be a string/,
    );

    const missingStatus = validArchiveInput();
    delete missingStatus.fixedAssets[0]!.status;
    expect(() => normalizeArchiveImportInput(missingStatus)).toThrow(
      /fixedAsset\.status must be a string/,
    );
  });

  it("rejects invalid fixed asset values", () => {
    const input = validArchiveInput();
    input.fixedAssets[0]!.usefulLife = 0;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive fixedAsset.usefulLife must be a positive integer",
    );

    const zeroCost = validArchiveInput();
    zeroCost.fixedAssets[0]!.acquisitionCost = 0;
    expect(() => normalizeArchiveImportInput(zeroCost)).toThrow(
      /archive fixedAsset.acquisitionCost must be a positive integer/,
    );
  });

  it("rejects fractional-yen monetary values", () => {
    const input = validArchiveInput();
    input.entries[0]!.lines = (
      input.entries[0]!.lines as Array<Record<string, unknown>>
    ).map((line) => ({ ...line, amount: 1000.5 }));

    expect(() => normalizeArchiveImportInput(input)).toThrow(/safe integer/);
  });

  it("rejects inconsistent archived fixed asset disposal data", () => {
    const missingDate = validArchiveInput();
    delete missingDate.fixedAssets[0]!.disposalDate;
    expect(() => normalizeArchiveImportInput(missingDate)).toThrow(
      /disposalDate must be a string/,
    );

    const beforeAcquisition = validArchiveInput();
    beforeAcquisition.fixedAssets[0]!.disposalDate = "2026-03-31";
    expect(() => normalizeArchiveImportInput(beforeAcquisition)).toThrow(
      /disposal date 2026-03-31 must not be before acquisition date/,
    );
  });

  it("keeps what paid for the purchase of a fixed asset, reads an archive written without it as none, and refuses one it does not know", () => {
    const paidFromTheBank = validArchiveInput();
    paidFromTheBank.fixedAssets[0]!.acquisitionPaidFrom = "bank";
    expect(
      normalizeArchiveImportInput(paidFromTheBank).fixedAssets[0]
        ?.acquisitionPaidFrom,
    ).toBe("bank");

    expect(
      normalizeArchiveImportInput(validArchiveInput()).fixedAssets[0]
        ?.acquisitionPaidFrom,
    ).toBeNull();

    const unknownSource = validArchiveInput();
    unknownSource.fixedAssets[0]!.acquisitionPaidFrom = "receivable";
    expect(() => normalizeArchiveImportInput(unknownSource)).toThrow(
      /archive fixedAsset.acquisitionPaidFrom is invalid/,
    );
  });

  it("rejects unsupported depreciation methods and active disposal data", () => {
    const invalidMethod = validArchiveInput();
    invalidMethod.fixedAssets[0]!.depreciationMethod = "declining_balance";
    expect(() => normalizeArchiveImportInput(invalidMethod)).toThrow(
      /depreciationMethod is invalid/,
    );

    const activeDisposal = validArchiveInput();
    activeDisposal.fixedAssets[0]!.status = "active";
    expect(() => normalizeArchiveImportInput(activeDisposal)).toThrow(
      /Fixed asset with status active must not have a disposal date/,
    );

    const retiredDisposal = validArchiveInput();
    retiredDisposal.fixedAssets[0]!.status = "retired";
    expect(() => normalizeArchiveImportInput(retiredDisposal)).toThrow(
      /Fixed asset with status retired must not have a disposal date/,
    );

    const prematureRetirement = validArchiveInput();
    prematureRetirement.fixedAssets[0]!.status = "retired";
    prematureRetirement.fixedAssets[0]!.disposalDate = null;
    prematureRetirement.fixedAssets[0]!.disposalPrice = null;
    prematureRetirement.fixedAssets[0]!.depreciationRate = 0.25;
    prematureRetirement.fixedAssets[0]!.openingBookValue = null;
    expect(() => normalizeArchiveImportInput(prematureRetirement)).toThrow(
      /cannot be retired before it reaches memorandum value/,
    );

    const retiredIn2631 = validArchiveInput();
    retiredIn2631.fixedAssets[0]!.status = "retired";
    retiredIn2631.fixedAssets[0]!.disposalDate = null;
    retiredIn2631.fixedAssets[0]!.disposalPrice = null;
    expect(
      normalizeArchiveImportInput(retiredIn2631).fixedAssets[0],
    ).toMatchObject({ status: "active", depreciationRate: 0.25 });

    const disposedPrice = validArchiveInput();
    disposedPrice.fixedAssets[0]!.status = "disposed";
    expect(() => normalizeArchiveImportInput(disposedPrice)).toThrow(
      /Fixed asset with status disposed must not have a disposal price/,
    );
  });

  it("rejects an unknown archived closing kind", () => {
    const input = validArchiveInput();
    input.closings = [
      { fiscalPeriodId: "period-1", year: 2026, kind: "unexpected" },
    ];

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /archive closing.kind is invalid/,
    );
  });

  it("rejects mismatched or duplicate archived closing records", () => {
    const wrongYear = validArchiveInput();
    wrongYear.closings = [
      { fiscalPeriodId: "period-1", year: 2025, kind: "closing" },
    ];
    expect(() => normalizeArchiveImportInput(wrongYear)).toThrow(
      /must match fiscal period end year 2026/,
    );

    const duplicate = validArchiveInput();
    duplicate.closings = [
      { fiscalPeriodId: "period-1", year: 2026, kind: "closing" },
      { fiscalPeriodId: "period-1", year: 2026, kind: "closing" },
    ];
    expect(() => normalizeArchiveImportInput(duplicate)).toThrow(
      /archive closing has a duplicate value/,
    );
  });

  it("rejects duplicate archived entry localIds and keeps null ones", () => {
    const duplicate = validArchiveInput();
    const entry = duplicate.entries[0]!;
    duplicate.entries = [
      { ...entry, localId: "source-entry-1" },
      { ...entry, localId: "source-entry-1" },
    ];
    expect(() => normalizeArchiveImportInput(duplicate)).toThrow(
      /archive entry.localId has a duplicate value/,
    );

    const withoutLocalIds = validArchiveInput();
    withoutLocalIds.entries = [
      { ...entry, localId: null },
      { ...entry, localId: null },
    ];
    expect(
      normalizeArchiveImportInput(withoutLocalIds).entries.map(
        (record) => record.localId,
      ),
    ).toEqual([null, null]);
  });

  it("rejects lifecycle flags and closing records inconsistent with phase", () => {
    const missingPreClosing = validArchiveInput();
    missingPreClosing.closings = [
      { fiscalPeriodId: "period-1", year: 2026, kind: "closing" },
    ];
    expect(() => normalizeArchiveImportInput(missingPreClosing)).toThrow(
      /post_closing phase requires pre-closing and closing records/,
    );

    const prematureDocuments = validArchiveInput();
    configureArchivePhase(prematureDocuments, "journalizing");
    prematureDocuments.fiscalPeriod.documentsReceivedCompleted = true;
    expect(() => normalizeArchiveImportInput(prematureDocuments)).toThrow(
      /documentsReceivedCompleted requires post_closing/,
    );
  });

  it("rejects an unbalanced archived opening journal", () => {
    const input = validArchiveInput();
    archiveOpening(input).journals[0]!.lines[1]!.amount = 900;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive opening journal debit total",
    );
  });

  it("drops an opening-journal draft that moves no amount, which no screen can edit or remove any more", () => {
    const input = validArchiveInput();
    configureArchivePhase(input, "pre_opening");
    const journal = (
      input.fiscalPeriod.opening as {
        journals: Array<{
          description: string;
          lines: Array<{ amount: number }>;
        }>;
      }
    ).journals[0]!;
    journal.description = "";
    journal.lines.forEach((line) => {
      line.amount = 0;
    });

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod.opening.journals).toEqual([]);
  });

  it("restores incomplete opening-balance drafts without forcing them to balance", () => {
    const input = validArchiveInput();
    configureArchivePhase(input, "pre_opening");
    archiveOpening(input).balanceLines[1]!.amount = 900;

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod.opening.balanceLines).toEqual([
      { id: "cash", accountId: "a:現金", amount: 1000 },
      { id: "capital", accountId: "l:元入金", amount: 900 },
    ]);
  });

  it("requires finalized journals whenever opening balances are completed, after dropping a draft of no amount", () => {
    const zeroJournal = validArchiveInput();
    configureArchivePhase(zeroJournal, "pre_opening");
    zeroJournal.fiscalPeriod.openingBalancesCompleted = true;
    archiveOpening(zeroJournal).journals[0]!.lines.forEach((line) => {
      line.amount = 0;
    });
    expect(
      normalizeArchiveImportInput(zeroJournal).fiscalPeriod.opening.journals,
    ).toEqual([]);

    const blankDescription = validArchiveInput();
    configureArchivePhase(blankDescription, "pre_opening");
    blankDescription.fiscalPeriod.openingBalancesCompleted = true;
    archiveOpening(blankDescription).journals[0]!.description = "";
    expect(() => normalizeArchiveImportInput(blankDescription)).toThrow(
      /description is required/,
    );
  });

  it("rejects an unbalanced archived entry", () => {
    const input = validArchiveInput();
    (input.entries[0]!.lines as Array<{ amount: number }>)[1]!.amount = 900;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive entry debit total",
    );
  });

  it("rejects a negative archived opening balance amount", () => {
    const input = validArchiveInput();
    archiveOpening(input).balanceLines[0]!.amount = -100;

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive opening balance line amount",
    );
  });

  it("rejects duplicate archived opening balance accountIds", () => {
    const input = validArchiveInput();
    archiveOpening(input).balanceLines.push({
      id: "cash-2",
      accountId: "a:現金",
      amount: 500,
    });

    const error = captureError(() => normalizeArchiveImportInput(input));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "archive opening balance accountId has a duplicate value",
    );
  });

  it("rejects an archived opening balance without a visible account name", () => {
    const input = validArchiveInput();
    archiveOpening(input).balanceLines[0]!.accountId = "a:   ";

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /prefix and a non-blank account name/,
    );
  });

  it("rejects duplicate opening record IDs before reaching the database", () => {
    const duplicateBalanceId = validArchiveInput();
    archiveOpening(duplicateBalanceId).balanceLines[1]!.id = "cash";
    expect(() => normalizeArchiveImportInput(duplicateBalanceId)).toThrow(
      /archive opening balance line has a duplicate id/,
    );

    const duplicateJournalId = validArchiveInput();
    const opening = archiveOpening(duplicateJournalId);
    opening.journals.push({
      ...opening.journals[0]!,
      lines: opening.journals[0]!.lines.map((line) => ({ ...line })),
    });
    expect(() => normalizeArchiveImportInput(duplicateJournalId)).toThrow(
      /archive opening journal has a duplicate id/,
    );

    const duplicateLineId = validArchiveInput();
    const journal = archiveOpening(duplicateLineId).journals[0]!;
    journal.lines[0]!.id = "same-line";
    journal.lines[1]!.id = "same-line";
    expect(() => normalizeArchiveImportInput(duplicateLineId)).toThrow(
      /archive opening journal carry-1 line has a duplicate id/,
    );
  });

  it("normalizes every category display name version 1 archives wrote to the master ID of that name", () => {
    const { taxCategories, businessCategories } =
      masterSetForStartDate("2026-01-01");
    const pairs = Array.from(
      { length: Math.max(taxCategories.length, businessCategories.length) },
      (_, index) => ({
        tax: taxCategories[index % taxCategories.length]!,
        business: businessCategories[index % businessCategories.length]!,
      }),
    );

    for (const { tax, business } of pairs) {
      const input = version1ArchiveInput();
      const lines = input.entries[0]!.lines as Array<Record<string, unknown>>;
      lines[0]!.taxCategoryId = tax.name;
      lines[0]!.businessCategoryId = business.name;

      const normalized = normalizeArchiveImportInput(input);

      expect(normalized.entries[0]?.lines[0]).toMatchObject({
        taxCategoryId: tax.id,
        businessCategoryId: business.id,
      });
    }
    expect(pairs).toHaveLength(7);
  });

  it("preserves custom category values from archives", () => {
    const input = validArchiveInput();
    const lines = input.entries[0]!.lines as Array<Record<string, unknown>>;
    lines[0]!.taxCategoryId = "custom-tax";
    lines[0]!.businessCategoryId = "custom-business";

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.entries[0]?.lines[0]).toMatchObject({
      taxCategoryId: "custom-tax",
      businessCategoryId: "custom-business",
    });
  });

  it("rejects child records that identify a different fiscal period", () => {
    const input = validArchiveInput();
    input.entries[0]!.fiscalPeriodId = "another-period";

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /entry\.fiscalPeriodId does not match archive fiscalPeriod/,
    );
  });

  it("reads version 1 opening field names", () => {
    const input = version1ArchiveInput();

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod.opening.balanceLines).toHaveLength(2);
    expect(normalized.fiscalPeriod.opening.journals).toHaveLength(1);
  });

  it("reads a missing opening in version 1 archives as empty", () => {
    const input = version1ArchiveInput();
    configureArchivePhase(input, "journalizing");
    input.fiscalPeriod.opening = null;

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fiscalPeriod.opening).toEqual({
      balanceLines: [],
      journals: [],
    });
  });

  it("keeps a pre_opening period from version 1 archives as it is, whatever settingsCompleted says", () => {
    for (const settingsCompleted of [true, false]) {
      const input = version1ArchiveInput();
      configureArchivePhase(input, "pre_opening");
      input.fiscalPeriod.settingsCompleted = settingsCompleted;

      const normalized = normalizeArchiveImportInput(input);

      expect(normalized.fiscalPeriod.phase).toBe("pre_opening");
    }
  });

  it("clears version 1 disposal fields that the fixed asset status does not use", () => {
    const input = version1ArchiveInput();
    input.fixedAssets[0]!.status = "active";
    input.fixedAssets[0]!.disposalDate = "2026-12-01";
    input.fixedAssets[0]!.disposalPrice = 0;
    input.fixedAssets.push({
      ...input.fixedAssets[0]!,
      id: "asset-disposed",
      status: "disposed",
      disposalPrice: 5000,
    });

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.fixedAssets[0]).toMatchObject({
      status: "active",
      disposalDate: null,
      disposalPrice: null,
    });
    expect(normalized.fixedAssets[1]).toMatchObject({
      status: "disposed",
      disposalDate: "2026-12-01",
      disposalPrice: null,
    });
  });

  it("reads a blank version 1 entry localId as null", () => {
    const input = version1ArchiveInput();
    input.entries[0]!.localId = "";

    const normalized = normalizeArchiveImportInput(input);

    expect(normalized.entries[0]?.localId).toBeNull();
  });

  it("rejects fixed asset useful lives beyond the supported calculation range", () => {
    const input = validArchiveInput();
    input.fixedAssets[0]!.usefulLife = 101;

    expect(() => normalizeArchiveImportInput(input)).toThrow(
      /useful life must not exceed 100 years/,
    );
  });
});

type ArchiveOpeningView = {
  balanceLines: Array<{ id: string; accountId: string; amount: number }>;
  journals: Array<{
    id: string;
    description: string;
    lines: Array<{ id: string; amount: number }>;
  }>;
};

function archiveOpening(
  input: UnvalidatedFiscalPeriodArchive,
): ArchiveOpeningView {
  return input.fiscalPeriod.opening as ArchiveOpeningView;
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected function to throw");
}

function version1ArchiveInput(): UnvalidatedFiscalPeriodArchive {
  const input = validArchiveInput();
  const opening = archiveOpening(input);
  input.manifest.version = 1;
  input.fiscalPeriod.opening = {
    openingBalanceLines: opening.balanceLines,
    openingJournals: opening.journals,
  };
  return input;
}

function validArchiveInput(): UnvalidatedFiscalPeriodArchive {
  return {
    manifest: {
      format: "openkk.fiscal-period-archive",
      version: 2,
      createdAt: "2026-12-31T00:00:00.000Z",
      fiscalPeriodId: "period-1",
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    },
    fiscalPeriod: {
      id: "period-1",
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "post_closing",
      openingBalancesCompleted: true,
      documentsReceivedCompleted: true,
      opening: {
        balanceLines: [
          {
            id: "cash",
            accountId: "a:現金",
            amount: 1000,
          },
          {
            id: "capital",
            accountId: "l:元入金",
            amount: 1000,
          },
        ],
        journals: [
          {
            id: "carry-1",
            date: "2026-01-01",
            description: "再振替",
            businessRate: 1,
            lines: [
              {
                id: "carry-1-line-1",
                side: "debit",
                bookAccountId: "acct_cash",
                amount: 1000,
                partnerName: "",
                taxCategoryId: "",
                businessCategoryId: "",
              },
              {
                id: "carry-1-line-2",
                side: "credit",
                bookAccountId: "acct_sales",
                amount: 1000,
                partnerName: "",
                taxCategoryId: "",
                businessCategoryId: "",
              },
            ],
          },
        ],
      },
    },
    entries: [
      {
        id: "entry-1",
        fiscalPeriodId: "period-1",
        date: "2026-04-01",
        description: "売上",
        localId: null,
        businessRate: 1,
        lines: [
          {
            side: "debit",
            bookAccountId: "acct_cash",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "",
            businessCategoryId: "",
          },
          {
            side: "credit",
            bookAccountId: "acct_sales",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "",
            businessCategoryId: "",
          },
        ],
      },
    ],
    fixedAssets: [
      {
        fiscalPeriodId: "period-1",
        name: "PC",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 240000,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        businessRate: 0.5,
        bookAccountId: "acct_equipment",
        status: "sold",
        disposalDate: "2026-12-01",
        disposalPrice: 120000,
      },
    ],
    closings: [
      { fiscalPeriodId: "period-1", year: 2026, kind: "pre_closing" },
      { fiscalPeriodId: "period-1", year: 2026, kind: "closing" },
    ],
  };
}

function configureArchivePhase(
  input: UnvalidatedFiscalPeriodArchive,
  phase: "pre_opening" | "journalizing" | "pre_closing" | "post_closing",
) {
  input.fiscalPeriod.phase = phase;
  input.fiscalPeriod.openingBalancesCompleted =
    phase === "pre_closing" || phase === "post_closing";
  input.fiscalPeriod.documentsReceivedCompleted = phase === "post_closing";
  input.closings =
    phase === "pre_closing"
      ? [
          {
            fiscalPeriodId: "period-1",
            year: 2026,
            kind: "pre_closing",
          },
        ]
      : phase === "post_closing"
        ? [
            {
              fiscalPeriodId: "period-1",
              year: 2026,
              kind: "pre_closing",
            },
            {
              fiscalPeriodId: "period-1",
              year: 2026,
              kind: "closing",
            },
          ]
        : [];
}
