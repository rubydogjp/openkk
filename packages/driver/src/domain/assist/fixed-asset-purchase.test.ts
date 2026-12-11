import { describe, expect, it } from "vitest";

import { entryRecord } from "../../../test-support/entry-record.js";
import type { EntryRecord } from "../entries/entry-record.js";
import type { FixedAsset, FixedAssetDraft } from "./fixed-asset-data.js";
import {
  fixedAssetPurchaseEntryLabel,
  fixedAssetPurchaseMismatches,
  fixedAssetPurchaseMismatchMessage,
  PURCHASE_ENTRY_LOOKALIKE_NOTICE,
  PURCHASE_ENTRY_LOOKALIKE_TITLE,
  purchaseEntryLookalikeLines,
  purchaseEntryLookalikes,
} from "./fixed-asset-purchase.js";

const PERIOD_START = "2026-01-01";

function draft(overrides: Partial<FixedAssetDraft> = {}): FixedAssetDraft {
  return {
    name: "プリンター",
    bookAccountId: "acct_equipment",
    acquisitionDate: "2026-05-12",
    acquisitionCost: "300,000",
    acquisitionPaidFrom: "bank",
    usefulLife: 5,
    depreciationRate: 0.2,
    openingBookValue: "",
    businessRateInput: "100",
    businessRate: 1,
    status: "active",
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    ...overrides,
  };
}

const boughtByHand = entryRecord({
  id: "entry-printer",
  date: "2026-05-10",
  description: "プリンター購入",
  debit: "工具器具備品",
  debitType: "asset",
  debitBookAccountId: "acct_equipment",
  debitAmount: "300,000",
  credit: "普通預金",
  creditBookAccountId: "acct_bank",
  creditAmount: "300,000",
});

describe("purchaseEntryLookalikes", () => {
  it("finds a saved entry that debits the asset account with the acquisition cost near the acquisition date", () => {
    expect(
      purchaseEntryLookalikes({
        draft: draft(),
        periodStartDate: PERIOD_START,
        entries: [boughtByHand],
      }),
    ).toEqual([boughtByHand]);
  });

  it("finds nothing when the ledger makes no purchase entry, for an asset bought before the period, or for another amount, account or month", () => {
    const lookalikesOf = (
      overrides: Partial<FixedAssetDraft>,
      entries = [boughtByHand],
    ) =>
      purchaseEntryLookalikes({
        draft: draft(overrides),
        periodStartDate: PERIOD_START,
        entries,
      });

    expect(lookalikesOf({ acquisitionPaidFrom: null })).toEqual([]);
    expect(
      lookalikesOf({ acquisitionDate: "2025-12-20", openingBookValue: "1" }),
    ).toEqual([]);
    expect(lookalikesOf({ acquisitionCost: "300,001" })).toEqual([]);
    expect(lookalikesOf({ bookAccountId: "acct_vehicle" })).toEqual([]);
    expect(lookalikesOf({ acquisitionDate: "2026-07-01" })).toEqual([]);
  });

  it("leaves out the entries the ledger itself makes", () => {
    expect(
      purchaseEntryLookalikes({
        draft: draft(),
        periodStartDate: PERIOD_START,
        entries: [
          {
            ...boughtByHand,
            localId: "virtual:virtual-fixed-asset-purchase-fa-1",
          },
        ],
      }),
    ).toEqual([]);
  });
});

describe("purchaseEntryLookalikeLines", () => {
  it("says which fields are the same, then names the first lookalike and counts the rest", () => {
    expect(PURCHASE_ENTRY_LOOKALIKE_TITLE).toBe("仕訳の重複の可能性");
    expect(PURCHASE_ENTRY_LOOKALIKE_NOTICE).toBe(
      "科目と金額が同じ仕訳がすでに存在します。保存すると重複する可能性があります。",
    );
    expect(purchaseEntryLookalikeLines([boughtByHand])).toEqual([
      "2026-05-10「プリンター購入」",
    ]);
    expect(
      purchaseEntryLookalikeLines([
        boughtByHand,
        { ...boughtByHand, id: "entry-2" },
        { ...boughtByHand, id: "entry-3" },
      ]),
    ).toEqual(["2026-05-10「プリンター購入」", "他 2 件"]);
  });
});

describe("fixedAssetPurchaseEntryLabel", () => {
  it("names what paid for the purchase, or that the ledger makes no purchase entry", () => {
    expect(fixedAssetPurchaseEntryLabel("payable")).toBe(
      "クレジットカード・後払い (未払金)",
    );
    expect(fixedAssetPurchaseEntryLabel(null)).toBe("作らない (仕訳で入れる)");
  });
});

