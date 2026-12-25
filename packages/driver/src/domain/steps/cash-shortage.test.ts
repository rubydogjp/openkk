import { describe, expect, it } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import type { EntryRecord } from "../entries/entry-record.js";
import { cashShortageMessage, firstCashShortage } from "./cash-shortage.js";

const OPENING_CASH = { id: "cash", accountId: "a:現金", amount: 10_000 };

function shortageOf(
  entries: EntryRecord[],
  balanceLines: Array<{ id: string; accountId: string; amount: number }> = [
    OPENING_CASH,
  ],
) {
  return firstCashShortage({
    fiscalPeriod: {
      id: "fp-1",
      name: "2026年分",
      phase: "journalizing",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      masterSetId: "jp-2026",
      opening: { balanceLines },
    },
    entries,
    assets: [],
    carryovers: [],
  });
}

function paid(date: string, amount: string, account = "現金"): EntryRecord {
  return entryRecord({
    id: `paid-${date}-${account}`,
    date,
    debit: "消耗品費",
    debitType: "expense",
    debitAmount: amount,
    credit: account,
    creditAmount: amount,
  });
}

function received(date: string, amount: string): EntryRecord {
  return entryRecord({
    id: `received-${date}`,
    date,
    debit: "現金",
    debitAmount: amount,
    credit: "普通預金",
    creditAmount: amount,
  });
}

describe("firstCashShortage", () => {
  it("finds the first day that ends with negative cash, even when the cash recovers by the end of the period", () => {
    expect(
      shortageOf([
        received("2026-06-01", "50,000"),
        paid("2026-05-10", "15,000"),
        paid("2026-05-20", "1,000"),
      ]),
    ).toEqual({ date: "2026-05-10", balance: -5_000 });
  });

  it("finds none when the cash of a day covers its payments, down to zero", () => {
    expect(
      shortageOf([
        paid("2026-05-10", "15,000"),
        received("2026-05-10", "5,000"),
      ]),
    ).toBeNull();
  });

  it("counts 小口現金 together with 現金, as the balance sheet does", () => {
    expect(shortageOf([paid("2026-05-10", "10,000", "小口現金")])).toBeNull();
    expect(shortageOf([paid("2026-05-10", "10,001", "小口現金")])).toEqual({
      date: "2026-05-10",
      balance: -1,
    });
  });

  it("finds a negative cash carried over from the previous period", () => {
    expect(
      shortageOf([], [{ id: "cash", accountId: "l:現金", amount: 3_000 }]),
    ).toEqual({ date: "2026-01-01", balance: -3_000 });
  });
});

describe("cashShortageMessage", () => {
  it("tells the day and the balance", () => {
    expect(cashShortageMessage({ date: "2026-05-10", balance: -5_000 })).toBe(
      "現金の残高が 2026-05-10 に △5,000 円になります。入金の記録の不足や、支払いの重複がないか確認してください。",
    );
  });
});
