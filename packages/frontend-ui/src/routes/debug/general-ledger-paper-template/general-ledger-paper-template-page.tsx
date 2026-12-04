"use client";

import { useMemo } from "react";

import { usePrintDocument } from "../../../bindings/index.js";
import { PreviewScaffold } from "../preview-scaffold.js";
import {
  buildGeneralLedgerBody,
  buildGeneralLedgerDocument,
  JOURNAL_EXAMPLE_BALANCE_SHEET,
  JOURNAL_EXAMPLE_PROFIT_AND_LOSS,
  JOURNAL_EXAMPLE_ENTRIES,
  JOURNAL_EXAMPLE_OPENING_BALANCE_LINES,
  PRINT_HEADING_EXAMPLE,
} from "@rubydogjp/openkk-driver";

export function GeneralLedgerPaperTemplatePage() {
  const printDocument = usePrintDocument();
  const bodyHtml = useMemo(
    () =>
      buildGeneralLedgerBody(
        JOURNAL_EXAMPLE_ENTRIES,
        JOURNAL_EXAMPLE_OPENING_BALANCE_LINES,
        JOURNAL_EXAMPLE_BALANCE_SHEET,
        JOURNAL_EXAMPLE_PROFIT_AND_LOSS,
        PRINT_HEADING_EXAMPLE,
      ),
    [],
  );

  return (
    <PreviewScaffold
      title="総勘定元帳 (テンプレート + 例の値)"
      bodyHtml={bodyHtml}
      onPrint={() =>
        printDocument(
          buildGeneralLedgerDocument(
            JOURNAL_EXAMPLE_ENTRIES,
            JOURNAL_EXAMPLE_OPENING_BALANCE_LINES,
            JOURNAL_EXAMPLE_BALANCE_SHEET,
            JOURNAL_EXAMPLE_PROFIT_AND_LOSS,
            PRINT_HEADING_EXAMPLE,
          ),
        )
      }
    />
  );
}
