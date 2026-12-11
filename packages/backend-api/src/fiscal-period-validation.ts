import {
  assertKnownMasterSetId,
  assertDateRange,
  assertNonBlankString,
  assertOpeningMatchesRules,
  assertUniqueReversalEntryIds,
  openingJournalsWithinDates,
  MAX_ENTRY_IMPORT_ITEMS,
  PURGED_FISCAL_PERIOD_MESSAGE,
  requireObject,
  engineConflictError,
  engineValidationError,
  assertFiscalPeriodWithinAYear,
} from "@rubydogjp/openkk-engine";
import type {
  FiscalPeriodApiPhase,
  FiscalPeriodApiRecord,
  FiscalPeriodCreateInput,
  FiscalPeriodNextCreateInput,
  FiscalPeriodCarryoverApplyInput,
  FiscalPeriodCarryoverFromArchiveApplyInput,
  FiscalPeriodPatchInput,
} from "./contract.js";
import {
  assertNonBlankTextField,
  assertOptionalBoolean,
  assertString,
  assertTextFieldChange,
} from "./common-validation.js";

export function assertPeriodDataAvailable(
  period: FiscalPeriodApiRecord,
  operation: string,
): void {
  if (period.archiveStatus === "purged") {
    throw engineConflictError(
      `Fiscal period ${period.id} cannot ${operation} after its data was purged`,
      PURGED_FISCAL_PERIOD_MESSAGE,
    );
  }
}

export function assertPeriodPhase(
  period: FiscalPeriodApiRecord,
  expectedPhase: FiscalPeriodApiPhase,
  operation: string,
): void {
  assertPeriodPhaseOneOf(period, [expectedPhase], operation);
}

export function assertPeriodPhaseOneOf(
  period: FiscalPeriodApiRecord,
  expectedPhases: FiscalPeriodApiPhase[],
  operation: string,
): void {
  assertPeriodDataAvailable(period, operation);
  if (!expectedPhases.includes(period.phase)) {
    throw engineConflictError(
      `Fiscal period ${period.id} cannot ${operation} from phase ${period.phase}`,
      "会計期間の状態が変わったため、この操作はできません。画面を読み込み直してください。",
    );
  }
}

export function assertFiscalPeriodCreateInput(
  input: unknown,
): asserts input is FiscalPeriodCreateInput {
  const value = requireObject(input, "Fiscal period input");
  assertNonBlankTextField(value.name, "Fiscal period name");
  assertDateRange(value.startDate, value.endDate, "Fiscal period");
  assertFiscalPeriodWithinAYear(value.startDate, value.endDate);
}

export function assertFiscalPeriodNextCreateInput(
  input: unknown,
): asserts input is FiscalPeriodNextCreateInput {
  assertFiscalPeriodCreateInput(input);
  const value = requireObject(input, "Fiscal period input");
  assertNonBlankString(value.sourceFiscalPeriodId, "Source fiscal period id");
  if (
    typeof value.carryBalances !== "boolean" ||
    typeof value.carryFixedAssets !== "boolean"
  ) {
    throw engineValidationError("Carryover options must be booleans", null);
  }
  if (
    !Array.isArray(value.reversalEntryIds) ||
    value.reversalEntryIds.length > MAX_ENTRY_IMPORT_ITEMS
  ) {
    throw engineValidationError(
      "Reversal entry ids must be a bounded array",
      null,
    );
  }
  assertUniqueReversalEntryIds(value.reversalEntryIds);
}

export function assertFiscalPeriodCarryoverApplyInput(
  input: unknown,
): asserts input is FiscalPeriodCarryoverApplyInput {
  const value = requireObject(input, "Carryover input");
  assertNonBlankString(value.sourceFiscalPeriodId, "Source fiscal period id");
  if (
    typeof value.carryBalances !== "boolean" ||
    typeof value.carryFixedAssets !== "boolean"
  ) {
    throw engineValidationError("Carryover options must be booleans", null);
  }
  assertReversalEntryIdsInput(value.reversalEntryIds);
  if (
    !value.carryBalances &&
    !value.carryFixedAssets &&
    value.reversalEntryIds === null
  ) {
    throw engineValidationError(
      "Carryover requires at least one item",
      "引き継ぐ項目を選んでください",
    );
  }
}

function assertReversalEntryIdsInput(reversalEntryIds: unknown): void {
  if (reversalEntryIds === null) return;
  if (
    !Array.isArray(reversalEntryIds) ||
    reversalEntryIds.length > MAX_ENTRY_IMPORT_ITEMS
  ) {
    throw engineValidationError(
      "Reversal entry ids must be null or a bounded array",
      null,
    );
  }
  assertUniqueReversalEntryIds(reversalEntryIds);
}

export function assertFiscalPeriodCarryoverFromArchiveApplyInput(
  input: unknown,
): asserts input is FiscalPeriodCarryoverFromArchiveApplyInput {
  const value = requireObject(input, "Carryover input");
  requireObject(value.archive, "Carryover archive");
  if (
    typeof value.carryBalances !== "boolean" ||
    typeof value.carryFixedAssets !== "boolean"
  ) {
    throw engineValidationError("Carryover options must be booleans", null);
  }
  assertReversalEntryIdsInput(value.reversalEntryIds);
  if (
    !value.carryBalances &&
    !value.carryFixedAssets &&
    value.reversalEntryIds === null
  ) {
    throw engineValidationError(
      "Carryover requires at least one item",
      "引き継ぐ項目を選んでください",
    );
  }
}

export function assertFiscalPeriodPatchWritesNoOpening(patch: unknown): void {
  const value = requireObject(patch, "Fiscal period patch");
  if (value.opening !== undefined) {
    throw engineValidationError(
      "Fiscal period patch cannot write opening; send openingBalanceLines",
      null,
    );
  }
}

export function assertFiscalPeriodPatchInput(
  current: FiscalPeriodApiRecord,
  patch: unknown,
): asserts patch is FiscalPeriodPatchInput {
  const value = requireObject(patch, "Fiscal period patch");
  if (value.name !== undefined) {
    assertNonBlankString(value.name, "Fiscal period name");
    assertTextFieldChange(value.name, current.name, "Fiscal period name");
  }
  if (value.startDate !== undefined) {
    assertString(value.startDate, "Fiscal period start date");
  }
  if (value.endDate !== undefined) {
    assertString(value.endDate, "Fiscal period end date");
  }
  assertOptionalBoolean(
    value.openingBalancesCompleted,
    "Fiscal period openingBalancesCompleted",
  );
  assertOptionalBoolean(
    value.documentsReceivedCompleted,
    "Fiscal period documentsReceivedCompleted",
  );
  if (value.masterSetId !== undefined) {
    assertKnownMasterSetId(value.masterSetId);
  }
  const startDate =
    value.startDate === undefined ? current.startDate : value.startDate;
  const endDate = value.endDate === undefined ? current.endDate : value.endDate;
  assertDateRange(startDate, endDate, "Fiscal period");
  if (startDate !== current.startDate || endDate !== current.endDate) {
    assertFiscalPeriodWithinAYear(startDate, endDate);
  }
  const opening = {
    balanceLines:
      value.openingBalanceLines === undefined
        ? current.opening.balanceLines
        : value.openingBalanceLines,
    journals: openingJournalsWithinDates(current.opening.journals, {
      startDate,
      endDate,
    }),
  };
  assertOpeningMatchesRules(opening, { startDate, endDate }, "Opening", {
    completed:
      typeof value.openingBalancesCompleted === "boolean"
        ? value.openingBalancesCompleted
        : current.openingBalancesCompleted,
  });
}
