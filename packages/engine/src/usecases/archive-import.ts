import {
  assertDateRange,
  assertEntryMatchesRules,
  assertFiscalPeriodArchiveSize,
  assertFiscalPeriodClosingRecords,
  assertFiscalPeriodLifecycleFlags,
  assertFixedAssetMatchesRules,
  assertIsoDate,
  assertNonNegativeSafeInteger,
  assertOpeningMatchesRules,
  assertPositiveInteger,
  assertUniqueStrings,
  assertUnitRate,
  businessRateOnTheUnit,
  engineNotFoundError,
  engineValidationError,
  type EntrySide,
  type FiscalPeriodOpening,
  type FiscalPeriodPhase,
  FIXED_ASSET_ACQUISITION_PAYMENT_SOURCES,
  FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS,
  type FixedAssetStatus,
  LEGACY_RECORDS_MASTER_SET_ID,
  legacyFixedAssetTerms,
  requireObject,
  withoutClosingGeneratedEntriesBeforeClosing,
} from "../domain/index.js";
import { openingWithoutLegacyDraftJournals } from "../domain/legacy/legacy-draft-opening-journal.js";
import type {
  EntryDbUpsertInput,
  FiscalPeriodArchiveDbImportInput,
  FixedAssetDbAcquisitionPaidFrom,
  FixedAssetDbDisposalProceedsTo,
  FixedAssetDbImportInput,
} from "../ports/index.js";
import { migrateLegacyArchiveV1 } from "./legacy/legacy-archive-import-v1.js";

type FiscalPeriodArchiveVersion = 1 | 2;

export type UnvalidatedFiscalPeriodArchive = {
  manifest: Record<string, unknown>;
  fiscalPeriod: Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
  closings: Array<Record<string, unknown>>;
};

export type FiscalPeriodArchiveContent = {
  fiscalPeriod: Record<string, unknown>;
  entries: unknown[];
  fixedAssets: unknown[];
  closings: unknown[];
};

export function archiveEntryIndexesOf(
  input: UnvalidatedFiscalPeriodArchive,
  entryIds: ReadonlyArray<string>,
): number[] {
  const entries = requireArrayValue(
    requireObject(input, "archive").entries,
    "archive entries",
  );
  return entryIds.map((id) => {
    const index = entries.findIndex(
      (entry) =>
        typeof entry === "object" &&
        entry != null &&
        (entry as Record<string, unknown>).id === id,
    );
    if (index < 0) {
      throw engineNotFoundError(
        `Reversal entry ${id} not found in the archive`,
      );
    }
    return index;
  });
}

