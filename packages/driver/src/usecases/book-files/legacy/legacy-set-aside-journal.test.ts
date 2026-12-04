import { describe, expect, it } from "vitest";

import {
  fakeBackend,
  fakeFiscalPeriod,
} from "../../../../test-support/fake-backend.js";
import {
  formatJournalTableCsv,
  parseJournalTableCsv,
} from "../../../domain/index.js";
import { planJournalImport } from "../../entries/journal-file.js";
import {
  loadEntryRecords,
  loadJournalMaster,
} from "../../records/load-records.js";
import type { OpenkkLegacySetAsideFiscalPeriod } from "../book-files.js";
import { legacySetAsideJournal } from "./legacy-set-aside-journal.js";

const PERIOD = fakeFiscalPeriod({
  id: "fp-2026",
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  phase: "journalizing",
});

function pair(amount: number) {
  const line = (side: "debit" | "credit", bookAccountId: string) => ({
    side,
    bookAccountId,
    amount,
    partnerName: "",
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  });
  return [line("debit", "acct_cash"), line("credit", "acct_sales")];
}

const SET_ASIDE: OpenkkLegacySetAsideFiscalPeriod = {
  fiscalPeriodId: PERIOD.id,
  name: PERIOD.name,
  fixedAssetCount: 0,
  noticeClosed: false,
  entries: [
    {
      date: "2026-04-01",
      description: "",
      localId: "u-1",
      businessRate: 1,
      lines: pair(2_000),
    },
    {
      date: "2025-12-31",
      description: "年をまちがえた売上",
      localId: null,
      businessRate: 1,
      lines: pair(100.5),
    },
  ],
};

async function periodWithOneEntry() {
  const fake = fakeBackend();
  fake.fiscalPeriods.push(PERIOD);
  await fake.backend.entries.create(PERIOD.id, {
    date: "2026-03-01",
    description: "今ある仕訳",
    localId: "u-1",
    businessRate: 1,
    lines: pair(1_000),
  });
  return fake.backend;
}

describe("legacySetAsideJournal", () => {
  it("writes the entries set aside first, as they were, numbered apart from the entries of the period, and then every entry of the period", async () => {
    const backend = await periodWithOneEntry();

    const journal = await legacySetAsideJournal(backend, SET_ASIDE);

    expect(journal.fileName).toBe("2026年分_仕訳.csv");
    const rows = parseJournalTableCsv(journal.text);
    expect(
      rows.map((row) => [
        row.entryNumber,
        row.date,
        row.description,
        row.debitAmount,
      ]),
    ).toEqual([
      ["前の版-1", "2026-04-01", "", "2000"],
      ["前の版-2", "2025-12-31", "年をまちがえた売上", "100.5"],
      ["u-1", "2026-03-01", "今ある仕訳", "1000"],
    ]);
  });

  it("adds the entries set aside once they are fixed in the file, and leaves the entries of the period as they are", async () => {
    const backend = await periodWithOneEntry();
    const journal = await legacySetAsideJournal(backend, SET_ASIDE);
    const fixed = parseJournalTableCsv(journal.text).map((row) =>
      row.entryNumber === "前の版-1"
        ? { ...row, description: "摘要を入れた売上" }
        : row.entryNumber === "前の版-2"
          ? {
              ...row,
              date: "2026-01-05",
              debitAmount: "101",
              creditAmount: "101",
            }
          : row,
    );
    const master = await loadJournalMaster(backend, PERIOD.masterSetId);

    const plan = planJournalImport({
      fileKind: "csv",
      bytes: new TextEncoder().encode(formatJournalTableCsv(fixed)),
      fiscalPeriod: PERIOD,
      currentEntries: await loadEntryRecords(backend, PERIOD.id, master),
      master,
    });

    expect(plan.kind).toBe("replace");
    if (plan.kind !== "replace") return;
    expect(plan.changes.added.map((entry) => entry.description)).toEqual([
      "摘要を入れた売上",
      "年をまちがえた売上",
    ]);
    expect(plan.changes.changed).toEqual([]);
    expect(plan.changes.removed).toEqual([]);
    expect(plan.changes.unchangedCount).toBe(1);
  });

  it("writes an amount below 1 yen as it was stored, trims the stored numbers, gives a new number when the stored one is taken or too long, and counts the entries whose lines it writes with one partner and category", async () => {
    const backend = await periodWithOneEntry();
    const [debit, credit] = pair(500);

    const journal = await legacySetAsideJournal(backend, {
      ...SET_ASIDE,
      entries: [
        {
          date: "2026-05-01",
          description: "1 円未満の残った仕訳",
          localId: " u-1 ",
          businessRate: 1,
          lines: pair(100.0004),
        },
        {
          date: "2026-05-02",
          description: "前後に空白のある番号",
          localId: "  A-9 ",
          businessRate: 1,
          lines: pair(300),
        },
        {
          date: "2026-05-03",
          description: "長すぎる番号",
          localId: "N".repeat(101),
          businessRate: 1,
          lines: pair(400),
        },
        {
          date: "2025-12-31",
          description: "行ごとに取引先の違う仕訳",
          localId: null,
          businessRate: 1,
          lines: [
            { ...debit!, partnerName: "取引先A" },
            { ...credit!, partnerName: "取引先B" },
          ],
        },
      ],
    });

    const rows = parseJournalTableCsv(journal.text);
    expect(
      rows.map((row) => [row.entryNumber, row.debitAmount]).slice(0, 4),
    ).toEqual([
      ["前の版-1", "100.0004"],
      ["A-9", "300"],
      ["前の版-2", "400"],
      ["前の版-3", "500"],
    ]);
    expect(journal.entriesWithLineValuesCombined).toBe(1);
  });

  it("gives a new number to an entry set aside whose number is that of an entry of the period once the spaces around it are left out", async () => {
    const backend = await periodWithOneEntry();
    await backend.entries.create(PERIOD.id, {
      date: "2026-03-02",
      description: "前後に空白のある番号の仕訳",
      localId: " 12",
      businessRate: 1,
      lines: pair(700),
    });

    const journal = await legacySetAsideJournal(backend, {
      ...SET_ASIDE,
      entries: [{ ...SET_ASIDE.entries[0]!, localId: "12 " }],
    });

    expect(parseJournalTableCsv(journal.text)[0]?.entryNumber).toBe("前の版-1");
  });

  it("tells that the period is gone when it was removed", async () => {
    const backend = fakeBackend().backend;

    await expect(
      legacySetAsideJournal(backend, SET_ASIDE),
    ).rejects.toMatchObject({ messageForUser: "「2026年分」はもうありません" });
  });
});