function asset(overrides: Partial<FixedAsset> = {}): FixedAsset {
  return {
    id: "fa-1",
    fiscalPeriodId: "fp-1",
    name: "プリンター",
    accountName: "工具器具備品",
    bookAccountId: "acct_equipment",
    status: "active",
    acquisitionDate: "2026-05-12",
    acquisitionCost: 300_000,
    acquisitionPaidFrom: null,
    usefulLife: 5,
    depreciationRate: 0.2,
    openingBookValue: null,
    businessRate: 1,
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
    depreciationStartLabel: "",
    remainingDepreciationLabel: "",
    depreciationProgress: 0,
    currentBookValue: 300_000,
    ...overrides,
  };
}

describe("fixedAssetPurchaseMismatches", () => {
  const mismatchesOf = (
    assets: FixedAsset[],
    entries: EntryRecord[] = [boughtByHand],
  ) =>
    fixedAssetPurchaseMismatches({
      assets,
      entries,
      periodStartDate: PERIOD_START,
    });

  it("finds nothing when the assets bought in the period match the debits of their accounts, by hand or by the purchase entry", () => {
    expect(mismatchesOf([asset()])).toEqual([]);
    expect(mismatchesOf([asset({ acquisitionPaidFrom: "bank" })], [])).toEqual(
      [],
    );
  });

  it("finds an asset bought in the period that no entry books, and a debit that no asset in the ledger stands for", () => {
    expect(mismatchesOf([asset()], [])).toEqual([
      {
        accountName: "工具器具備品",
        ledgerCost: 300_000,
        bookedDebit: 0,
        ledgerBooksPurchases: false,
      },
    ]);
    expect(mismatchesOf([])).toEqual([
      {
        accountName: "工具器具備品",
        ledgerCost: 0,
        bookedDebit: 300_000,
        ledgerBooksPurchases: false,
      },
    ]);
  });

  it("marks an account whose purchase the ledger books when an entry also debits it", () => {
    expect(mismatchesOf([asset({ acquisitionPaidFrom: "bank" })])).toEqual([
      {
        accountName: "工具器具備品",
        ledgerCost: 300_000,
        bookedDebit: 600_000,
        ledgerBooksPurchases: true,
      },
    ]);
  });

  it("leaves out assets bought before the period, entries the ledger makes, and debits to accounts that are not depreciated", () => {
    const rent = entryRecord({
      id: "entry-rent",
      date: "2026-05-01",
      debit: "地代家賃",
      debitType: "expense",
      debitBookAccountId: "acct_rent",
      debitAmount: "50,000",
    });
    expect(
      mismatchesOf(
        [asset({ acquisitionDate: "2025-04-01", openingBookValue: 250_000 })],
        [
          rent,
          {
            ...boughtByHand,
            localId: "virtual:virtual-fixed-asset-purchase-fa-1",
          },
        ],
      ),
    ).toEqual([]);
  });
});

describe("fixedAssetPurchaseMismatchMessage", () => {
  it("tells the first mismatch where the assets are listed, in the words of its direction, and counts the rest", () => {
    expect(
      fixedAssetPurchaseMismatchMessage(
        [
          {
            accountName: "工具器具備品",
            ledgerCost: 300_000,
            bookedDebit: 0,
            ledgerBooksPurchases: false,
          },
        ],
        "補助 > 固定資産",
      ),
    ).toEqual([
      "補助 > 固定資産 で今期に買った資産 (工具器具備品) は 300,000 円、仕訳では 0 円です。購入の記録が不足していないか確認してください。",
    ]);
    expect(
      fixedAssetPurchaseMismatchMessage(
        [
          {
            accountName: "工具器具備品",
            ledgerCost: 300_000,
            bookedDebit: 600_000,
            ledgerBooksPurchases: true,
          },
        ],
        "補助 > 固定資産",
      ),
    ).toEqual([
      "補助 > 固定資産 で今期に買った資産 (工具器具備品) は 300,000 円、仕訳では 600,000 円です。購入の仕訳が重複していないか確認してください。",
    ]);
    expect(
      fixedAssetPurchaseMismatchMessage(
        [
          {
            accountName: "車両運搬具",
            ledgerCost: 0,
            bookedDebit: 1_500_000,
            ledgerBooksPurchases: false,
          },
          {
            accountName: "工具器具備品",
            ledgerCost: 300_000,
            bookedDebit: 0,
            ledgerBooksPurchases: false,
          },
        ],
        "fixed-assets",
      ),
    ).toEqual([
      "fixed-assets で今期に買った資産 (車両運搬具) は 0 円、仕訳では 1,500,000 円です。fixed-assets への登録が不足していないか確認してください。",
      "他 1 件",
    ]);
  });
});