export function normalizeArchiveImportInput(
  input: UnvalidatedFiscalPeriodArchive,
): FiscalPeriodArchiveDbImportInput {
  const archive = requireObject(input, "archive");
  const manifest = requireObject(archive.manifest, "archive manifest");
  const sourceFiscalPeriod = requireObject(
    archive.fiscalPeriod,
    "archive fiscalPeriod",
  );
  const sourceEntries = requireArrayValue(archive.entries, "archive entries");
  const sourceFixedAssets = requireArrayValue(
    archive.fixedAssets,
    "archive fixedAssets",
  );
  const sourceClosings = requireArrayValue(
    archive.closings,
    "archive closings",
  );
  assertFiscalPeriodArchiveSize([
    manifest,
    sourceFiscalPeriod,
    sourceEntries,
    sourceFixedAssets,
    sourceClosings,
  ]);
  if (sourceClosings.length > 2) {
    throw engineValidationError(
      "archive closings exceeds the 2 item limit",
      null,
    );
  }
  const manifestFiscalPeriodId = requireNonBlankString(
    manifest.fiscalPeriodId,
    "archive manifest.fiscalPeriodId",
  );
  const sourceId = requireNonBlankString(
    sourceFiscalPeriod.id,
    "archive fiscalPeriod.id",
  );
  if (sourceId !== manifestFiscalPeriodId) {
    throw engineValidationError(
      "archive fiscalPeriod id does not match manifest",
      null,
    );
  }
  if (manifest.format !== "openkk.fiscal-period-archive") {
    throw engineValidationError("archive manifest.format is invalid", null);
  }
  const archiveVersion = requireArchiveVersion(manifest.version);
  const content: FiscalPeriodArchiveContent = {
    fiscalPeriod: sourceFiscalPeriod,
    entries: sourceEntries,
    fixedAssets: sourceFixedAssets,
    closings: sourceClosings,
  };
  const { fiscalPeriod, entries, fixedAssets, closings } =
    archiveVersion === 1 ? migrateLegacyArchiveV1(content) : content;
  const startDate = requireIsoDate(
    fiscalPeriod.startDate,
    "archive fiscalPeriod.startDate",
  );
  const endDate = requireIsoDate(
    fiscalPeriod.endDate,
    "archive fiscalPeriod.endDate",
  );
  assertDateRange(startDate, endDate, "archive fiscalPeriod");
  const periodName = requireNonBlankString(
    fiscalPeriod.name,
    "archive fiscalPeriod.name",
  );
  if (
    manifest.name !== periodName ||
    manifest.startDate !== startDate ||
    manifest.endDate !== endDate
  ) {
    throw engineValidationError(
      "archive manifest fiscal-period metadata does not match fiscalPeriod",
      null,
    );
  }
  const normalizedClosings = closings.map((closing) =>
    normalizeArchivedClosing(
      requireObject(closing, "archive closing"),
      sourceId,
    ),
  );
  const expectedClosingYear = Number(endDate.slice(0, 4));
  for (const closing of normalizedClosings) {
    if (closing.year !== expectedClosingYear) {
      throw engineValidationError(
        `archive closing.year must match fiscal period end year ${expectedClosingYear}`,
        null,
      );
    }
  }
  assertUniqueStrings(
    normalizedClosings.map((closing) => `${closing.kind}:${closing.year}`),
    "archive closing",
    null,
  );
  const normalizedEntries = entries.map((entry) =>
    normalizeArchivedEntry(
      requireObject(entry, "archive entry"),
      startDate,
      endDate,
      sourceId,
    ),
  );
  assertUniqueStrings(
    normalizedEntries
      .map((entry) => entry.localId)
      .filter((localId) => localId != null),
    "archive entry.localId",
    null,
  );
  const phase = normalizeFiscalPeriodPhase(fiscalPeriod.phase);
  const keptEntries = withoutClosingGeneratedEntriesBeforeClosing(
    phase,
    normalizedEntries,
  );
  const openingBalancesCompleted = requireBoolean(
    fiscalPeriod.openingBalancesCompleted,
    "archive fiscalPeriod.openingBalancesCompleted",
  );
  const documentsReceivedCompleted = requireBoolean(
    fiscalPeriod.documentsReceivedCompleted,
    "archive fiscalPeriod.documentsReceivedCompleted",
  );
  const normalizedOpening = normalizeArchivedOpening(
    fiscalPeriod.opening,
    { startDate, endDate },
    openingBalancesCompleted,
  );
  const masterSetId =
    normalizeArchivedMasterSetId(fiscalPeriod.masterSetId) ??
    LEGACY_RECORDS_MASTER_SET_ID;
  const normalizedFixedAssets = fixedAssets.map((fixedAsset) =>
    normalizeArchivedFixedAsset(
      requireObject(fixedAsset, "archive fixedAsset"),
      {
        startDate,
        endDate,
        masterSetId,
      },
      sourceId,
    ),
  );
  assertFiscalPeriodLifecycleFlags(
    { phase, openingBalancesCompleted, documentsReceivedCompleted },
    "archive",
  );
  assertFiscalPeriodClosingRecords(
    phase,
    {
      hasPreClosing: normalizedClosings.some(
        (closing) => closing.kind === "pre_closing",
      ),
      hasClosing: normalizedClosings.some(
        (closing) => closing.kind === "closing",
      ),
    },
    "archive",
  );
  return {
    fiscalPeriod: {
      name: periodName,
      startDate,
      endDate,
      phase,
      openingBalancesCompleted,
      documentsReceivedCompleted,
      masterSetId,
      opening: normalizedOpening,
    },
    entries: keptEntries,
    fixedAssets: normalizedFixedAssets,
  };
}

function normalizeArchivedMasterSetId(value: unknown): string | null {
  if (value == null) return null;
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value !== value.trim()
  ) {
    throw engineValidationError(
      "archive fiscalPeriod.masterSetId is invalid",
      null,
    );
  }
  return value;
}

function normalizeFiscalPeriodPhase(value: unknown): FiscalPeriodPhase {
  if (
    value === "pre_opening" ||
    value === "journalizing" ||
    value === "pre_closing" ||
    value === "post_closing"
  ) {
    return value;
  }
  throw engineValidationError("archive fiscalPeriod.phase is invalid", null);
}

