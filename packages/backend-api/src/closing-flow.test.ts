import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "./index.js";
import {
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_IMPORT_LINES,
  MAX_ENTRY_LINES,
} from "@rubydogjp/openkk-engine";
import type {
  EntryUpsertInput,
  FiscalPeriodApiRecord,
  FixedAssetApiRecord,
} from "./contract.js";
import { fiscalPeriod, fixedAsset } from "../test-support/api-records.js";
import { createFakeDb, type FakeDb } from "../test-support/fake-db.js";

describe("backend-api closing flow", () => {
  it("refuses pre-closing, its cancellation and closing from any other phase before reaching the store", async () => {
    const db = closingDb(fiscalPeriod({}), []);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(backendApi.preClosings.cancel("fp-1")).rejects.toMatchObject({
      statusCode: 409,
      messageForDeveloper:
        "Fiscal period fp-1 cannot cancel pre-closing from phase journalizing",
    });
    await expect(backendApi.closings.run("fp-1", [])).rejects.toMatchObject({
      statusCode: 409,
      messageForDeveloper:
        "Fiscal period fp-1 cannot run closing from phase journalizing",
    });
    await backendApi.preClosings.run("fp-1");
    await expect(backendApi.preClosings.run("fp-1")).rejects.toMatchObject({
      statusCode: 409,
      messageForDeveloper:
        "Fiscal period fp-1 cannot run pre-closing from phase pre_closing",
    });

    expect(db.writes).toEqual(["preClosings.run"]);
  });

  it("rejects blank fiscal period ids for closing operations", async () => {
    const backendApi = createOpenkkBackendApi(closingDb(fiscalPeriod({}), []), {
      userId: "user-1",
    });

    await expect(backendApi.preClosings.run("")).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(backendApi.closings.run("", [])).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("requires opening balances before pre-closing", async () => {
    const openingIncomplete = createOpenkkBackendApi(
      closingDb(fiscalPeriod({ openingBalancesCompleted: false }), []),
      { userId: "user-1" },
    );
    await expect(openingIncomplete.preClosings.run("fp-1")).rejects.toThrow(
      /before opening balances are completed/,
    );
  });

  it("does not let a concurrent entry creation slip past pre-closing", async () => {
    const backendApi = createOpenkkBackendApi(closingDb(fiscalPeriod({}), []), {
      userId: "user-1",
    });
    const [preClosing, entryCreate] = await Promise.allSettled([
      backendApi.preClosings.run("fp-1"),
      backendApi.entries.create("fp-1", {
        date: "2026-08-31",
        description: "仮締めと競合する仕訳",
        businessRate: 1,
        lines: [
          {
            side: "debit",
            bookAccountId: "acct_cash",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "tax_exempt",
            businessCategoryId: "biz_none",
          },
          {
            side: "credit",
            bookAccountId: "acct_sales",
            amount: 1000,
            partnerName: "",
            taxCategoryId: "tax_exempt",
            businessCategoryId: "biz_none",
          },
        ],
        localId: null,
      }),
    ]);

    expect(preClosing.status).toBe("fulfilled");
    expect(entryCreate.status).toBe("rejected");
    if (entryCreate.status === "rejected") {
      expect(String(entryCreate.reason)).toContain(
        "cannot create entry from phase pre_closing",
      );
    }
  });

  it("recomputes fixed-asset closing entries and rejects missing materialization", async () => {
    const asset = fixedAsset({
      id: "asset-1",
      acquisitionDate: "2026-01-01",
      acquisitionCost: 120_000,
      usefulLife: 4,
      businessRate: 1,
      status: "active",
      bookAccountId: "acct_equipment",
    });
    const backendApi = createOpenkkBackendApi(
      closingDb(fiscalPeriod({}), [asset]),
      { userId: "user-1" },
    );
    await backendApi.preClosings.run("fp-1");

    await expect(backendApi.closings.run("fp-1", [])).rejects.toThrow(
      /do not match the current fiscal-period source data/,
    );

    const closed = await backendApi.closings.run("fp-1", [
      {
        date: "2026-12-31",
        description: "assetの減価償却",
        localId: "virtual:virtual-fixed-asset-asset-1",
        businessRate: 1,
        lines: [
          {
            side: "debit",
            bookAccountId: "acct_depreciation",
            amount: 30_000,
            partnerName: "",
            taxCategoryId: "tax_out_of_scope",
            businessCategoryId: "biz_none",
          },
          {
            side: "credit",
            bookAccountId: "acct_equipment",
            amount: 30_000,
            partnerName: "",
            taxCategoryId: "tax_out_of_scope",
            businessCategoryId: "biz_none",
          },
        ],
      },
    ]);
    expect(closed.phase).toBe("post_closing");
  });

  it("accepts only unique, in-period generated entries for final closing", async () => {
    const backendApi = createOpenkkBackendApi(closingDb(fiscalPeriod({}), []), {
      userId: "user-1",
    });
    await backendApi.preClosings.run("fp-1");
    const generated = validClosingEntry("virtual:closing-entry");

    await expect(
      backendApi.closings.run("fp-1", [
        { ...generated, localId: "ordinary-entry" },
      ]),
    ).rejects.toThrow(/must use a reserved generated localId/);
    await expect(
      backendApi.closings.run("fp-1", [generated, generated]),
    ).rejects.toThrow(/Closing entry localId has a duplicate value/);
    await expect(
      backendApi.closings.run("fp-1", [{ ...generated, date: "2027-01-01" }]),
    ).rejects.toThrow(/must be within fiscal period/);
  });

  it("rejects oversized generated closing input before comparison", async () => {
    const tooManyBackendApi = createOpenkkBackendApi(
      closingDb(fiscalPeriod({}), []),
      {
        userId: "user-1",
      },
    );
    await tooManyBackendApi.preClosings.run("fp-1");
    const generated = validClosingEntry("virtual:closing-entry");
    await expect(
      tooManyBackendApi.closings.run(
        "fp-1",
        Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill(generated),
      ),
    ).rejects.toThrow(/Closing entries exceed the 10,000 item limit/);

    const tooManyLinesBackendApi = createOpenkkBackendApi(
      closingDb(fiscalPeriod({}), []),
      {
        userId: "user-1",
      },
    );
    await tooManyLinesBackendApi.preClosings.run("fp-1");
    const debit = generated.lines[0]!;
    const credit = generated.lines[1]!;
    const lines = [
      ...Array(MAX_ENTRY_LINES / 2).fill(debit),
      ...Array(MAX_ENTRY_LINES / 2).fill(credit),
    ];
    const entries = Array.from(
      { length: MAX_ENTRY_IMPORT_LINES / MAX_ENTRY_LINES + 1 },
      (_, index) => ({
        ...generated,
        localId: `virtual:closing-entry-${index}`,
        lines,
      }),
    );
    await expect(
      tooManyLinesBackendApi.closings.run("fp-1", entries),
    ).rejects.toThrow(/Closing entries exceed the 100,000 line limit/);
  });

  it("rejects closing changes in a fiscal period whose data was purged", async () => {
    const backendApi = createOpenkkBackendApi(
      closingDb(fiscalPeriod({ archiveStatus: "purged" }), []),
      {
        userId: "user-1",
      },
    );

    await expect(backendApi.preClosings.run("fp-1")).rejects.toThrow(
      /Fiscal period fp-1 cannot run pre-closing after its data was purged/,
    );

    await expect(backendApi.preClosings.cancel("fp-1")).rejects.toThrow(
      /Fiscal period fp-1 cannot cancel pre-closing after its data was purged/,
    );
  });
});

function closingDb(
  period: FiscalPeriodApiRecord,
  fixedAssets: FixedAssetApiRecord[],
): FakeDb {
  return createFakeDb({ fiscalPeriods: [period], entries: [], fixedAssets });
}

function validClosingEntry(localId: string): EntryUpsertInput {
  return {
    date: "2026-12-31",
    description: "closing generated entry",
    localId,
    businessRate: 1,
    lines: [
      {
        side: "debit",
        bookAccountId: "acct_cash",
        amount: 1000,
        partnerName: "",
        taxCategoryId: "tax_exempt",
        businessCategoryId: "biz_none",
      },
      {
        side: "credit",
        bookAccountId: "acct_sales",
        amount: 1000,
        partnerName: "",
        taxCategoryId: "tax_exempt",
        businessCategoryId: "biz_none",
      },
    ],
  };
}
