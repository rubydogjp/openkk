import { describe, expect, it } from "vitest";

import type { EntryRecord } from "@rubydogjp/openkk-driver";

import {
  entryFormContent,
  entryFormStateToEntryDraft,
  entryRecordToDraft,
  entryToFormState,
} from "./entry-edit-model.js";

describe("entry edit model", () => {
  it("uses null for missing sides of an empty draft", () => {
    const state = entryToFormState(
      {
        date: "2026-01-01",
        description: "",
        businessRateInput: "100",
        businessRate: 1,
        lines: [],
      },
      () => "pair-1",
    );

    expect(state.pairs[0]).toMatchObject({
      debitLineId: null,
      debitAccountId: null,
      creditLineId: null,
      creditAccountId: null,
    });
  });

  it("reads a form as unchanged when only the way an amount is written differs", () => {
    const state = entryToFormState(
      {
        date: "2026-01-01",
        description: "",
        businessRateInput: "100",
        businessRate: 1,
        lines: [],
      },
      () => "pair-1",
    );
    const withAmount = (debitAmount: string) => ({
      ...state,
      pairs: state.pairs.map((pair) => ({ ...pair, debitAmount })),
    });

    expect(entryFormContent(withAmount("22000"))).toBe(
      entryFormContent(withAmount("22,000")),
    );
    expect(entryFormContent(withAmount("２２０００"))).toBe(
      entryFormContent(withAmount("22,000")),
    );
    expect(entryFormContent(withAmount("22001"))).not.toBe(
      entryFormContent(withAmount("22,000")),
    );
  });

  it("keeps surviving line identities after removing an earlier row", () => {
    const record: EntryRecord = {
      id: "opening-1",
      fiscalPeriodId: "fp-1",
      date: "2026-01-01",
      weekday: "木",
      description: "複合再振替",
      businessRate: 1,
      lines: [
        {
          id: "line-rent",
          side: "debit",
          accountName: "地代家賃",
          accountType: "expense",
          amount: "80,000",
          bookAccountId: "expense-rent",
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
        {
          id: "line-fee",
          side: "debit",
          accountName: "支払手数料",
          accountType: "expense",
          amount: "20,000",
          bookAccountId: "expense-fee",
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
        {
          id: "line-cash",
          side: "credit",
          accountName: "現金",
          accountType: "asset",
          amount: "80,000",
          bookAccountId: "asset-cash",
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
        {
          id: "line-bank",
          side: "credit",
          accountName: "普通預金",
          accountType: "asset",
          amount: "20,000",
          bookAccountId: "asset-bank",
          partnerName: null,
          taxCategoryId: null,
          taxCategoryName: null,
          businessCategoryId: null,
          businessCategoryName: null,
        },
      ],
      localId: null,
    };
    let pairSequence = 0;
    const formState = entryToFormState(
      entryRecordToDraft(record),
      () => `pair-${++pairSequence}`,
    );
    const edited = entryFormStateToEntryDraft(
      { ...formState, pairs: formState.pairs.slice(1) },
      [
        {
          id: "expense-rent",
          name: "地代家賃",
          accountType: "expense",
          selectionLabel: "地代家賃",
          searchKana: "",
          balanceSheetSection: "none",
        },
        {
          id: "expense-fee",
          name: "支払手数料",
          accountType: "expense",
          selectionLabel: "支払手数料",
          searchKana: "",
          balanceSheetSection: "none",
        },
        {
          id: "asset-cash",
          name: "現金",
          accountType: "asset",
          selectionLabel: "現金",
          searchKana: "",
          balanceSheetSection: "current_asset",
        },
        {
          id: "asset-bank",
          name: "普通預金",
          accountType: "asset",
          selectionLabel: "普通預金",
          searchKana: "",
          balanceSheetSection: "current_asset",
        },
      ],
    );

    expect(edited.lines.map((line) => line.id)).toEqual([
      "line-fee",
      "line-bank",
    ]);
  });

  it("shows the first filled partner and categories and writes them to every line", () => {
    const line = (
      id: string,
      side: "debit" | "credit",
      accountName: string,
      shared: {
        partnerName: string | null;
        taxCategoryId: string | null;
        taxCategoryName: string | null;
      },
    ) => ({
      id,
      side,
      accountName,
      accountType: "asset" as const,
      amount: "1,000",
      bookAccountId: null,
      businessCategoryId: "biz_none",
      businessCategoryName: "対象外",
      ...shared,
    });
    const formState = entryToFormState(
      {
        date: "2026-01-01",
        description: "食い違った仕訳",
        businessRateInput: "100",
        businessRate: 1,
        lines: [
          line("line-debit", "debit", "普通預金", {
            partnerName: null,
            taxCategoryId: null,
            taxCategoryName: null,
          }),
          line("line-credit", "credit", "売上", {
            partnerName: "△△社",
            taxCategoryId: "tax_sales_10",
            taxCategoryName: "課税 10%",
          }),
        ],
      },
      () => "pair-1",
    );

    expect(formState).toMatchObject({
      partner: "△△社",
      taxCategory: "課税 10%",
      businessCategory: "対象外",
    });
    expect(
      entryFormStateToEntryDraft(formState, []).lines.map((item) => [
        item.id,
        item.partnerName,
        item.taxCategoryId,
        item.taxCategoryName,
        item.businessCategoryId,
      ]),
    ).toEqual([
      ["line-debit", "△△社", "tax_sales_10", "課税 10%", "biz_none"],
      ["line-credit", "△△社", "tax_sales_10", "課税 10%", "biz_none"],
    ]);
  });
});
