import {
  assertEntryLinesShareValues,
  assertEntryMatchesRules,
  assertEntryNumberLength,
  assertEntryNumberNotReservedForClosing,
  assertTextFieldLength,
} from "@rubydogjp/openkk-engine";
import type {
  EntryApiRecord,
  EntryUpsertInput,
  FiscalPeriodApiRecord,
} from "./contract.js";

const LINE_TEXT_FIELDS = [
  ["partnerName", "Entry line partner"],
  ["taxCategoryId", "Entry line tax category"],
  ["businessCategoryId", "Entry line business category"],
] as const;

export function assertEditableEntryInput(
  input: unknown,
  period: FiscalPeriodApiRecord,
  existing: EntryApiRecord | null,
): asserts input is EntryUpsertInput {
  assertEntryMatchesRules(input, period, "Entry");
  assertEntryNumberNotReservedForClosing(input.localId, "Entry");
  if (input.localId !== existing?.localId) {
    assertEntryNumberLength(input.localId, "Entry localId");
  }
  assertEntryLinesShareValues(input.lines);
  if (input.description !== existing?.description) {
    assertTextFieldLength(input.description, "Entry description");
  }
  for (const line of input.lines) {
    for (const [field, label] of LINE_TEXT_FIELDS) {
      if (!existing?.lines.some((saved) => saved[field] === line[field])) {
        assertTextFieldLength(line[field], label);
      }
    }
  }
}
