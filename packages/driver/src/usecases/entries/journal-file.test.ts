import { describe, expect, it } from "vitest";

import { FAKE_ACCOUNTS } from "../../../test-support/fake-backend.js";
import { entryRecord } from "../../../test-support/entry-record.js";
import {
  formatJournalExport,
  hasJournalTableChanges,
  planJournalImport,
} from "./journal-file.js";

const MASTER = {
  accounts: FAKE_ACCOUNTS,
  otherAccounts: [],
  taxCategories: [{ id: "tax_out_of_scope", name: "対象外" }],
  businessCategories: [{ id: "biz_none", name: "対象外" }],
};
const PERIOD = { id: "fp-1", startDate: "2026-01-01", endDate: "2026-12-31" };

const SALE = entryRecord({
  id: "entry-1",
  fiscalPeriodId: "fp-1",
  date: "2026-03-01",
  description: "売上",
  debit: "現金",
  debitType: "asset",
  debitAmount: "1,200",
  debitBookAccountId: "acct_cash",
  credit: "売上高",
  creditType: "revenue",
  creditAmount: "1,200",
  creditBookAccountId: "acct_sales",
  taxCategory: "対象外",
  debitTaxCategoryId: "tax_out_of_scope",
  creditTaxCategoryId: "tax_out_of_scope",
  businessCategory: "対象外",
  debitBusinessCategoryId: "biz_none",
  creditBusinessCategoryId: "biz_none",
});

const encode = (text: string) => new TextEncoder().encode(text);

