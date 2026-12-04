import {
  AppError,
  buildFinalClosingEntries,
  disposalsOutsideTheLedger,
  disposalsOutsideTheLedgerMessage,
  entryRecordToImportPayload,
  type EntryLineMaster,
  type FiscalPeriodReportInput,
} from "../../domain/index.js";
import type { EntryUpsertInput } from "../../ports/index.js";

export function buildFinalClosingPayload(
  input: FiscalPeriodReportInput,
  master: EntryLineMaster,
): EntryUpsertInput[] {
  const blocking = disposalsOutsideTheLedgerMessage(
    disposalsOutsideTheLedger(input.assets),
  );
  if (blocking != null) {
    throw new AppError({
      messageForDeveloper:
        "closing: fixed assets outside the ledger hold a recorded disposal the closing would not book",
      messageForUser: blocking,
      originalMessage: null,
      statusCode: null,
      code: null,
    });
  }
  return buildFinalClosingEntries(input).map((entry) =>
    entryRecordToImportPayload(entry, master),
  );
}