function normalizeArchivedOpening(
  archived: unknown,
  period: { startDate: string; endDate: string },
  completed: boolean,
): FiscalPeriodOpening {
  const value = openingWithoutLegacyDraftJournals(archived);
  assertOpeningMatchesRules(value, period, "archive opening", {
    completed: false,
  });
  const opening: FiscalPeriodOpening = {
    balanceLines: value.balanceLines.map((line) => ({
      id: line.id,
      accountId: line.accountId,
      amount: line.amount,
    })),
    journals: value.journals.map((journal) => ({
      id: journal.id,
      date: journal.date,
      description: journal.description,
      businessRate: businessRateOnTheUnit(journal.businessRate),
      lines: journal.lines.map((line) => ({
        id: line.id,
        side: line.side,
        bookAccountId: line.bookAccountId,
        amount: line.amount,
        partnerName: line.partnerName,
        taxCategoryId: line.taxCategoryId,
        businessCategoryId: line.businessCategoryId,
      })),
    })),
  };
  assertOpeningMatchesRules(opening, period, "archive opening", { completed });
  return opening;
}

function normalizeArchivedEntry(
  value: Record<string, unknown>,
  periodStartDate: string,
  periodEndDate: string,
  sourceFiscalPeriodId: string,
): EntryDbUpsertInput {
  assertSourceFiscalPeriodId(
    value.fiscalPeriodId,
    sourceFiscalPeriodId,
    "archive entry.fiscalPeriodId",
  );
  const date = requireIsoDate(value.date, "archive entry.date");
  const description = requireNonBlankString(
    value.description,
    "archive entry.description",
  );
  const localId = requireNullableString(value.localId, "archive entry.localId");
  const businessRate = requireBusinessRateOnTheUnit(
    value.businessRate,
    "archive entry.businessRate",
  );
  const lines = requireArrayValue(value.lines, "archive entry.lines").map(
    (line) => {
      const item = requireObject(line, "archive entry.line");
      return {
        side: normalizeSide(item.side),
        bookAccountId: requireNonBlankString(
          item.bookAccountId,
          "archive entry.line.bookAccountId",
        ),
        amount: requireNonNegativeSafeInteger(
          item.amount,
          "archive entry.line.amount",
        ),
        partnerName: requireString(
          item.partnerName,
          "archive entry.line.partnerName",
        ),
        taxCategoryId: requireString(
          item.taxCategoryId,
          "archive entry.line.taxCategoryId",
        ),
        businessCategoryId: requireString(
          item.businessCategoryId,
          "archive entry.line.businessCategoryId",
        ),
      };
    },
  );
  const entry = { date, description, localId, businessRate, lines };
  assertEntryMatchesRules(
    entry,
    { startDate: periodStartDate, endDate: periodEndDate },
    "archive entry",
  );
  return entry;
}

function normalizeArchivedFixedAsset(
  value: Record<string, unknown>,
  period: { startDate: string; endDate: string; masterSetId: string },
  sourceFiscalPeriodId: string,
): FixedAssetDbImportInput {
  assertSourceFiscalPeriodId(
    value.fiscalPeriodId,
    sourceFiscalPeriodId,
    "archive fixedAsset.fiscalPeriodId",
  );
  const acquisitionDate = requireIsoDate(
    value.acquisitionDate,
    "archive fixedAsset.acquisitionDate",
  );
  const status = normalizeFixedAssetStatus(
    requireString(value.status, "archive fixedAsset.status"),
  );
  if (value.depreciationMethod !== "straight_line") {
    throw engineValidationError(
      "archive fixedAsset.depreciationMethod is invalid",
      null,
    );
  }
  const disposalDate =
    value.disposalDate === null
      ? null
      : requireIsoDate(value.disposalDate, "archive fixedAsset.disposalDate");
  const disposalPrice =
    value.disposalPrice === null
      ? null
      : requireNonNegativeSafeInteger(
          value.disposalPrice,
          "archive fixedAsset.disposalPrice",
        );
  const bookAccountId = requireNonBlankString(
    value.bookAccountId,
    "archive fixedAsset.bookAccountId",
  );
  const acquisitionCost = requirePositiveInteger(
    value.acquisitionCost,
    "archive fixedAsset.acquisitionCost",
  );
  const usefulLife = requirePositiveInteger(
    value.usefulLife,
    "archive fixedAsset.usefulLife",
  );
  const depreciationTerms =
    value.depreciationRate === undefined
      ? legacyFixedAssetTerms(
          {
            acquisitionDate,
            acquisitionCost,
            usefulLife,
            status,
            disposalDate,
            bookAccountId,
          },
          period,
        )
      : {
          depreciationRate: value.depreciationRate as number,
          openingBookValue: value.openingBookValue as number | null,
          status,
        };
  const fixedAsset: FixedAssetDbImportInput = {
    name: requireNonBlankString(value.name, "archive fixedAsset.name"),
    acquisitionDate,
    acquisitionCost,
    acquisitionPaidFrom: archiveAcquisitionPaidFrom(value.acquisitionPaidFrom),
    usefulLife,
    depreciationMethod: "straight_line",
    depreciationRate: depreciationTerms.depreciationRate,
    openingBookValue: depreciationTerms.openingBookValue,
    businessRate: requireBusinessRateOnTheUnit(
      value.businessRate,
      "archive fixedAsset.businessRate",
    ),
    status: depreciationTerms.status,
    disposalDate,
    disposalPrice,
    disposalProceedsTo: archiveDisposalProceedsTo(value.disposalProceedsTo),
    bookAccountId,
  };
  assertFixedAssetMatchesRules(fixedAsset, period);
  return fixedAsset;
}

