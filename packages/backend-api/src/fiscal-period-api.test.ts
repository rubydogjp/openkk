import { describe, expect, it } from "vitest";

import {
  AppError,
  FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
  MAX_ENTRY_IMPORT_ITEMS,
} from "@rubydogjp/openkk-engine";
import { createOpenkkBackendApi } from "./index.js";
import type {
  EntryLineApiRecord,
  FiscalPeriodApiRecord,
  FiscalPeriodArchiveImportInput,
  FiscalPeriodPatchInput,
  OpeningJournalApiRecord,
} from "./contract.js";
import {
  entry,
  fiscalPeriod,
  fixedAsset,
} from "../test-support/api-records.js";
import { createFakeDb, type FakeDb } from "../test-support/fake-db.js";

describe("backend-api fiscal periods", () => {
  it("rejects invalid fiscal period dates before persisting", async () => {
    const db = periodsDb([]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.create({
        name: "不正な期間",
        startDate: "2026-12-31",
        endDate: "2026-01-01",
      }),
    ).rejects.toThrow(/Fiscal period start date must be on or before end date/);

    expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
  });

  it("patches only fiscal periods owned by the current user", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        name: "user-1 period",
        phase: "pre_opening",
      }),
      fiscalPeriod({
        id: "fp-user-2",
        userId: "user-2",
        name: "user-2 period",
        phase: "pre_opening",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-2", {
        name: "updated by user-1",
      }),
    ).rejects.toThrow(/Fiscal period fp-user-2 not found/);

    expect((await db.fiscalPeriods.getById("fp-user-2"))?.name).toBe(
      "user-2 period",
    );

    const updated = await backendApi.fiscalPeriods.patch("fp-user-1", {
      name: "updated by owner",
    });
    expect(updated.name).toBe("updated by owner");
  });

  it("renames a period and keeps its dates, its flags and its opening balances", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
        openingBalancesCompleted: true,
        opening: {
          balanceLines: [
            { id: "cash", accountId: "a:現金", amount: 1000 },
            { id: "capital", accountId: "l:元入金", amount: 1000 },
          ],
          journals: [],
        },
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const before = await db.fiscalPeriods.getById("fp-user-1");

    const renamed = await backendApi.fiscalPeriods.patch("fp-user-1", {
      name: "2026年 (個人)",
    });

    expect(renamed).toEqual({ ...before, name: "2026年 (個人)" });
  });

  it("renames a period longer than a year that was stored before the rule, and refuses to change its dates while it stays longer", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-long",
        userId: "user-1",
        phase: "pre_opening",
        startDate: "2025-07-01",
        endDate: "2026-12-31",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    expect(
      (await backendApi.fiscalPeriods.patch("fp-long", { name: "名前を直す" }))
        .name,
    ).toBe("名前を直す");
    await expect(
      backendApi.fiscalPeriods.patch("fp-long", { startDate: "2025-08-01" }),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "期間は 1 年以内にしてください",
    });
    expect(
      (
        await backendApi.fiscalPeriods.patch("fp-long", {
          startDate: "2026-01-01",
        })
      ).startDate,
    ).toBe("2026-01-01");
  });

  it("rejects fiscal period patches that would invert the period range", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", { startDate: "2027-01-01" }),
    ).rejects.toThrow(/Fiscal period start date must be on or before end date/);

    expect((await db.fiscalPeriods.getById("fp-user-1"))?.startDate).toBe(
      "2026-01-01",
    );
  });

  it("passes new dates of a period not started on to storage even when they leave an opening journal outside", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
        openingBalancesCompleted: false,
        opening: {
          balanceLines: [],
          journals: [
            openingJournal({
              date: "2026-01-01",
              lines: [
                openingLine({ id: "d", side: "debit", amount: 1000 }),
                openingLine({ id: "c", side: "credit", amount: 1000 }),
              ],
            }),
          ],
        },
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await backendApi.fiscalPeriods.patch("fp-user-1", {
      startDate: "2026-02-01",
    });

    expect((await db.fiscalPeriods.getById("fp-user-1"))?.startDate).toBe(
      "2026-02-01",
    );
  });

  it("rejects a period range patch that excludes a saved entry", async () => {
    const period = fiscalPeriod({
      id: "fp-user-1",
      userId: "user-1",
      phase: "pre_opening",
    });
    const db = createFakeDb({
      fiscalPeriods: [period],
      entries: [
        entry({
          id: "entry-imported",
          fiscalPeriodId: period.id,
          date: "2026-01-15",
        }),
      ],
      fixedAssets: [],
    });
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch(period.id, { startDate: "2026-02-01" }),
    ).rejects.toThrow(
      /Entry entry-imported date .* must be within fiscal period/,
    );
    expect((await db.fiscalPeriods.getById(period.id))?.startDate).toBe(
      "2026-01-01",
    );
  });

  it("rejects a period range patch that excludes fixed asset dates", async () => {
    const period = fiscalPeriod({
      id: "fp-user-1",
      userId: "user-1",
      phase: "pre_opening",
    });
    const assets = [
      fixedAsset({
        id: "asset-acquired",
        fiscalPeriodId: period.id,
        acquisitionDate: "2026-11-01",
      }),
      fixedAsset({
        id: "asset-sold",
        fiscalPeriodId: period.id,
        acquisitionDate: "2026-01-10",
        status: "sold",
        disposalDate: "2026-02-01",
        disposalPrice: 50_000,
        disposalProceedsTo: "cash",
      }),
    ];
    const db = createFakeDb({
      fiscalPeriods: [period],
      entries: [],
      fixedAssets: assets,
    });
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch(period.id, { endDate: "2026-10-31" }),
    ).rejects.toThrow(/asset-acquired acquisition date/);
    await expect(
      backendApi.fiscalPeriods.patch(period.id, { startDate: "2026-03-01" }),
    ).rejects.toThrow(/asset-sold disposal date/);
  });

  it("refuses to move the start of a period holding a fixed asset bought before it, whose opening book value is of that start, and still moves its end", async () => {
    const period = fiscalPeriod({
      id: "fp-user-1",
      userId: "user-1",
      phase: "pre_opening",
    });
    const db = createFakeDb({
      fiscalPeriods: [period],
      entries: [],
      fixedAssets: [
        fixedAsset({
          id: "asset-from-prior-year",
          fiscalPeriodId: period.id,
          acquisitionDate: "2025-06-01",
          acquisitionCost: 120_000,
          openingBookValue: 90_000,
        }),
      ],
    });
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch(period.id, { startDate: "2026-02-01" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      messageForUser: FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
    });
    await expect(
      backendApi.fiscalPeriods.patch(period.id, {
        startDate: "2025-12-01",
        endDate: "2026-11-30",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      backendApi.fiscalPeriods.patch(period.id, {
        startDate: "2026-01-01",
        endDate: "2026-11-30",
      }),
    ).resolves.toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-11-30",
    });
  });

  it("refuses to move the start of a period holding opening balances, which are of that start, and lets it move once they are all 0", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
        opening: {
          balanceLines: [
            { id: "cash", accountId: "a:現金", amount: 1000 },
            { id: "capital", accountId: "l:元入金", amount: 1000 },
          ],
          journals: [],
        },
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        startDate: "2025-10-01",
        endDate: "2026-09-30",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      messageForUser: FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
    });
    expect((await db.fiscalPeriods.getById("fp-user-1"))?.startDate).toBe(
      "2026-01-01",
    );
    await backendApi.fiscalPeriods.patch("fp-user-1", {
      openingBalanceLines: [
        { id: "cash", accountId: "a:現金", amount: 0 },
        { id: "capital", accountId: "l:元入金", amount: 0 },
      ],
    });
    expect(
      (
        await backendApi.fiscalPeriods.patch("fp-user-1", {
          startDate: "2025-10-01",
          endDate: "2026-09-30",
        })
      ).startDate,
    ).toBe("2025-10-01");
  });

  it("refuses a period start that moves a fixed asset to the other side of it, since only the assets bought before the start have an opening book value", async () => {
    const period = fiscalPeriod({
      id: "fp-user-1",
      userId: "user-1",
      phase: "pre_opening",
    });
    const db = createFakeDb({
      fiscalPeriods: [period],
      entries: [],
      fixedAssets: [
        fixedAsset({
          id: "asset-bought-in-january",
          fiscalPeriodId: period.id,
          acquisitionDate: "2026-01-15",
          acquisitionCost: 120_000,
          openingBookValue: null,
        }),
      ],
    });
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch(period.id, { startDate: "2026-02-01" }),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser:
        "期首より前に取得した固定資産が変わるため、この開始日にはできません。固定資産の取得日を直してから変えてください。",
    });
    expect(
      (await backendApi.fiscalPeriods.getAll()).find(
        (candidate) => candidate.id === period.id,
      ),
    ).toMatchObject({ startDate: "2026-01-01" });
  });

  it("rejects null lifecycle fields", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        openingBalancesCompleted: null,
      } as unknown as FiscalPeriodPatchInput),
    ).rejects.toThrow(/openingBalancesCompleted must be a boolean/);
  });

  it("allows next-period opening balances to be carried before settings start", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        phase: "pre_opening",
        openingBalancesCompleted: false,
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    const updated = await backendApi.fiscalPeriods.patch("fp-user-1", {
      openingBalancesCompleted: true,
      openingBalanceLines: [
        { id: "asset", accountId: "a:現金", amount: 1000 },
        { id: "equity", accountId: "l:元入金", amount: 1000 },
      ],
    });

    expect(updated.phase).toBe("pre_opening");
    expect(updated.openingBalancesCompleted).toBe(true);
  });

  it("rejects setup-field patches after the fiscal period has started", async () => {
    const db = periodsDb([
      fiscalPeriod({ id: "fp-started", userId: "user-1" }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-started", { endDate: "2026-11-30" }),
    ).rejects.toThrow(/cannot update endDate from phase journalizing/);
    await expect(backendApi.fiscalPeriods.start("fp-started")).rejects.toThrow(
      /cannot start from phase journalizing/,
    );

    expect((await db.fiscalPeriods.getById("fp-started"))?.endDate).toBe(
      "2026-12-31",
    );
  });

  it("validates carryover application before touching storage", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-source",
        userId: "user-1",
        phase: "post_closing",
        documentsReceivedCompleted: true,
      }),
      fiscalPeriod({
        id: "fp-target",
        userId: "user-1",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
      fiscalPeriod({
        id: "fp-pre-closed",
        userId: "user-1",
        phase: "pre_closing",
        startDate: "2028-01-01",
        endDate: "2028-12-31",
      }),
      fiscalPeriod({
        id: "fp-other-user",
        userId: "user-2",
        phase: "post_closing",
        documentsReceivedCompleted: true,
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const input = {
      sourceFiscalPeriodId: "fp-source",
      carryBalances: true,
      reversalEntryIds: null,
      carryFixedAssets: false,
    };

    await expect(
      backendApi.fiscalPeriods.applyCarryover("fp-target", {
        ...input,
        carryBalances: false,
      }),
    ).rejects.toThrow(/at least one item/);
    await expect(
      backendApi.fiscalPeriods.applyCarryover("fp-target", {
        ...input,
        sourceFiscalPeriodId: "fp-target",
      }),
    ).rejects.toThrow(/must differ/);
    await expect(
      backendApi.fiscalPeriods.applyCarryover("fp-pre-closed", input),
    ).rejects.toThrow(/cannot apply carryover from phase pre_closing/);
    await expect(
      backendApi.fiscalPeriods.applyCarryover("fp-target", {
        ...input,
        sourceFiscalPeriodId: "fp-other-user",
      }),
    ).rejects.toThrow(/not found/);
    await expect(
      backendApi.fiscalPeriods.applyCarryover("fp-source", {
        ...input,
        sourceFiscalPeriodId: "fp-target",
      }),
    ).rejects.toThrow(/cannot apply carryover from phase post_closing/);
  });

  it("validates carryover from another book before touching storage", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-target",
        userId: "user-1",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
      fiscalPeriod({
        id: "fp-pre-closed",
        userId: "user-1",
        phase: "pre_closing",
        startDate: "2028-01-01",
        endDate: "2028-12-31",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const input = {
      archive: {
        manifest: {},
        fiscalPeriod: {},
        entries: [],
        fixedAssets: [],
        closings: [],
      },
      carryBalances: true,
      reversalEntryIds: null,
      carryFixedAssets: false,
    };

    await expect(
      backendApi.fiscalPeriods.applyCarryoverFromArchive("fp-target", {
        ...input,
        carryBalances: false,
      }),
    ).rejects.toThrow(/at least one item/);
    for (const reversalEntryIds of [
      undefined,
      "entry-1",
      ["entry-1", "entry-1"],
    ]) {
      await expect(
        backendApi.fiscalPeriods.applyCarryoverFromArchive("fp-target", {
          ...input,
          reversalEntryIds: reversalEntryIds as unknown as string[],
        }),
      ).rejects.toThrow(/Reversal entry id/);
    }
    await expect(
      backendApi.fiscalPeriods.applyCarryoverFromArchive(
        "fp-pre-closed",
        input,
      ),
    ).rejects.toThrow(/cannot apply carryover from phase pre_closing/);
    await expect(
      backendApi.fiscalPeriods.applyCarryoverFromArchive("fp-target", input),
    ).rejects.toThrow(/archive manifest/);
  });

  it("rejects patches to a fiscal period whose data was purged", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-purged",
        userId: "user-1",
        archiveStatus: "purged",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    const error = await captureAsyncError(() =>
      backendApi.fiscalPeriods.patch("fp-purged", { name: "updated" }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "Fiscal period fp-purged cannot be updated after its data was purged",
    );
    expect((error as AppError).messageForUser).toContain(
      "ここには残っていません",
    );
    expect((error as AppError).statusCode).toBe(409);

    expect((await db.fiscalPeriods.getById("fp-purged"))?.name).toBe(
      "2026年分",
    );
  });

  it("allows only document receipt completion after final closing", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-closed",
        userId: "user-1",
        phase: "post_closing",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-closed", {
        name: "renamed after close",
      }),
    ).rejects.toThrow(/only allows document receipt completion after closing/);

    const completed = await backendApi.fiscalPeriods.patch("fp-closed", {
      documentsReceivedCompleted: true,
    });
    expect(completed.documentsReceivedCompleted).toBe(true);
  });

  it("rejects oversized opening balance lines before normalization", async () => {
    const db = periodsDb([fiscalPeriod({ id: "fp-user-1", userId: "user-1" })]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const balanceLine = { id: "line", accountId: "a:現金", amount: 0 };
    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        openingBalanceLines: Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill(
          balanceLine,
        ),
      }),
    ).rejects.toThrow(/Opening balance lines exceed the 10,000 item limit/);
  });

  it("refuses to write the opening reversals through a patch, which only the carryover writes", async () => {
    const db = periodsDb([fiscalPeriod({ id: "fp-user-1", userId: "user-1" })]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const before = await db.fiscalPeriods.getById("fp-user-1");

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        opening: { balanceLines: [], journals: [] },
      } as unknown as FiscalPeriodPatchInput),
    ).rejects.toThrow(/cannot write opening; send openingBalanceLines/);
    expect(await db.fiscalPeriods.getById("fp-user-1")).toEqual(before);
  });

  it("rejects an opening patch with a negative opening balance amount", async () => {
    const db = periodsDb([fiscalPeriod({ id: "fp-user-1", userId: "user-1" })]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        openingBalanceLines: [{ id: "l1", accountId: "a:現金", amount: -100 }],
      }),
    ).rejects.toThrow(/Opening balance line amount must be a non-negative/);
  });

  it("rejects an opening patch with duplicate opening balance accountIds", async () => {
    const db = periodsDb([fiscalPeriod({ id: "fp-user-1", userId: "user-1" })]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        openingBalanceLines: [
          { id: "l1", accountId: "a:現金", amount: 100 },
          { id: "l2", accountId: "a:現金", amount: 200 },
        ],
      }),
    ).rejects.toThrow(/Opening balance accountId has a duplicate value/);
  });

  it("rejects opening balance IDs without a visible account name", async () => {
    const db = periodsDb([fiscalPeriod({ id: "fp-user-1", userId: "user-1" })]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    for (const accountId of ["a:", "l: 借入金", "x:現金"]) {
      await expect(
        backendApi.fiscalPeriods.patch("fp-user-1", {
          openingBalanceLines: [
            { id: `line-${accountId}`, accountId, amount: 100 },
          ],
        }),
      ).rejects.toThrow(/prefix and a non-blank account name/);
    }
  });

  it("rejects completing unbalanced opening balances", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-user-1",
        userId: "user-1",
        openingBalancesCompleted: false,
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.patch("fp-user-1", {
        openingBalancesCompleted: true,
        openingBalanceLines: [
          { id: "asset", accountId: "a:現金", amount: 1000 },
          { id: "liability", accountId: "l:借入金", amount: 900 },
        ],
      }),
    ).rejects.toThrow(/Opening balances must balance/);
  });

  it("rejects overlapping active fiscal periods", async () => {
    const db = periodsDb([
      fiscalPeriod({
        id: "fp-existing",
        userId: "user-1",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      }),
    ]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.create({
        name: "overlap",
        startDate: "2026-12-01",
        endDate: "2027-11-30",
      }),
    ).rejects.toThrow(/overlaps active fiscal period fp-existing/);

    expect(await db.fiscalPeriods.getAll("user-1")).toHaveLength(1);
  });

  it("restores an archive in its captured phase and refuses one that overlaps an active period", async () => {
    const db = periodsDb([]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    const archiveInput = {
      manifest: {
        format: "openkk.fiscal-period-archive",
        version: 2,
        createdAt: "2026-12-31T00:00:00.000Z",
        fiscalPeriodId: "fp-source",
        name: "Archived",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      fiscalPeriod: {
        id: "fp-source",
        name: "Archived",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        phase: "post_closing",
        openingBalancesCompleted: true,
        documentsReceivedCompleted: true,
        opening: {
          balanceLines: [],
          journals: [],
        },
      },
      entries: [],
      fixedAssets: [],
      closings: [
        { fiscalPeriodId: "fp-source", year: 2026, kind: "pre_closing" },
        { fiscalPeriodId: "fp-source", year: 2026, kind: "closing" },
      ],
    };
    const imported =
      await backendApi.fiscalPeriods.importArchived(archiveInput);

    expect(imported).toMatchObject({
      name: "Archived",
      phase: "post_closing",
    });
    expect(await db.fiscalPeriods.getAll("user-1")).toEqual([imported]);
    await expect(
      backendApi.fiscalPeriods.importArchived(archiveInput),
    ).rejects.toThrow(/overlaps active fiscal period/);
    expect(await db.fiscalPeriods.getAll("user-1")).toHaveLength(1);
  });

  it("rejects a non-object archive import payload as a validation error", async () => {
    const db = periodsDb([]);
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fiscalPeriods.importArchived(
        null as unknown as FiscalPeriodArchiveImportInput,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForDeveloper: "archive must be an object",
    });
    expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
  });
});

async function captureAsyncError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected function to reject");
}

function periodsDb(fiscalPeriods: FiscalPeriodApiRecord[]): FakeDb {
  return createFakeDb({ fiscalPeriods, entries: [], fixedAssets: [] });
}

function openingJournal(
  overrides: Partial<OpeningJournalApiRecord>,
): OpeningJournalApiRecord {
  return {
    id: "oj-1",
    date: "2026-01-01",
    description: "期首再振替",
    businessRate: 1,
    lines: [],
    ...overrides,
  };
}

function openingLine(
  overrides: Partial<EntryLineApiRecord>,
): EntryLineApiRecord {
  return {
    id: "ojl-1",
    side: "debit",
    bookAccountId: "acct_cash",
    amount: 0,
    partnerName: "",
    taxCategoryId: "",
    businessCategoryId: "",
    ...overrides,
  };
}