describe("planJournalImport", () => {
  it("plans no change for the table that was just exported", () => {
    const csv = formatJournalExport("csv", [SALE], MASTER);

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(csv),
      fiscalPeriod: PERIOD,
      currentEntries: [SALE],
      master: MASTER,
    });

    expect(plan.kind).toBe("replace");
    if (plan.kind !== "replace") return;
    expect(hasJournalTableChanges(plan.changes)).toBe(false);
    expect(plan.changes.unchangedCount).toBe(1);
  });

  it("refuses to plan an overwrite while two of the current entries share an entry number", () => {
    const csv = formatJournalExport("csv", [SALE], MASTER);
    const copy = { ...SALE, id: "entry-2", localId: SALE.id };

    expect(() =>
      planJournalImport({
        fileKind: "csv",
        bytes: encode(csv),
        fiscalPeriod: PERIOD,
        currentEntries: [SALE, copy],
        master: MASTER,
      }),
    ).toThrow(
      expect.objectContaining({
        messageForUser:
          "仕訳番号「entry-1」の仕訳が 2 件あります。同じ仕訳を 2 回取り込んだときは、片方を消してから取り込んでください。",
      }),
    );
  });

  it("plans to remove entries that the table no longer has", () => {
    const csv = formatJournalExport("csv", [SALE], MASTER);

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(csv),
      fiscalPeriod: PERIOD,
      currentEntries: [SALE, { ...SALE, id: "entry-2" }],
      master: MASTER,
    });

    expect(plan.kind).toBe("replace");
    if (plan.kind !== "replace") return;
    expect(plan.changes.unchangedCount).toBe(1);
    expect(plan.changes.removed.map((entry) => entry.id)).toEqual(["entry-2"]);
  });

  it.each([
    [
      "a table with only the header",
      () => formatJournalExport("csv", [], MASTER),
    ],
    [
      "a table whose entry numbers belong to no entry of the period",
      () =>
        formatJournalExport(
          "csv",
          [{ ...SALE, id: "entry-from-elsewhere" }],
          MASTER,
        ),
    ],
  ])(
    "refuses to overwrite with %s, since it would remove every entry",
    (_, csv) => {
      expect(() =>
        planJournalImport({
          fileKind: "csv",
          bytes: encode(csv()),
          fiscalPeriod: PERIOD,
          currentEntries: [SALE],
          master: MASTER,
        }),
      ).toThrow(
        expect.objectContaining({
          messageForUser:
            "ファイルの仕訳番号が、この期間の仕訳と 1 つも合いません。上書きすると今の仕訳 1 件が全部消えるので、取り込みません。仕訳を追加するときは「仕訳番号」の列を消してから取り込んでください。",
        }),
      );
    },
  );

  it.each([
    [
      "an entry number longer than the backend takes",
      { 仕訳番号: "n".repeat(101) },
      "仕訳番号は 100 文字までです",
    ],
    [
      "a character the backend refuses",
      { 摘要: "売上\u0000" },
      "使えない文字 (U+0000) が含まれています",
    ],
    [
      "a custom category longer than the backend takes",
      { 税区分: "区".repeat(401) },
      "税区分・事業区分は 400 文字までです",
    ],
  ])(
    "reports %s on its row before changing anything",
    (_, override, message) => {
      const row: Record<string, string> = {
        日付: "2026-04-01",
        借方科目: "現金",
        借方金額: "500",
        貸方科目: "売上高",
        貸方金額: "500",
        摘要: "売上",
        取引先: "",
        事業割合: "100",
        税区分: "対象外",
        事業区分: "対象外",
        仕訳番号: "new-1",
        ...override,
      };
      const header = Object.keys(row);
      const csv = [
        header.join(","),
        header.map((name) => row[name]).join(","),
      ].join("\n");

      const plan = planJournalImport({
        fileKind: "csv",
        bytes: encode(csv),
        fiscalPeriod: PERIOD,
        currentEntries: [],
        master: MASTER,
      });

      expect(plan).toEqual({
        kind: "problems",
        problems: [{ rowNumber: 2, message }],
        problemCount: 1,
      });
    },
  );

  it("counts nothing as changed when its own export is taken back, even with spaces around the partner or empty categories", () => {
    const stored = {
      ...SALE,
      lines: SALE.lines.map((line) => ({
        ...line,
        partnerName: " B社　",
        taxCategoryId: "",
        taxCategoryName: null,
        businessCategoryId: "",
        businessCategoryName: null,
      })),
    };

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(formatJournalExport("csv", [stored], MASTER)),
      fiscalPeriod: PERIOD,
      currentEntries: [stored],
      master: MASTER,
    });

    expect(plan.kind).toBe("replace");
    if (plan.kind !== "replace") return;
    expect(hasJournalTableChanges(plan.changes)).toBe(false);
    expect(plan.changes.unchangedCount).toBe(1);
  });

  it("overwrites an empty period with a table whose entry numbers are new", () => {
    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(formatJournalExport("csv", [SALE], MASTER)),
      fiscalPeriod: PERIOD,
      currentEntries: [],
      master: MASTER,
    });

    expect(plan.kind).toBe("replace");
    if (plan.kind !== "replace") return;
    expect(plan.changes.added.map((entry) => entry.localId)).toEqual([
      "entry-1",
    ]);
  });

  it("only adds the rows of a CSV that has no entry number column, leaving the current entries alone", () => {
    const csv = [
      "日付,借方科目,借方金額,貸方科目,貸方金額,摘要",
      "2026-04-01,現金,500,売上高,500,明細から足す売上",
      "2026-04-02,現金,700,売上高,700,明細から足す売上 2",
    ].join("\n");

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(csv),
      fiscalPeriod: PERIOD,
      currentEntries: [SALE, { ...SALE, id: "entry-2" }],
      master: MASTER,
    });

    expect(plan.kind).toBe("add");
    if (plan.kind !== "add") return;
    expect(plan.entries.map((entry) => entry.description)).toEqual([
      "明細から足す売上",
      "明細から足す売上 2",
    ]);
    expect(plan.entries.map((entry) => entry.localId)).toEqual([null, null]);
  });

  it("reports the rows it cannot read instead of planning a change", () => {
    const csv = formatJournalExport("csv", [SALE], MASTER).replace(
      "2026-03-01",
      "2030-03-01",
    );

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: encode(csv),
      fiscalPeriod: PERIOD,
      currentEntries: [SALE],
      master: MASTER,
    });

    expect(plan).toEqual({
      kind: "problems",
      problems: [
        {
          rowNumber: 2,
          message:
            "日付 2030-03-01 が会計期間 (2026-01-01 〜 2026-12-31) の外です",
        },
      ],
      problemCount: 1,
    });
  });

  it("only appends entries from a JSON file", () => {
    const json = formatJournalExport("json", [SALE], MASTER);

    const plan = planJournalImport({
      fileKind: "json",
      bytes: encode(json),
      fiscalPeriod: PERIOD,
      currentEntries: [],
      master: MASTER,
    });

    expect(plan.kind).toBe("append");
    if (plan.kind !== "append") return;
    expect(plan.fromLegacyCsv).toBe(false);
    expect(plan.entries).toHaveLength(1);
  });
});