function normalizeArchivedClosing(
  value: Record<string, unknown>,
  sourceFiscalPeriodId: string,
) {
  assertSourceFiscalPeriodId(
    value.fiscalPeriodId,
    sourceFiscalPeriodId,
    "archive closing.fiscalPeriodId",
  );
  if (value.kind !== "pre_closing" && value.kind !== "closing") {
    throw engineValidationError("archive closing.kind is invalid", null);
  }
  return {
    year: requirePositiveInteger(value.year, "archive closing.year"),
    kind: value.kind,
  };
}

function assertSourceFiscalPeriodId(
  value: unknown,
  sourceFiscalPeriodId: string,
  label: string,
): void {
  const id = requireNonBlankString(value, label);
  if (id !== sourceFiscalPeriodId) {
    throw engineValidationError(
      `${label} does not match archive fiscalPeriod`,
      null,
    );
  }
}

function normalizeSide(value: unknown): EntrySide {
  if (value === "debit" || value === "credit") return value;
  throw engineValidationError("archive line side is invalid", null);
}

function normalizeFixedAssetStatus(value: string): FixedAssetStatus {
  if (
    value === "active" ||
    value === "sold" ||
    value === "disposed" ||
    value === "retired"
  ) {
    return value;
  }
  throw engineValidationError("archive fixedAsset.status is invalid", null);
}

function requireArrayValue(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw engineValidationError(`${label} must be an array`, null);
  }
  return value;
}

function requireNonBlankString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw engineValidationError(`${label} must be a string`, null);
  }
  if (value.trim() === "") {
    throw engineValidationError(`${label} is required`, null);
  }
  return value;
}

function requireNullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw engineValidationError(`${label} must be a string or null`, null);
  }
  if (value.trim() === "") {
    throw engineValidationError(`${label} must not be blank`, null);
  }
  return value;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw engineValidationError(`${label} must be a string`, null);
  }
  return value;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw engineValidationError(`${label} must be a boolean`, null);
  }
  return value;
}

function requireNonNegativeSafeInteger(value: unknown, label: string): number {
  assertNonNegativeSafeInteger(value, label);
  return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
  assertPositiveInteger(value, label);
  return value;
}

function requireBusinessRateOnTheUnit(value: unknown, label: string): number {
  assertUnitRate(value, label);
  return businessRateOnTheUnit(value);
}

function requireIsoDate(value: unknown, label: string): string {
  const text = requireNonBlankString(value, label);
  assertIsoDate(text, label);
  return text;
}

function requireArchiveVersion(value: unknown): FiscalPeriodArchiveVersion {
  if (value === 1 || value === 2) return value;
  throw engineValidationError(
    "archive manifest.version is not supported",
    null,
  );
}

function archiveAcquisitionPaidFrom(
  value: unknown,
): FixedAssetDbAcquisitionPaidFrom | null {
  if (value === undefined || value === null) return null;
  const source = FIXED_ASSET_ACQUISITION_PAYMENT_SOURCES.find(
    (candidate) => candidate === value,
  );
  if (source == null) {
    throw engineValidationError(
      "archive fixedAsset.acquisitionPaidFrom is invalid",
      null,
    );
  }
  return source;
}

function archiveDisposalProceedsTo(
  value: unknown,
): FixedAssetDbDisposalProceedsTo | null {
  if (value === undefined || value === null) return null;
  const destination = FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS.find(
    (candidate) => candidate === value,
  );
  if (destination == null) {
    throw engineValidationError(
      "archive fixedAsset.disposalProceedsTo is invalid",
      null,
    );
  }
  return destination;
}
