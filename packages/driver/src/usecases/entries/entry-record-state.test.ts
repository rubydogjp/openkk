import { describe, expect, it } from "vitest";

import {
  removeEntryRecord,
  replaceFiscalPeriodEntryRecords,
  upsertEntryRecord,
} from "./entry-record-state.js";
import type {
  BookAccountType,
  EntryLine,
  EntryRecord,
} from "../../domain/index.js";

type EntryInput = Partial<
  Omit<EntryRecord, "lines"> & {
    lines: EntryLine[];
    debit: string;
    debitType: BookAccountType;
    debitAmount: string;
    credit: string;
    creditType: BookAccountType;
    creditAmount: string;
    partner: string;
    taxCategory: string;
    businessCategory: string;
    debitBookAccountId: string | null;
    creditBookAccountId: string | null;
  }
>;

function entry(input: EntryInput = {}): EntryRecord {
  const partner = input.partner ?? "";
  const taxCategory = input.taxCategory ?? "課税 10%";
  const businessCategory = input.businessCategory ?? "第5種（サービス業等）";
  const line = (side: EntryLine["side"]): EntryLine => {
    const debit = side === "debit";
    return {
      id: null,
      side,
      accountName: debit ? (input.debit ?? "仕入") : (input.credit ?? "未払金"),
      accountType: debit
        ? (input.debitType ?? "cost_of_sales")
        : (input.creditType ?? "liability"),
      amount: debit
        ? (input.debitAmount ?? "10,000")
        : (input.creditAmount ?? "10,000"),
      bookAccountId: debit
        ? (input.debitBookAccountId ?? null)
        : (input.creditBookAccountId ?? null),
      partnerName: partner,
      taxCategoryId: null,
      taxCategoryName: taxCategory,
      businessCategoryId: null,
      businessCategoryName: businessCategory,
    };
  };
  return {
    id: input.id ?? "entry-1",
    fiscalPeriodId: input.fiscalPeriodId ?? "fp-1",
    date: input.date ?? "2026-09-05",
    weekday: input.weekday ?? "土",
    description: input.description ?? "テスト仕訳",
    businessRate: input.businessRate ?? 1,
    localId: input.localId ?? null,
    lines: input.lines ?? [line("debit"), line("credit")],
  };
}

describe("replaceFiscalPeriodEntryRecords", () => {
  it("replaces only the loaded fiscal period entries", () => {
    const current = [
      entry({ id: "old-fp-1", fiscalPeriodId: "fp-1" }),
      entry({ id: "keep-fp-2", fiscalPeriodId: "fp-2" }),
    ];
    const next = [entry({ id: "new-fp-1", fiscalPeriodId: "fp-1" })];

    expect(replaceFiscalPeriodEntryRecords(current, "fp-1", next)).toEqual([
      current[1],
      next[0],
    ]);
  });
});

describe("removeEntryRecord", () => {
  it("removes only the requested entry", () => {
    const current = [
      entry({ id: "entry-1", fiscalPeriodId: "fp-1" }),
      entry({ id: "entry-2", fiscalPeriodId: "fp-1" }),
    ];

    expect(removeEntryRecord(current, "entry-1")).toEqual([current[1]]);
  });

  it("leaves records unchanged when the entry is absent", () => {
    const current = [entry({ id: "entry-1", fiscalPeriodId: "fp-1" })];

    expect(removeEntryRecord(current, "missing")).toEqual(current);
  });
});

describe("upsertEntryRecord", () => {
  it("replaces an existing record instead of duplicating an async result", () => {
    const current = [entry({ id: "entry-1", description: "old" })];
    const next = entry({ id: "entry-1", description: "new" });

    expect(upsertEntryRecord(current, next)).toEqual([next]);
  });

  it("keeps a replaced record where it was, so a saved entry does not move to the end of its day", () => {
    const current = [
      entry({ id: "entry-1", description: "first" }),
      entry({ id: "entry-2", description: "second" }),
    ];
    const next = entry({ id: "entry-1", description: "edited" });

    expect(upsertEntryRecord(current, next)).toEqual([next, current[1]]);
  });

  it("appends a previously unseen record", () => {
    const current = [entry({ id: "entry-1" })];
    const next = entry({ id: "entry-2" });

    expect(upsertEntryRecord(current, next)).toEqual([current[0], next]);
  });
});
