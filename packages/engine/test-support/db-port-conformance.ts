import { describe, expect, it } from "vitest";
import {
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_IMPORT_LINES,
  MAX_ENTRY_LINES,
  MAX_FIXED_ASSET_USEFUL_LIFE_YEARS,
  MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES,
  masterSetForStartDate,
} from "../src/domain/index.js";

import type { OpenkkDbPort } from "../src/ports/db-port.js";
import type {
  DbSnapshot,
  FiscalPeriodArchiveDbImportInput,
} from "../src/ports/persistence-types.js";

export type DbPortConformanceContext = {
  makeAdapter: () => Promise<OpenkkDbPort>;
  makeSeededAdapter: (seed: DbSnapshot) => Promise<OpenkkDbPort>;
  checksItsOwnSeeds: boolean;
};

const testEntryLine = {
  side: "debit" as const,
  bookAccountId: "acct_cash",
  amount: 1000,
  partnerName: "",
  taxCategoryId: "tax_out_of_scope",
  businessCategoryId: "",
};

const testCreditEntryLine = {
  ...testEntryLine,
  side: "credit" as const,
  bookAccountId: "acct_sales",
};

function testEntryInput(localId: string | null, description: string) {
  return {
    date: "2026-12-31",
    description,
    localId,
    businessRate: 1,
    lines: [testEntryLine, testCreditEntryLine],
  };
}

export function runDbPortConformance(
  label: string,
  ctx: DbPortConformanceContext,
): void {
  const makeDb = ctx.makeAdapter;

  async function createTestFiscalPeriod(db: OpenkkDbPort) {
    const created = await db.fiscalPeriods.create("user-1", {
      name: "Test period",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    await db.fiscalPeriods.start(created.id);
    return db.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
    });
  }

  function emptyOpening() {
    return { balanceLines: [], journals: [] };
  }

  function seedWithPeriods(...ids: string[]): DbSnapshot {
    return {
      fiscalPeriods: ids.map((id) => ({
        id,
        userId: "user-1",
        name: id,
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        phase: "journalizing",
        archiveStatus: "active",
        archivedAt: null,
        openingBalancesCompleted: true,
        documentsReceivedCompleted: false,
        masterSetId: "jp-2026",
        opening: emptyOpening(),
        createdAt: "1970-01-01T00:00:00.000Z",
        updatedAt: "1970-01-01T00:00:00.000Z",
      })),
      entries: [],
      fixedAssets: [],
    };
  }

  function seedWithGeneratedEntryLeftOpen(fiscalPeriodId: string): DbSnapshot {
    return {
      ...seedWithPeriods(fiscalPeriodId),
      entries: [
        {
          ...testEntryInput("virtual:stored", "stored generated entry"),
          id: "entry-left-by-an-earlier-closing",
          userId: "user-1",
          fiscalPeriodId,
          lines: [testEntryLine, testCreditEntryLine].map((line, index) => ({
            ...line,
            id: `line-left-by-an-earlier-closing-${index}`,
          })),
          createdAt: "1970-01-01T00:00:00.000Z",
          updatedAt: "1970-01-01T00:00:00.000Z",
        },
      ],
    };
  }

  describe(`OpenkkDbPort conformance [${label}] / fiscalPeriods`, () => {
    it("create then getById returns the created record", async () => {
      const db = await makeDb();
      const created = await db.fiscalPeriods.create("user-1", {
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      expect(created.name).toBe("FY2026");
      expect(created.phase).toBe("pre_opening");
      expect(created.opening).toEqual({
        balanceLines: [],
        journals: [],
      });
      expect(await db.fiscalPeriods.getById(created.id)).toEqual(created);
    });

    it("getAll filters by userId", async () => {
      const db = await makeDb();
      const userAPeriod = await db.fiscalPeriods.create("user-A", {
        name: "A1",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      await db.fiscalPeriods.create("user-B", {
        name: "B1",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      expect(
        (await db.fiscalPeriods.getAll("user-A")).map((period) => period.id),
      ).toEqual([userAPeriod.id]);
      expect(
        (await db.fiscalPeriods.getAll("user-B")).map((period) => period.name),
      ).toEqual(["B1"]);
    });

    it("creates fiscal periods concurrently", async () => {
      const db = await makeDb();
      const [first, second] = await Promise.all([
        db.fiscalPeriods.create("user-1", {
          name: "Concurrent 1",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        }),
        db.fiscalPeriods.create("user-1", {
          name: "Concurrent 2",
          startDate: "2027-01-01",
          endDate: "2027-12-31",
        }),
      ]);

      expect(first.id).not.toBe(second.id);
      expect(await db.fiscalPeriods.getAll("user-1")).toHaveLength(2);
    });

    it("rejects overlapping active periods inside the persistence transaction", async () => {
      const db = await makeDb();
      const first = await db.fiscalPeriods.create("user-1", {
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      await expect(
        db.fiscalPeriods.create("user-1", {
          name: "Overlap",
          startDate: "2026-12-31",
          endDate: "2027-12-30",
        }),
      ).rejects.toThrow(/overlaps active fiscal period/);

      const next = await db.fiscalPeriods.create("user-1", {
        name: "FY2027",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
      await expect(
        db.fiscalPeriods.patch(next.id, { startDate: first.endDate }),
      ).rejects.toThrow(/overlaps active fiscal period/);
      expect((await db.fiscalPeriods.getById(next.id))?.startDate).toBe(
        "2027-01-01",
      );
    });

    it("rejects malformed fiscal periods at the persistence boundary", async () => {
      const db = await makeDb();

      await expect(
        db.fiscalPeriods.create("user-1", {
          name: "   ",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        }),
      ).rejects.toThrow(/name must not be blank/);
      await expect(
        db.fiscalPeriods.create("user-1", {
          name: "inverted",
          startDate: "2026-12-31",
          endDate: "2026-01-01",
        }),
      ).rejects.toThrow(/start date must be on or before end date/);

      expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
    });

    it("patch changes only provided fields", async () => {
      const db = await makeDb();
      const created = await db.fiscalPeriods.create("user-1", {
        name: "Original",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      const updated = await db.fiscalPeriods.patch(created.id, {
        name: "Renamed",
      });
      expect(updated.name).toBe("Renamed");
      expect(updated.phase).toBe("pre_opening");
      expect(updated.startDate).toBe("2026-01-01");
      expect(updated.endDate).toBe("2026-12-31");
    });

    it("gives a created period the version of accounts and categories in effect on its start date", async () => {
      const db = await makeDb();
      const created = await db.fiscalPeriods.create("user-1", {
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      expect(created.masterSetId).toBe(masterSetForStartDate("2026-01-01").id);
      expect((await db.fiscalPeriods.getById(created.id))?.masterSetId).toBe(
        created.masterSetId,
      );
    });

    it("switches the version of accounts and categories before pre-closing, and refuses a version it does not know or a closed period", async () => {
      const seed = seedWithPeriods("fp-open", "fp-pre-closed");
      seed.fiscalPeriods[0] = {
        ...seed.fiscalPeriods[0]!,
        masterSetId: "jp-1999",
      };
      seed.fiscalPeriods[1] = {
        ...seed.fiscalPeriods[1]!,
        startDate: "2027-01-01",
        endDate: "2027-12-31",
        phase: "pre_closing",
        masterSetId: "jp-1999",
      };
      const db = await ctx.makeSeededAdapter(seed);

      const switched = await db.fiscalPeriods.patch("fp-open", {
        masterSetId: "jp-2026",
      });
      expect(switched.masterSetId).toBe("jp-2026");
      expect((await db.fiscalPeriods.getById("fp-open"))?.masterSetId).toBe(
        "jp-2026",
      );
      await expect(
        db.fiscalPeriods.patch("fp-open", { masterSetId: "jp-2099" }),
      ).rejects.toThrow(/Unknown master set/);
      await expect(
        db.fiscalPeriods.patch("fp-pre-closed", { masterSetId: "jp-2026" }),
      ).rejects.toThrow(/cannot be updated from phase pre_closing/);
      expect(
        (await db.fiscalPeriods.getById("fp-pre-closed"))?.masterSetId,
      ).toBe("jp-1999");
    });

    it("start moves a pre-opening period to journalizing only once", async () => {
      const db = await makeDb();
      const created = await db.fiscalPeriods.create("user-1", {
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      const started = await db.fiscalPeriods.start(created.id);
      expect(started.phase).toBe("journalizing");
      expect((await db.fiscalPeriods.getById(created.id))?.phase).toBe(
        "journalizing",
      );
      await expect(db.fiscalPeriods.start(created.id)).rejects.toMatchObject({
        statusCode: 409,
      });
    });

    function periodWithReversalSeed(
      journal: DbSnapshot["fiscalPeriods"][number]["opening"]["journals"][number],
      openingBalancesCompleted: boolean,
      phase: "pre_opening" | "journalizing" = "journalizing",
    ): DbSnapshot {
      const seed = seedWithPeriods("fp-reversal");
      return {
        ...seed,
        fiscalPeriods: seed.fiscalPeriods.map((period) => ({
          ...period,
          phase,
          openingBalancesCompleted,
          opening: { balanceLines: [], journals: [journal] },
        })),
      };
    }

    const carriedReversal = {
      id: "journal-1",
      date: "2026-01-01",
      description: "再振替: carryover",
      businessRate: 1,
      lines: [
        {
          id: "line-1",
          side: "debit" as const,
          bookAccountId: "acct_cash",
          amount: 1000,
          partnerName: "Partner",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "Business",
        },
        {
          id: "line-2",
          side: "credit" as const,
          bookAccountId: "acct_sales",
          amount: 1000,
          partnerName: "Partner",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "Business",
        },
      ],
    };

    it("round-trips normalized opening data and keeps the carried reversals when the balances are patched", async () => {
      const db = await ctx.makeSeededAdapter(
        periodWithReversalSeed(carriedReversal, true),
      );
      const balanceLines = [
        { id: "balance-1", accountId: "a:現金", amount: 1000 },
        { id: "balance-2", accountId: "l:元入金", amount: 1000 },
      ];

      const updated = await db.fiscalPeriods.patch("fp-reversal", {
        openingBalanceLines: balanceLines,
      });

      expect(updated.opening).toEqual({
        balanceLines,
        journals: [carriedReversal],
      });
      expect((await db.fiscalPeriods.getById("fp-reversal"))?.opening).toEqual(
        updated.opening,
      );
      expect((await db.fiscalPeriods.getAll("user-1"))[0]?.opening).toEqual(
        updated.opening,
      );
    });

    it("keeps a carried draft reversal while the opening is incomplete and refuses to complete it", async () => {
      const db = await ctx.makeSeededAdapter(
        periodWithReversalSeed(
          {
            ...carriedReversal,
            description: "",
            lines: carriedReversal.lines.map((line) => ({
              ...line,
              amount: 0,
            })),
          },
          false,
        ),
      );
      const withDraft = await db.fiscalPeriods.getById("fp-reversal");
      expect(withDraft?.opening.journals[0]?.description).toBe("");

      await expect(
        db.fiscalPeriods.patch("fp-reversal", {
          openingBalancesCompleted: true,
        }),
      ).rejects.toThrow(/description is required/);
      expect(await db.fiscalPeriods.getById("fp-reversal")).toEqual(withDraft);
    });

    it("refuses opening balances that name an account twice and leaves the period as it was", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      await expect(
        db.fiscalPeriods.patch(period.id, {
          openingBalancesCompleted: true,
          openingBalanceLines: [
            { id: "balance-1", accountId: "a:現金", amount: 1000 },
            { id: "balance-2", accountId: "a:現金", amount: 2000 },
          ],
        }),
      ).rejects.toThrow(/Opening balance accountId has a duplicate value/);

      expect(await db.fiscalPeriods.getById(period.id)).toEqual(period);
    });

    it("refuses an opening that does not balance without changing anything, and drops the reversal that new dates of a period not started leave outside, keeping the one they still hold", async () => {
      const laterReversal = {
        ...carriedReversal,
        id: "journal-2",
        date: "2026-03-01",
        lines: carriedReversal.lines.map((line) => ({
          ...line,
          id: `${line.id}-later`,
        })),
      };
      const seed = periodWithReversalSeed(
        carriedReversal,
        false,
        "pre_opening",
      );
      const db = await ctx.makeSeededAdapter({
        ...seed,
        fiscalPeriods: seed.fiscalPeriods.map((period) => ({
          ...period,
          opening: {
            ...period.opening,
            journals: [carriedReversal, laterReversal],
          },
        })),
      });
      const withOpening = await db.fiscalPeriods.getById("fp-reversal");

      await expect(
        db.fiscalPeriods.patch("fp-reversal", {
          openingBalancesCompleted: true,
          openingBalanceLines: [
            { id: "asset", accountId: "a:現金", amount: 1000 },
            { id: "equity", accountId: "l:元入金", amount: 900 },
          ],
        }),
      ).rejects.toThrow(/Opening balances must balance/);
      expect(await db.fiscalPeriods.getById("fp-reversal")).toEqual(
        withOpening,
      );

      const moved = await db.fiscalPeriods.patch("fp-reversal", {
        startDate: "2026-02-01",
      });

      expect(withOpening?.opening.journals).toHaveLength(2);
      expect(moved.opening).toEqual({
        balanceLines: withOpening?.opening.balanceLines,
        journals: withOpening?.opening.journals.filter(
          (journal) => journal.id === laterReversal.id,
        ),
      });
      expect(await db.fiscalPeriods.getById("fp-reversal")).toEqual(moved);
    });

    it("refuses to move the dates of a period past the entries and fixed assets it holds", async () => {
      const db = await makeDb();
      const period = await db.fiscalPeriods.create("user-1", {
        name: "Not started",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      await db.entries.importMany("user-1", period.id, [
        {
          ...testEntryInput(null, "imported before the start"),
          date: "2026-06-01",
        },
      ]);
      await db.fixedAssets.create("user-1", period.id, {
        name: "PC",
        acquisitionDate: "2026-07-01",
        acquisitionCost: 200_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        depreciationRate: 0.25,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      });

      await expect(
        db.fiscalPeriods.patch(period.id, { endDate: "2026-05-31" }),
      ).rejects.toThrow(/Entry .* must be within fiscal period/);
      await expect(
        db.fiscalPeriods.patch(period.id, { startDate: "2026-07-01" }),
      ).rejects.toThrow(/Entry .* must be within fiscal period/);
      await expect(
        db.fiscalPeriods.patch(period.id, { endDate: "2026-06-30" }),
      ).rejects.toThrow(
        /acquisition date 2026-07-01 must not be after fiscal period end 2026-06-30/,
      );

      expect(await db.fiscalPeriods.getById(period.id)).toMatchObject({
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      expect(await db.entries.getAll(period.id)).toHaveLength(1);
      expect(await db.fixedAssets.getAll(period.id)).toHaveLength(1);
    });

    it("patch throws when record not found", async () => {
      const db = await makeDb();
      await expect(
        db.fiscalPeriods.patch("nonexistent", { name: "x" }),
      ).rejects.toThrow(/fiscal period not found/);
    });

    function carryoverSeed(targetPhase: "journalizing" | "pre_closing") {
      const timestamp = "1970-01-01T00:00:00.000Z";
      const line = (
        id: string,
        side: "debit" | "credit",
        bookAccountId: string,
        amount: number,
      ) => ({
        id,
        side,
        bookAccountId,
        amount,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "",
      });
      const fixedAsset = (
        id: string,
        fiscalPeriodId: string,
        name: string,
        acquisitionDate: string,
      ) => ({
        id,
        userId: "user-1",
        fiscalPeriodId,
        name,
        acquisitionDate,
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        depreciationRate: 0.25,
        openingBookValue:
          fiscalPeriodId === "fp-target" && acquisitionDate < "2027-01-01"
            ? 95_834
            : null,
        businessRate: 1,
        status: "active" as const,
        disposalDate: null,
        disposalPrice: null,
        disposalProceedsTo: null,
        bookAccountId: "acct_equipment",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      const [base] = seedWithPeriods("fp-source").fiscalPeriods;
      const seed: DbSnapshot = {
        fiscalPeriods: [
          {
            ...base!,
            phase: "post_closing",
            documentsReceivedCompleted: true,
            opening: {
              balanceLines: [
                { id: "a:現金", accountId: "a:現金", amount: 5000 },
                { id: "l:元入金", accountId: "l:元入金", amount: 5000 },
              ],
              journals: [],
            },
          },
          {
            ...base!,
            id: "fp-target",
            name: "fp-target",
            startDate: "2027-01-01",
            endDate: "2027-12-31",
            phase: targetPhase,
            opening: {
              balanceLines: [
                { id: "a:現金", accountId: "a:現金", amount: 1 },
                { id: "l:元入金", accountId: "l:元入金", amount: 1 },
              ],
              journals: [],
            },
          },
        ],
        entries: [
          {
            id: "e-sales",
            userId: "user-1",
            fiscalPeriodId: "fp-source",
            date: "2026-06-01",
            description: "sales",
            localId: null,
            businessRate: 1,
            lines: [
              line("e-sales-d", "debit", "acct_cash", 1000),
              line("e-sales-c", "credit", "acct_sales", 1000),
            ],
            createdAt: timestamp,
            updatedAt: timestamp,
          },
          {
            id: "e-accrued",
            userId: "user-1",
            fiscalPeriodId: "fp-source",
            date: "2026-12-31",
            description: "accrued",
            localId: null,
            businessRate: 1,
            lines: [
              line("e-accrued-d", "debit", "acct_supplies", 300),
              line("e-accrued-c", "credit", "acct_accrued_expense", 300),
            ],
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        ],
        fixedAssets: [
          fixedAsset("fa-source", "fp-source", "Camera", "2026-04-01"),
          fixedAsset("fa-target", "fp-target", "Typed by hand", "2026-11-01"),
          fixedAsset(
            "fa-bought",
            "fp-target",
            "Bought this year",
            "2027-02-01",
          ),
        ],
      };
      return seed;
    }

    it("applyCarryover overwrites the selected items of an existing period", async () => {
      const db = await ctx.makeSeededAdapter(carryoverSeed("journalizing"));

      const updated = await db.fiscalPeriods.applyCarryover("fp-target", {
        sourceFiscalPeriodId: "fp-source",
        carryBalances: true,
        reversalEntryIds: ["e-accrued"],
        carryFixedAssets: true,
      });

      expect(updated.openingBalancesCompleted).toBe(true);
      expect(byId(updated.opening.balanceLines)).toEqual(
        byId([
          { id: "a:現金", accountId: "a:現金", amount: 6000 },
          { id: "l:未払金", accountId: "l:未払金", amount: 300 },
          { id: "l:元入金", accountId: "l:元入金", amount: 5700 },
        ]),
      );
      expect(updated.opening.journals).toHaveLength(1);
      expect(updated.opening.journals[0]).toMatchObject({
        date: "2027-01-01",
        description: "再振替: accrued",
        businessRate: 1,
        lines: [
          { side: "debit", bookAccountId: "acct_accrued_expense", amount: 300 },
          { side: "credit", bookAccountId: "acct_supplies", amount: 300 },
        ],
      });
      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(updated);
      const assets = await db.fixedAssets.getAll("fp-target");
      expect(assets.map((asset) => asset.name).sort()).toEqual(
        ["Bought this year", "Camera"].sort(),
      );
      expect(assets.find((asset) => asset.name === "Camera")).toMatchObject({
        depreciationRate: 0.25,
        openingBookValue: 81_250,
      });
    });

    it("applyCarryover leaves unselected items untouched", async () => {
      const db = await ctx.makeSeededAdapter(carryoverSeed("journalizing"));
      const before = await db.fiscalPeriods.getById("fp-target");

      const updated = await db.fiscalPeriods.applyCarryover("fp-target", {
        sourceFiscalPeriodId: "fp-source",
        carryBalances: false,
        reversalEntryIds: null,
        carryFixedAssets: true,
      });

      expect(updated.opening).toEqual(before!.opening);
      const assets = await db.fixedAssets.getAll("fp-target");
      expect(assets.map((asset) => asset.name).sort()).toEqual(
        ["Bought this year", "Camera"].sort(),
      );
    });

    function withSaleRecordedInTarget(seed: DbSnapshot): DbSnapshot {
      return {
        ...seed,
        fixedAssets: seed.fixedAssets.map((asset) =>
          asset.id === "fa-target"
            ? {
                ...asset,
                status: "sold" as const,
                disposalDate: "2027-03-31",
                disposalPrice: 30000,
                disposalProceedsTo: "bank" as const,
              }
            : asset,
        ),
      };
    }

    it("applyCarryover refuses to replace fixed assets whose sale is recorded in the target, without changes", async () => {
      const db = await ctx.makeSeededAdapter(
        withSaleRecordedInTarget(carryoverSeed("journalizing")),
      );
      const before = await db.fiscalPeriods.getById("fp-target");
      const assetsBefore = await db.fixedAssets.getAll("fp-target");

      await expect(
        db.fiscalPeriods.applyCarryover("fp-target", {
          sourceFiscalPeriodId: "fp-source",
          carryBalances: true,
          reversalEntryIds: ["e-accrued"],
          carryFixedAssets: true,
        }),
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(before);
      expect(await db.fixedAssets.getAll("fp-target")).toEqual(assetsBefore);
    });

    it("applyCarryover keeps fixed assets whose sale is recorded in the target when they are not carried", async () => {
      const db = await ctx.makeSeededAdapter(
        withSaleRecordedInTarget(carryoverSeed("journalizing")),
      );
      const assetsBefore = await db.fixedAssets.getAll("fp-target");

      await db.fiscalPeriods.applyCarryover("fp-target", {
        sourceFiscalPeriodId: "fp-source",
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: false,
      });

      expect(await db.fixedAssets.getAll("fp-target")).toEqual(assetsBefore);
    });

    it("applyCarryover rejects a pre-closed target without changes", async () => {
      const db = await ctx.makeSeededAdapter(carryoverSeed("pre_closing"));
      const before = await db.fiscalPeriods.getById("fp-target");

      await expect(
        db.fiscalPeriods.applyCarryover("fp-target", {
          sourceFiscalPeriodId: "fp-source",
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: true,
        }),
      ).rejects.toThrow(/cannot receive carryover from phase pre_closing/);

      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(before);
      expect(await db.fixedAssets.getAll("fp-target")).toHaveLength(2);
    });

    function nextPeriodSeed(): DbSnapshot {
      const seed = carryoverSeed("journalizing");
      const [accrued] = seed.entries.filter(
        (entry) => entry.id === "e-accrued",
      );
      return {
        fiscalPeriods: seed.fiscalPeriods.filter(
          (period) => period.id !== "fp-target",
        ),
        entries: [
          ...seed.entries,
          {
            ...accrued!,
            id: "e-prepaid",
            description: "prepaid",
            lines: [
              {
                ...accrued!.lines[0]!,
                id: "e-prepaid-d",
                bookAccountId: "acct_prepaid_expense",
                amount: 200,
              },
              {
                ...accrued!.lines[1]!,
                id: "e-prepaid-c",
                bookAccountId: "acct_cash",
                amount: 200,
              },
            ],
          },
        ],
        fixedAssets: seed.fixedAssets.filter(
          (asset) => asset.fiscalPeriodId === "fp-source",
        ),
      };
    }

    const NEXT_YEAR = {
      sourceFiscalPeriodId: "fp-source",
      name: "fp-next",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      carryBalances: true,
      reversalEntryIds: ["e-accrued"],
      carryFixedAssets: true,
    };
    const byId = <Item extends { id: string }>(items: readonly Item[]) =>
      [...items].sort((left, right) => left.id.localeCompare(right.id));

    it("createNext makes the next period from a closed one: balance sheet rows, an accrual reversed, a prepaid expense under its own name, the asset's opening book value", async () => {
      const db = await ctx.makeSeededAdapter(nextPeriodSeed());

      const next = await db.fiscalPeriods.createNext("user-1", NEXT_YEAR);

      expect(next.openingBalancesCompleted).toBe(true);
      expect(byId(next.opening.balanceLines)).toEqual(
        byId([
          { id: "a:現金", accountId: "a:現金", amount: 5800 },
          { id: "a:前払費用", accountId: "a:前払費用", amount: 200 },
          { id: "l:未払金", accountId: "l:未払金", amount: 300 },
          { id: "l:元入金", accountId: "l:元入金", amount: 5700 },
        ]),
      );
      expect(next.opening.journals).toHaveLength(1);
      expect(next.opening.journals[0]).toMatchObject({
        date: "2027-01-01",
        description: "再振替: accrued",
        businessRate: 1,
        lines: [
          { side: "debit", bookAccountId: "acct_accrued_expense", amount: 300 },
          { side: "credit", bookAccountId: "acct_supplies", amount: 300 },
        ],
      });
      expect(await db.fiscalPeriods.getById(next.id)).toEqual(next);
      const [camera] = await db.fixedAssets.getAll(next.id);
      expect(camera).toMatchObject({
        name: "Camera",
        depreciationRate: 0.25,
        openingBookValue: 81_250,
      });
    });

    it("createNext leaves the opening to be entered when the balances are not carried", async () => {
      const db = await ctx.makeSeededAdapter(nextPeriodSeed());

      const next = await db.fiscalPeriods.createNext("user-1", {
        ...NEXT_YEAR,
        carryBalances: false,
        reversalEntryIds: [],
        carryFixedAssets: false,
      });

      expect(next.openingBalancesCompleted).toBe(false);
      expect(next.opening).toEqual(emptyOpening());
      expect(await db.fixedAssets.getAll(next.id)).toEqual([]);
    });

    it("createNext refuses a period that does not start on the day after, one that overlaps, a source of another user and a source not closed, and makes nothing", async () => {
      const db = await ctx.makeSeededAdapter(nextPeriodSeed());
      const notClosed = await db.fiscalPeriods.create("user-1", {
        name: "not closed",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      });

      await expect(
        db.fiscalPeriods.createNext("user-1", {
          ...NEXT_YEAR,
          startDate: "2027-02-01",
          endDate: "2027-12-31",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        db.fiscalPeriods.createNext("user-2", NEXT_YEAR),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        db.fiscalPeriods.createNext("user-1", {
          ...NEXT_YEAR,
          sourceFiscalPeriodId: notClosed.id,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
      await db.fiscalPeriods.create("user-1", {
        name: "made meanwhile",
        startDate: "2027-06-01",
        endDate: "2027-12-31",
      });
      await expect(
        db.fiscalPeriods.createNext("user-1", NEXT_YEAR),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(
        (await db.fiscalPeriods.getAll("user-1")).map((period) => period.name),
      ).not.toContain("fp-next");
    });

    it("applyCarryover rejects a source that is not fully closed", async () => {
      const seed = carryoverSeed("journalizing");
      seed.fiscalPeriods[0] = {
        ...seed.fiscalPeriods[0]!,
        documentsReceivedCompleted: false,
      };
      const db = await ctx.makeSeededAdapter(seed);
      const before = await db.fiscalPeriods.getById("fp-target");

      await expect(
        db.fiscalPeriods.applyCarryover("fp-target", {
          sourceFiscalPeriodId: "fp-source",
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: false,
        }),
      ).rejects.toThrow(/requires closing and document receipt completion/);

      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(before);
    });

    function sourceArchive(seed: DbSnapshot): FiscalPeriodArchiveDbImportInput {
      const source = seed.fiscalPeriods.find(
        (period) => period.id === "fp-source",
      )!;
      return {
        fiscalPeriod: {
          name: source.name,
          startDate: source.startDate,
          endDate: source.endDate,
          phase: source.phase,
          openingBalancesCompleted: source.openingBalancesCompleted,
          documentsReceivedCompleted: source.documentsReceivedCompleted,
          masterSetId: source.masterSetId,
          opening: source.opening,
        },
        entries: seed.entries
          .filter((entry) => entry.fiscalPeriodId === "fp-source")
          .map((entry) => ({
            date: entry.date,
            description: entry.description,
            localId: entry.localId,
            businessRate: entry.businessRate,
            lines: entry.lines.map(({ id: _id, ...line }) => line),
          })),
        fixedAssets: seed.fixedAssets
          .filter((asset) => asset.fiscalPeriodId === "fp-source")
          .map((asset) => ({
            name: asset.name,
            acquisitionDate: asset.acquisitionDate,
            acquisitionCost: asset.acquisitionCost,
            acquisitionPaidFrom: asset.acquisitionPaidFrom,
            usefulLife: asset.usefulLife,
            depreciationMethod: asset.depreciationMethod,
            depreciationRate: asset.depreciationRate,
            openingBookValue: asset.openingBookValue,
            businessRate: asset.businessRate,
            status: asset.status,
            disposalDate: asset.disposalDate,
            disposalPrice: asset.disposalPrice,
            disposalProceedsTo: asset.disposalProceedsTo,
            bookAccountId: asset.bookAccountId,
          })),
      };
    }

    function targetOnlyBook(seed: DbSnapshot): DbSnapshot {
      return {
        fiscalPeriods: seed.fiscalPeriods.filter(
          (period) => period.id !== "fp-source",
        ),
        entries: seed.entries.filter(
          (entry) => entry.fiscalPeriodId !== "fp-source",
        ),
        fixedAssets: seed.fixedAssets.filter(
          (asset) => asset.fiscalPeriodId !== "fp-source",
        ),
      };
    }

    it("applyCarryoverFromArchive carries a period kept in another book", async () => {
      const seed = carryoverSeed("journalizing");
      const db = await ctx.makeSeededAdapter(targetOnlyBook(seed));

      const updated = await db.fiscalPeriods.applyCarryoverFromArchive(
        "fp-target",
        {
          archive: sourceArchive(seed),
          carryBalances: true,
          reversalEntryIndexes: [1],
          carryFixedAssets: true,
        },
      );

      expect(updated.openingBalancesCompleted).toBe(true);
      expect(updated.opening.balanceLines).toEqual(
        expect.arrayContaining([
          { id: "a:現金", accountId: "a:現金", amount: 6000 },
          { id: "l:元入金", accountId: "l:元入金", amount: 5700 },
        ]),
      );
      expect(updated.opening.journals).toHaveLength(1);
      expect(updated.opening.journals[0]!.date).toBe("2027-01-01");
      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(updated);
      const assets = await db.fixedAssets.getAll("fp-target");
      expect(assets.map((asset) => asset.name).sort()).toEqual(
        ["Bought this year", "Camera"].sort(),
      );
      expect(await db.fiscalPeriods.getAll("user-1")).toHaveLength(1);
    });

    it("applyCarryoverFromArchive leaves unselected items untouched", async () => {
      const seed = carryoverSeed("journalizing");
      const db = await ctx.makeSeededAdapter(targetOnlyBook(seed));
      const before = await db.fiscalPeriods.getById("fp-target");

      const updated = await db.fiscalPeriods.applyCarryoverFromArchive(
        "fp-target",
        {
          archive: sourceArchive(seed),
          carryBalances: false,
          reversalEntryIndexes: null,
          carryFixedAssets: true,
        },
      );

      expect(updated.opening).toEqual(before!.opening);
      const assets = await db.fixedAssets.getAll("fp-target");
      expect(assets.map((asset) => asset.name).sort()).toEqual(
        ["Bought this year", "Camera"].sort(),
      );
    });

    it("applyCarryoverFromArchive rejects an archive that is not fully closed", async () => {
      const seed = carryoverSeed("journalizing");
      const db = await ctx.makeSeededAdapter(targetOnlyBook(seed));
      const before = await db.fiscalPeriods.getById("fp-target");
      const archive = sourceArchive(seed);

      await expect(
        db.fiscalPeriods.applyCarryoverFromArchive("fp-target", {
          archive: {
            ...archive,
            fiscalPeriod: {
              ...archive.fiscalPeriod,
              documentsReceivedCompleted: false,
            },
          },
          carryBalances: true,
          reversalEntryIndexes: null,
          carryFixedAssets: true,
        }),
      ).rejects.toThrow(/requires closing and document receipt completion/);

      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(before);
      expect(await db.fixedAssets.getAll("fp-target")).toHaveLength(2);
    });

    it("applyCarryoverFromArchive rejects a reversal entry outside the archive", async () => {
      const seed = carryoverSeed("journalizing");
      const db = await ctx.makeSeededAdapter(targetOnlyBook(seed));
      const before = await db.fiscalPeriods.getById("fp-target");

      await expect(
        db.fiscalPeriods.applyCarryoverFromArchive("fp-target", {
          archive: sourceArchive(seed),
          carryBalances: true,
          reversalEntryIndexes: [5],
          carryFixedAssets: true,
        }),
      ).rejects.toThrow(
        /Reversal entry index 5 is outside the archive entries/,
      );

      expect(await db.fiscalPeriods.getById("fp-target")).toEqual(before);
      expect(await db.fixedAssets.getAll("fp-target")).toHaveLength(2);
    });

    it("deletes child entries and fixed assets with the fiscal period", async () => {
      const db = await makeDb();
      const period = await db.fiscalPeriods.create("user-1", {
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      await db.fiscalPeriods.start(period.id);
      await db.fiscalPeriods.patch(period.id, {
        openingBalancesCompleted: true,
      });
      const entry = await db.entries.create("user-1", period.id, {
        date: "2026-04-01",
        description: "entry",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId: null,
      });
      const asset = await db.fixedAssets.create("user-1", period.id, {
        name: "Camera",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 3,
        depreciationMethod: "straight_line",
        depreciationRate: 0.334,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      });
      await db.preClosings.run(period.id);

      await db.fiscalPeriods.remove(period.id);

      expect(await db.fiscalPeriods.getById(period.id)).toBeNull();
      expect(await db.entries.getAll(period.id)).toEqual([]);
      expect(await db.fixedAssets.getAll(period.id)).toEqual([]);
      expect(await db.entries.getById(entry.id)).toBeNull();
      expect(await db.fixedAssets.getById(asset.id)).toBeNull();
    });

    it("keeps a fiscal period whose data was purged as it is and refuses to change it", async () => {
      const purgedPeriod = {
        ...seedWithPeriods("fp-purged").fiscalPeriods[0]!,
        phase: "post_closing" as const,
        documentsReceivedCompleted: true,
        archiveStatus: "purged" as const,
        archivedAt: "2027-03-01T00:00:00.000Z",
      };
      const db = await ctx.makeSeededAdapter({
        fiscalPeriods: [purgedPeriod],
        entries: [],
        fixedAssets: [],
      });

      const stored = await db.fiscalPeriods.getById("fp-purged");

      expect(stored?.archiveStatus).toBe("purged");
      await expect(
        db.fiscalPeriods.patch("fp-purged", { name: "renamed" }),
      ).rejects.toThrow(/purged fiscal period cannot be updated/);
      await expect(
        db.fiscalPeriods.create("user-1", {
          name: "same dates",
          startDate: purgedPeriod.startDate,
          endDate: purgedPeriod.endDate,
        }),
      ).resolves.toMatchObject({ archiveStatus: "active" });
    });

    it("imports archived fiscal periods with child records in one operation", async () => {
      const db = await makeDb();
      const archiveInput: FiscalPeriodArchiveDbImportInput = {
        fiscalPeriod: {
          name: "Archived FY2026",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "post_closing",
          openingBalancesCompleted: true,
          documentsReceivedCompleted: true,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [
          {
            date: "2026-04-01",
            description: "imported entry",
            localId: "source-entry-1",
            businessRate: 1,
            lines: [testEntryLine, testCreditEntryLine],
          },
        ],
        fixedAssets: [
          {
            name: "Imported Camera",
            acquisitionDate: "2026-04-01",
            acquisitionCost: 100000,
            acquisitionPaidFrom: null,
            usefulLife: 3,
            depreciationMethod: "straight_line",
            depreciationRate: 0.334,
            openingBookValue: null,
            businessRate: 1,
            bookAccountId: "acct_equipment",
            status: "sold",
            disposalDate: "2026-12-01",
            disposalPrice: 50000,
            disposalProceedsTo: "owner",
          },
        ],
      };
      const imported = await db.fiscalPeriods.importArchived(
        "user-1",
        archiveInput,
      );

      expect(imported.archiveStatus).toBe("active");
      expect(imported.phase).toBe("post_closing");
      expect(imported.masterSetId).toBe("jp-2026");
      expect(await db.fiscalPeriods.getAll("user-1")).toEqual([imported]);
      expect(await db.entries.getAll(imported.id)).toHaveLength(1);
      expect((await db.fixedAssets.getAll(imported.id))[0]).toMatchObject({
        name: "Imported Camera",
        status: "sold",
        disposalDate: "2026-12-01",
        disposalProceedsTo: "owner",
      });
      await expect(
        db.fiscalPeriods.importArchived("user-1", archiveInput),
      ).rejects.toThrow(/overlaps active fiscal period/);
      expect(await db.fiscalPeriods.getAll("user-1")).toHaveLength(1);
    });

    it("keeps the version of accounts and categories written in an imported archive, even one it does not know", async () => {
      const db = await makeDb();
      const imported = await db.fiscalPeriods.importArchived("user-1", {
        fiscalPeriod: {
          name: "Archived FY2030",
          startDate: "2030-01-01",
          endDate: "2030-12-31",
          phase: "journalizing",
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2099",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [],
        fixedAssets: [],
      });

      expect(imported.masterSetId).toBe("jp-2099");
      expect((await db.fiscalPeriods.getById(imported.id))?.masterSetId).toBe(
        "jp-2099",
      );
    });

    it("reads an imported archive's entries and fixed assets back in the archive's order", async () => {
      const db = await makeDb();
      const descriptions = Array.from(
        { length: 30 },
        (_, index) => `archived-${index}`,
      );
      const assetNames = Array.from(
        { length: 12 },
        (_, index) => `asset-${index}`,
      );

      const imported = await db.fiscalPeriods.importArchived("user-1", {
        fiscalPeriod: {
          name: "Archived FY2026",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "post_closing",
          openingBalancesCompleted: true,
          documentsReceivedCompleted: true,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: descriptions.map((description) =>
          testEntryInput(null, description),
        ),
        fixedAssets: assetNames.map((name) => ({
          name,
          acquisitionDate: "2026-04-01",
          acquisitionCost: 100000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line" as const,
          depreciationRate: 0.25,
          openingBookValue: null,
          businessRate: 1,
          bookAccountId: "acct_equipment",
          status: "active" as const,
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
        })),
      });

      expect(
        (await db.entries.getAll(imported.id)).map(
          (entry) => entry.description,
        ),
      ).toEqual(descriptions);
      expect(
        (await db.fixedAssets.getAll(imported.id)).map((asset) => asset.name),
      ).toEqual(assetNames);
    });

    it("rejects an invalid archived child record without importing the period", async () => {
      const db = await makeDb();
      const archiveInput: FiscalPeriodArchiveDbImportInput = {
        fiscalPeriod: {
          name: "Invalid archive",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          openingBalancesCompleted: true,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [
          {
            date: "2027-01-01",
            description: "outside period",
            businessRate: 1,
            lines: [testEntryLine, testCreditEntryLine],
            localId: null,
          },
        ],
        fixedAssets: [],
      };

      await expect(
        db.fiscalPeriods.importArchived("user-1", archiveInput),
      ).rejects.toThrow(/must be within fiscal period/);
      expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
    });

    it("rejects oversized archive data before importing", async () => {
      const db = await makeDb();
      const base: FiscalPeriodArchiveDbImportInput = {
        fiscalPeriod: {
          name: "Oversized archive",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
          opening: { balanceLines: [], journals: [] },
        },
        entries: [],
        fixedAssets: [],
      };
      const entry = {
        date: "2026-04-01",
        description: "a".repeat(MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES),
        localId: null,
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
      };

      await expect(
        db.fiscalPeriods.importArchived("user-1", {
          ...base,
          entries: [entry],
        }),
      ).rejects.toThrow(/archive exceeds the size limit/);

      expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
    });
  });

  describe(`OpenkkDbPort conformance [${label}] / entries`, () => {
    it.each(["create", "update", "importMany"] as const)(
      "rejects an omitted localId on %s",
      async (operation) => {
        const db = await makeDb();
        const period = await createTestFiscalPeriod(db);
        const input = testEntryInput(null, "Imported entry");
        const original = await db.entries.create("user-1", period.id, input);
        Reflect.deleteProperty(input, "localId");

        const result =
          operation === "create"
            ? db.entries.create("user-1", period.id, input)
            : operation === "update"
              ? db.entries.update(original.id, input)
              : db.entries.importMany("user-1", period.id, [input]);

        await expect(result).rejects.toMatchObject({ statusCode: 400 });
        expect(await db.entries.getAll(period.id)).toEqual([original]);
      },
    );

    it("answers a created or updated entry with the line fields it stores and no others", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const withUnknownLineKey = {
        ...testEntryInput(null, "家賃"),
        lines: [{ ...testEntryLine, memo: "保存しない" }, testCreditEntryLine],
      };

      const created = await db.entries.create(
        "user-1",
        period.id,
        withUnknownLineKey,
      );
      const createdLines = created.lines;
      const updated = await db.entries.update(created.id, withUnknownLineKey);

      expect(createdLines[0]).not.toHaveProperty("memo");
      expect(updated.lines[0]).not.toHaveProperty("memo");
      expect(await db.entries.getById(created.id)).toEqual(updated);
    });

    it("refuses text with U+0000, which SQLite would cut when it reads the period back, and keeps the period readable", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const kept = await db.entries.create(
        "user-1",
        period.id,
        testEntryInput(null, "家賃"),
      );

      for (const attempt of [
        db.entries.create(
          "user-1",
          period.id,
          testEntryInput(null, "\u0000家賃"),
        ),
        db.entries.update(kept.id, testEntryInput(null, "家\u0000賃")),
        db.entries.importMany("user-1", period.id, [
          testEntryInput(null, "ok"),
          {
            ...testEntryInput(null, "取引先"),
            lines: [
              { ...testEntryLine, partnerName: "\u0000" },
              testCreditEntryLine,
            ],
          },
        ]),
        db.fiscalPeriods.patch(period.id, { name: "年\u0000" }),
      ]) {
        await expect(attempt).rejects.toMatchObject({ statusCode: 400 });
      }
      expect(await db.entries.getAll(period.id)).toEqual([kept]);
      expect((await db.fiscalPeriods.getById(period.id))?.name).toBe(
        period.name,
      );
    });

    it("refuses an entry number that only closing makes, however the entry is written", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const ordinary = await db.entries.create(
        "user-1",
        period.id,
        testEntryInput("A-1", "ordinary entry"),
      );
      const reserved = testEntryInput("virtual:typed-by-hand", "typed entry");

      await expect(
        db.entries.create("user-1", period.id, reserved),
      ).rejects.toThrow(/reserved/);
      await expect(
        db.entries.importMany("user-1", period.id, [reserved]),
      ).rejects.toThrow(/reserved/);
      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [],
          creates: [reserved],
          removeIds: [],
        }),
      ).rejects.toThrow(/reserved/);
      await expect(db.entries.update(ordinary.id, reserved)).rejects.toThrow(
        /reserved/,
      );
      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.localId),
      ).toEqual(["A-1"]);
    });

    it("rejects an entry whose fiscal period does not exist", async () => {
      const db = await makeDb();
      await expect(
        db.entries.create("user-1", "missing", {
          date: "2026-04-01",
          description: "orphan",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
          localId: null,
        }),
      ).rejects.toThrow(/fiscal period not found/);
    });

    it("enforces balanced integer entries and period dates at the persistence boundary", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const base = {
        date: "2026-04-01",
        description: "invalid entry",
        businessRate: 1,
        localId: null,
      };

      await expect(
        db.entries.create("user-1", period.id, {
          ...base,
          lines: [testEntryLine],
        }),
      ).rejects.toThrow(/positive debit and credit lines/);
      await expect(
        db.entries.create("user-1", period.id, {
          ...base,
          lines: [
            { ...testEntryLine, amount: 1000.5 },
            { ...testCreditEntryLine, amount: 1000.5 },
          ],
        }),
      ).rejects.toThrow(/safe integer/);
      await expect(
        db.entries.create("user-1", period.id, {
          ...base,
          date: "2027-01-01",
          lines: [testEntryLine, testCreditEntryLine],
        }),
      ).rejects.toThrow(/must be within fiscal period/);
      await expect(
        db.entries.create("user-1", period.id, {
          ...base,
          lines: Array.from(
            { length: MAX_ENTRY_LINES + 1 },
            () => testEntryLine,
          ),
        }),
      ).rejects.toThrow(/1,000 line limit/);

      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("rejects unknown book-account references at the persistence boundary", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      await expect(
        db.entries.create("user-1", period.id, {
          date: "2026-04-01",
          description: "invalid account reference",
          businessRate: 1,
          lines: [
            { ...testEntryLine, bookAccountId: "unknown-account" },
            testCreditEntryLine,
          ],
          localId: null,
        }),
      ).rejects.toThrow(/references unknown/);

      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("round-trips custom entry-line categories", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      const created = await db.entries.create("user-1", period.id, {
        date: "2026-04-01",
        description: "custom categories",
        businessRate: 1,
        lines: [
          {
            ...testEntryLine,
            taxCategoryId: "custom-tax",
            businessCategoryId: "custom-business",
          },
          testCreditEntryLine,
        ],
        localId: null,
      });

      expect(created.lines[0]).toMatchObject({
        taxCategoryId: "custom-tax",
        businessCategoryId: "custom-business",
      });
      await expect(db.entries.getAll(period.id)).resolves.toEqual([created]);
    });

    it("rejects a child write whose user does not own the fiscal period", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      await expect(
        db.entries.create("user-2", period.id, {
          date: "2026-04-01",
          description: "wrong owner",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
          localId: null,
        }),
      ).rejects.toThrow(/fiscal period not found/);
      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("creates, filters, updates, and deletes entries", async () => {
      const db = await makeDb();
      const firstPeriod = await createTestFiscalPeriod(db);
      const secondCreated = await db.fiscalPeriods.create("user-1", {
        name: "Second",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
      await db.fiscalPeriods.start(secondCreated.id);
      const secondPeriod = await db.fiscalPeriods.patch(secondCreated.id, {
        openingBalancesCompleted: true,
      });
      const original = await db.entries.create("user-1", firstPeriod.id, {
        date: "2026-04-15",
        description: "before",
        localId: "local-1",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
      });
      await db.entries.create("user-1", secondPeriod.id, {
        date: "2027-04-16",
        description: "other fp",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId: null,
      });

      expect(
        (await db.entries.getAll(firstPeriod.id)).map((entry) => entry.id),
      ).toEqual([original.id]);

      const updated = await db.entries.update(original.id, {
        date: "2026-05-01",
        description: "after",
        businessRate: 0.5,
        lines: [
          { ...testEntryLine, amount: 2000 },
          { ...testCreditEntryLine, amount: 2000 },
        ],
        localId: null,
      });
      expect(updated.id).toBe(original.id);
      expect(updated.description).toBe("after");
      expect(updated.businessRate).toBe(0.5);

      await db.entries.remove(original.id);
      expect(await db.entries.getById(original.id)).toBeNull();
    });

    it("preserves a null localId when reading and updating an entry", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const created = await db.entries.create("user-1", period.id, {
        date: "2026-04-15",
        description: "without external id",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId: null,
      });

      expect((await db.entries.getById(created.id))?.localId).toBeNull();

      const updated = await db.entries.update(created.id, {
        date: "2026-04-16",
        description: "updated without external id",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId: null,
      });
      expect(updated.localId).toBeNull();
      expect(updated.description).toBe("updated without external id");

      await db.entries.remove(created.id);
      expect(await db.entries.getById(created.id)).toBeNull();
    });

    it("applies removals, updates and additions together", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const entryOf = (description: string, localId: string | null) => ({
        date: "2026-04-15",
        description,
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId,
      });
      const kept = await db.entries.create(
        "user-1",
        period.id,
        entryOf("kept", "1"),
      );
      const changed = await db.entries.create(
        "user-1",
        period.id,
        entryOf("before", "2"),
      );
      const removed = await db.entries.create(
        "user-1",
        period.id,
        entryOf("removed", "3"),
      );

      await db.entries.applyChanges("user-1", period.id, {
        updates: [{ id: changed.id, input: entryOf("after", "2") }],
        creates: [entryOf("added", "3"), entryOf("added without number", null)],
        removeIds: [removed.id],
      });

      const stored = await db.entries.getAll(period.id);
      expect(stored.map((entry) => entry.description).sort()).toEqual(
        ["added", "added without number", "after", "kept"].sort(),
      );
      expect(stored.find((entry) => entry.id === kept.id)?.description).toBe(
        "kept",
      );
      expect(await db.entries.getById(removed.id)).toBeNull();
    });

    it("changes nothing when one of the changes is refused", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const entryOf = (description: string, localId: string | null) => ({
        date: "2026-04-15",
        description,
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId,
      });
      const changed = await db.entries.create(
        "user-1",
        period.id,
        entryOf("before", "1"),
      );
      const removed = await db.entries.create(
        "user-1",
        period.id,
        entryOf("removed", "2"),
      );
      const before = await db.entries.getAll(period.id);

      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [{ id: changed.id, input: entryOf("after", "1") }],
          creates: [entryOf("clashes with the kept number", "1")],
          removeIds: [removed.id],
        }),
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(await db.entries.getAll(period.id)).toEqual(before);
    });

    it("refuses a batch that removes or changes an entry of another period, leaving that entry as it was", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const other = await db.fiscalPeriods.create("user-1", {
        name: "Next period",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
      await db.fiscalPeriods.start(other.id);
      const ofTheOtherPeriod = await db.entries.create("user-1", other.id, {
        date: "2027-03-01",
        description: "another period",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
        localId: null,
      });

      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [],
          creates: [],
          removeIds: [ofTheOtherPeriod.id],
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [
            {
              id: ofTheOtherPeriod.id,
              input: {
                date: "2026-03-01",
                description: "moved",
                businessRate: 1,
                lines: [testEntryLine, testCreditEntryLine],
                localId: null,
              },
            },
          ],
          creates: [],
          removeIds: [],
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      expect(await db.entries.getAll(other.id)).toEqual([ofTheOtherPeriod]);
    });

    it("rejects an invalid import batch atomically", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      await expect(
        db.entries.importMany("user-1", period.id, [
          {
            date: "2026-04-01",
            description: "valid",
            businessRate: 1,
            lines: [testEntryLine, testCreditEntryLine],
            localId: null,
          },
          {
            date: "2026-04-02",
            description: "invalid",
            businessRate: 1,
            lines: [testEntryLine],
            localId: null,
          },
        ]),
      ).rejects.toThrow(/positive debit and credit lines/);

      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("rejects an oversized import line total before allocating records", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const repeatedLines = Array.from(
        { length: MAX_ENTRY_LINES },
        () => testEntryLine,
      );
      const oversized = Array.from(
        { length: MAX_ENTRY_IMPORT_LINES / MAX_ENTRY_LINES + 1 },
        (_, index) => ({
          date: "2026-04-01",
          description: `many lines ${index}`,
          businessRate: 1,
          lines: repeatedLines,
          localId: null,
        }),
      );

      await expect(
        db.entries.importMany("user-1", period.id, oversized),
      ).rejects.toThrow(/100,000 line limit/);
      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("importMany is idempotent on localId across calls and within a batch", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const first = await db.entries.importMany("user-1", period.id, [
        {
          date: "2026-04-01",
          description: "a",
          localId: "L1",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        },
        {
          date: "2026-04-02",
          description: "b",
          localId: "L2",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        },
      ]);
      expect(first).toHaveLength(2);

      const second = await db.entries.importMany("user-1", period.id, [
        {
          date: "2026-04-01",
          description: "a-again",
          localId: "L1",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        },
        {
          date: "2026-04-03",
          description: "c",
          localId: "L3",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        },
        {
          date: "2026-04-03",
          description: "c-dup",
          localId: "L3",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        },
      ]);
      expect(second.map((entry) => entry.description)).toEqual(["c"]);
      expect(await db.entries.getAll(period.id)).toHaveLength(3);
    });

    it("enforces localId uniqueness within a fiscal period", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const input = {
        date: "2026-04-01",
        description: "source entry",
        localId: "same-source-id",
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
      };
      await db.entries.create("user-1", period.id, input);
      const other = await db.entries.create("user-1", period.id, {
        ...input,
        localId: "other-source-id",
      });

      await expect(
        db.entries.create("user-1", period.id, input),
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(db.entries.update(other.id, input)).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(await db.entries.getById(other.id)).toEqual(other);
    });

    it("rejects a blank localId instead of treating it as a unique value", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);

      await expect(
        db.entries.create("user-1", period.id, {
          date: "2026-04-01",
          description: "blank local id",
          localId: "",
          businessRate: 1,
          lines: [testEntryLine, testCreditEntryLine],
        }),
      ).rejects.toThrow(/localId must be a non-blank string/);
      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("importMany always inserts entries without a localId", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const batch = ["x", "y"].map((description) =>
        testEntryInput(null, description),
      );

      expect(
        await db.entries.importMany("user-1", period.id, batch),
      ).toHaveLength(2);
      expect(
        await db.entries.importMany("user-1", period.id, batch),
      ).toHaveLength(2);
      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.description),
      ).toEqual(["x", "y", "x", "y"]);
    });

    it("reads entries of one date back in the order they were written in one batch", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const descriptions = Array.from(
        { length: 40 },
        (_, index) => `same-day-${index}`,
      );

      await db.entries.importMany(
        "user-1",
        period.id,
        descriptions.map((description) => testEntryInput(null, description)),
      );

      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.description),
      ).toEqual(descriptions);
    });

    it("keeps the written order after an entry in the middle is updated and one is removed", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const created = await db.entries.importMany(
        "user-1",
        period.id,
        ["a", "b", "c", "d"].map((description) =>
          testEntryInput(null, description),
        ),
      );

      await db.entries.update(created[1]!.id, testEntryInput(null, "b2"));
      await db.entries.remove(created[2]!.id);
      await db.entries.create("user-1", period.id, testEntryInput(null, "e"));

      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.description),
      ).toEqual(["a", "b2", "d", "e"]);
    });

    it("imports a large batch without changing input order", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const inputs = Array.from({ length: 501 }, (_, index) => ({
        date: "2026-04-01",
        description: `entry-${index}`,
        localId: `local-${index}`,
        businessRate: 1,
        lines: [testEntryLine, testCreditEntryLine],
      }));

      const created = await db.entries.importMany("user-1", period.id, inputs);

      expect(created).toHaveLength(501);
      expect(created.map(({ description }) => description)).toEqual(
        inputs.map(({ description }) => description),
      );
    });
  });

  describe(`OpenkkDbPort conformance [${label}] / fixedAssets`, () => {
    it("rejects a fixed asset whose fiscal period does not exist", async () => {
      const db = await makeDb();
      await expect(
        db.fixedAssets.create("user-1", "missing", {
          name: "Camera",
          acquisitionDate: "2026-04-01",
          acquisitionCost: 100000,
          acquisitionPaidFrom: null,
          usefulLife: 3,
          depreciationMethod: "straight_line",
          depreciationRate: 0.334,
          openingBookValue: null,
          businessRate: 1,
          bookAccountId: "acct_equipment",
        }),
      ).rejects.toThrow(/fiscal period not found/);
    });

    it("create / getAll / patch / remove round-trip", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const asset = await db.fixedAssets.create("user-1", period.id, {
        name: "Camera",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 3,
        depreciationMethod: "straight_line",
        depreciationRate: 0.334,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      });

      expect(await db.fixedAssets.getAll(period.id)).toEqual([asset]);

      const updated = await db.fixedAssets.patch(asset.id, {
        businessRate: 0.7,
        status: "disposed",
        disposalDate: "2026-12-31",
        disposalPrice: null,
      });
      expect(updated).toMatchObject({
        businessRate: 0.7,
        status: "disposed",
        disposalDate: "2026-12-31",
        disposalPrice: null,
        name: "Camera",
      });

      await db.fixedAssets.remove(asset.id);
      expect(await db.fixedAssets.getAll(period.id)).toEqual([]);
    });

    it("rejects inconsistent, zero-cost, and wrong-owner fixed assets", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const base = {
        name: "Camera",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 3,
        depreciationMethod: "straight_line" as const,
        depreciationRate: 0.334,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      };

      await expect(
        db.fixedAssets.create("user-2", period.id, base),
      ).rejects.toThrow(/fiscal period not found/);
      await expect(
        db.fixedAssets.create("user-1", period.id, {
          ...base,
          acquisitionCost: 0,
          acquisitionPaidFrom: null,
        }),
      ).rejects.toThrow(/positive integer/);
      await expect(
        db.fixedAssets.create("user-1", period.id, {
          ...base,
          usefulLife: MAX_FIXED_ASSET_USEFUL_LIFE_YEARS + 1,
        }),
      ).rejects.toThrow(/must not exceed 100 years/);

      const asset = await db.fixedAssets.create("user-1", period.id, base);
      await expect(
        db.fixedAssets.patch(asset.id, {
          status: "disposed",
          disposalDate: "2026-12-31",
          disposalPrice: 20000,
        }),
      ).rejects.toThrow(/must not have a disposal price/);
      expect(await db.fixedAssets.getById(asset.id)).toMatchObject({
        status: "active",
        disposalDate: null,
        disposalPrice: null,
      });
    });

    it("keeps where the proceeds of a sale went and refuses it for anything but a sale", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const asset = await db.fixedAssets.create("user-1", period.id, {
        name: "Camera",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        depreciationRate: 0.25,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      });
      expect(asset.disposalProceedsTo).toBeNull();

      await expect(
        db.fixedAssets.patch(asset.id, {
          status: "disposed",
          disposalDate: "2026-12-31",
          disposalProceedsTo: "cash",
        }),
      ).rejects.toThrow(/disposal proceeds destination/);
      const sold = await db.fixedAssets.patch(asset.id, {
        status: "sold",
        disposalDate: "2026-12-31",
        disposalPrice: 30000,
        disposalProceedsTo: "cash",
      });
      expect(sold.disposalProceedsTo).toBe("cash");
      expect(await db.fixedAssets.getById(asset.id)).toMatchObject({
        status: "sold",
        disposalProceedsTo: "cash",
      });
    });
  });

  describe(`OpenkkDbPort conformance [${label}] / closings`, () => {
    it("rejects a closing whose fiscal period does not exist", async () => {
      const db = await makeDb();
      await expect(db.preClosings.run("missing")).rejects.toThrow(
        /fiscal period not found/,
      );
    });

    it("refuses to import or overwrite entries of a period closed provisionally, and changes nothing", async () => {
      const db = await ctx.makeSeededAdapter(
        seedWithGeneratedEntryLeftOpen("fp-closing"),
      );
      const period = { id: "fp-closing" };
      const ordinary = await db.entries.create(
        "user-1",
        period.id,
        testEntryInput("ordinary", "an entry before the closing"),
      );
      await db.preClosings.run(period.id);
      const before = await db.entries.getAll(period.id);

      await expect(
        db.entries.importMany("user-1", period.id, [
          testEntryInput("imported", "an entry after the closing"),
        ]),
      ).rejects.toThrow(/cannot import entries from phase pre_closing/);
      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [
            {
              id: ordinary.id,
              input: testEntryInput("ordinary", "changed after the closing"),
            },
          ],
          creates: [],
          removeIds: [],
        }),
      ).rejects.toThrow(/cannot apply entry changes from phase pre_closing/);
      await expect(
        db.entries.applyChanges("user-1", period.id, {
          updates: [],
          creates: [testEntryInput("created", "added after the closing")],
          removeIds: [ordinary.id],
        }),
      ).rejects.toThrow(/cannot apply entry changes from phase pre_closing/);

      expect(await db.entries.getAll(period.id)).toEqual(before);
    });

    it("commits generated entries and final closing in one transition", async () => {
      const db = await ctx.makeSeededAdapter(
        seedWithGeneratedEntryLeftOpen("fp-closing"),
      );
      const period = { id: "fp-closing" };
      await db.preClosings.run(period.id);

      const closed = await db.closings.run(period.id, [
        testEntryInput("virtual:final", "final generated entry"),
      ]);

      expect(closed.phase).toBe("post_closing");
      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.localId),
      ).toEqual(["virtual:final"]);
      await expect(
        db.entries.create(
          "user-1",
          period.id,
          testEntryInput("ordinary", "late entry"),
        ),
      ).rejects.toThrow(/cannot create entry from phase post_closing/);
      await expect(
        db.fixedAssets.create("user-1", period.id, {
          name: "late asset",
          acquisitionDate: "2026-12-31",
          acquisitionCost: 1000,
          acquisitionPaidFrom: null,
          usefulLife: 1,
          depreciationMethod: "straight_line",
          depreciationRate: 1,
          openingBookValue: null,
          businessRate: 1,
          bookAccountId: "acct_equipment",
        }),
      ).rejects.toThrow(/cannot create fixed asset from phase post_closing/);
      await expect(
        db.fiscalPeriods.patch(period.id, { name: "late rename" }),
      ).rejects.toThrow(
        /only allows document receipt completion after closing/,
      );
    });

    it("runs pre-closing only on a started period with a completed opening, once, and cancels it only before closing", async () => {
      const db = await makeDb();
      const notStarted = await db.fiscalPeriods.create("user-1", {
        name: "not started",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
      });
      const openingNotCompleted = await db.fiscalPeriods.create("user-1", {
        name: "opening not completed",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
      await db.fiscalPeriods.start(openingNotCompleted.id);
      const period = await createTestFiscalPeriod(db);

      await expect(db.preClosings.run(notStarted.id)).rejects.toMatchObject({
        statusCode: 409,
      });
      await expect(
        db.preClosings.run(openingNotCompleted.id),
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(db.closings.run(period.id, [])).rejects.toMatchObject({
        statusCode: 409,
      });
      await db.preClosings.run(period.id);
      await expect(db.preClosings.run(period.id)).rejects.toMatchObject({
        statusCode: 409,
      });
      await db.closings.run(period.id, []);
      await expect(db.preClosings.cancel(period.id)).rejects.toMatchObject({
        statusCode: 409,
      });
      expect((await db.fiscalPeriods.getById(period.id))?.phase).toBe(
        "post_closing",
      );
    });

    it("keeps entries and fixed assets as they are while pre-closed, and records the documents only after closing", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      const entry = await db.entries.create(
        "user-1",
        period.id,
        testEntryInput(null, "before pre-closing"),
      );
      const asset = await db.fixedAssets.create("user-1", period.id, {
        name: "Camera",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 100000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        depreciationRate: 0.25,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      });
      await expect(
        db.fiscalPeriods.patch(period.id, { documentsReceivedCompleted: true }),
      ).rejects.toThrow();
      await db.preClosings.run(period.id);

      for (const refused of [
        () =>
          db.entries.update(entry.id, testEntryInput(null, "while pre-closed")),
        () => db.entries.remove(entry.id),
        () => db.fixedAssets.patch(asset.id, { name: "renamed" }),
        () => db.fixedAssets.remove(asset.id),
        () =>
          db.fixedAssets.create("user-1", period.id, {
            name: "Bought while pre-closed",
            acquisitionDate: "2026-05-01",
            acquisitionCost: 1000,
            acquisitionPaidFrom: null,
            usefulLife: 4,
            depreciationMethod: "straight_line",
            depreciationRate: 0.25,
            openingBookValue: null,
            businessRate: 1,
            bookAccountId: "acct_equipment",
          }),
      ]) {
        await expect(refused()).rejects.toMatchObject({ statusCode: 409 });
      }
      expect(await db.entries.getAll(period.id)).toEqual([entry]);
      expect(await db.fixedAssets.getAll(period.id)).toEqual([asset]);
      await db.closings.run(period.id, []);
      const received = await db.fiscalPeriods.patch(period.id, {
        documentsReceivedCompleted: true,
      });
      expect(received.documentsReceivedCompleted).toBe(true);
    });

    it("rejects non-generated or invalid closing entries before replacing data", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      await db.preClosings.run(period.id);

      await expect(
        db.closings.run(period.id, [
          testEntryInput("ordinary", "not generated"),
        ]),
      ).rejects.toThrow(/reserved generated prefix/);
      await expect(
        db.closings.run(period.id, [
          {
            ...testEntryInput("virtual:after-the-period", "dated after"),
            date: "2027-01-01",
          },
        ]),
      ).rejects.toThrow(
        /Closing entry date 2027-01-01 must be within fiscal period/,
      );

      expect((await db.fiscalPeriods.getById(period.id))?.phase).toBe(
        "pre_closing",
      );
    });

    it("rejects oversized generated closing batches before persistence", async () => {
      const db = await makeDb();
      const period = await createTestFiscalPeriod(db);
      await db.preClosings.run(period.id);
      const entry = testEntryInput("virtual:limit", "limit");

      await expect(
        db.closings.run(
          period.id,
          Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill(entry),
        ),
      ).rejects.toThrow(/Closing entries exceed the 10,000 item limit/);

      const manyLines = Array(MAX_ENTRY_LINES).fill(testEntryLine);
      await expect(
        db.closings.run(
          period.id,
          Array(MAX_ENTRY_IMPORT_LINES / MAX_ENTRY_LINES + 1).fill({
            ...entry,
            lines: manyLines,
          }),
        ),
      ).rejects.toThrow(/Closing entries exceed the 100,000 line limit/);
      expect((await db.fiscalPeriods.getById(period.id))?.phase).toBe(
        "pre_closing",
      );
    });

    it.each(["cancel", "close"])(
      "preserves ordinary entry identifiers with different casing on %s",
      async (operation) => {
        const db = await makeDb();
        const period = await createTestFiscalPeriod(db);
        const inputs = [
          "Virtual:import",
          "VIRTUAL:import",
          "ordinary",
          null,
        ].map((localId) => testEntryInput(localId, "Imported entry"));
        const ordinaryEntries = await db.entries.importMany(
          "user-1",
          period.id,
          inputs,
        );
        await db.preClosings.run(period.id);

        if (operation === "cancel") {
          await db.preClosings.cancel(period.id);
        } else {
          await db.closings.run(period.id, []);
        }

        const persisted = await db.entries.getAll(period.id);
        expect(persisted).toHaveLength(ordinaryEntries.length);
        expect(persisted).toEqual(expect.arrayContaining(ordinaryEntries));
      },
    );

    it("removes generated entries left in an open period when pre-closing is cancelled", async () => {
      const db = await ctx.makeSeededAdapter(
        seedWithGeneratedEntryLeftOpen("fp-closing"),
      );
      const period = { id: "fp-closing" };
      await db.preClosings.run(period.id);

      const reopened = await db.preClosings.cancel(period.id);

      expect(reopened.phase).toBe("journalizing");
      expect(await db.entries.getAll(period.id)).toEqual([]);
    });

    it("rolls back generated entry replacement when final closing fails", async () => {
      const db = await ctx.makeSeededAdapter(
        seedWithGeneratedEntryLeftOpen("fp-closing"),
      );
      const period = { id: "fp-closing" };
      await db.preClosings.run(period.id);
      const duplicate = testEntryInput(
        "virtual:duplicate",
        "duplicate generated entry",
      );

      await expect(
        db.closings.run(period.id, [duplicate, duplicate]),
      ).rejects.toThrow(/duplicate localIds/);

      expect((await db.fiscalPeriods.getById(period.id))?.phase).toBe(
        "pre_closing",
      );
      expect(
        (await db.entries.getAll(period.id)).map((entry) => entry.localId),
      ).toEqual(["virtual:stored"]);
    });
  });

  describe(`OpenkkDbPort conformance [${label}] / seed`, () => {
    it("loads stable seed records", async () => {
      const seed: DbSnapshot = {
        fiscalPeriods: [
          {
            id: "fp-seed",
            userId: "user-1",
            name: "Seed",
            startDate: "2026-01-01",
            endDate: "2026-12-31",
            phase: "pre_opening",
            archiveStatus: "active",
            openingBalancesCompleted: false,
            documentsReceivedCompleted: false,
            masterSetId: "jp-2026",
            opening: emptyOpening(),
            createdAt: "1970-01-01T00:00:00.000Z",
            updatedAt: "1970-01-01T00:00:00.000Z",
            archivedAt: null,
          },
        ],
        entries: [],
        fixedAssets: [],
      };
      const db = await ctx.makeSeededAdapter(seed);

      expect(
        (await db.fiscalPeriods.getAll("user-1")).map((period) => period.id),
      ).toEqual(["fp-seed"]);
    });

    it("keeps the order and the timestamps of seeded entries and fixed assets", async () => {
      const seed = seedWithPeriods("fp-seed");
      const createdAt = "2026-03-01T09:00:00.000Z";
      const updatedAt = "2026-03-02T10:30:00.000Z";
      const entryIds = ["z-first", "m-second", "a-third"];
      const assetIds = ["y-first", "b-second"];
      const db = await ctx.makeSeededAdapter({
        ...seed,
        entries: entryIds.map((id) => ({
          id,
          userId: "user-1",
          fiscalPeriodId: "fp-seed",
          ...testEntryInput(null, id),
          lines: [
            { ...testEntryLine, id: `${id}-debit` },
            { ...testCreditEntryLine, id: `${id}-credit` },
          ],
          createdAt,
          updatedAt,
        })),
        fixedAssets: assetIds.map((id) => ({
          id,
          userId: "user-1",
          fiscalPeriodId: "fp-seed",
          name: id,
          acquisitionDate: "2026-04-01",
          acquisitionCost: 100000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line" as const,
          depreciationRate: 0.25,
          openingBookValue: null,
          businessRate: 1,
          status: "active" as const,
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
          createdAt,
          updatedAt,
        })),
      });

      const entries = await db.entries.getAll("fp-seed");
      const assets = await db.fixedAssets.getAll("fp-seed");
      const [period] = await db.fiscalPeriods.getAll("user-1");

      expect(entries.map((entry) => entry.id)).toEqual(entryIds);
      expect(assets.map((asset) => asset.id)).toEqual(assetIds);
      expect(
        [...entries, ...assets].map((record) => [
          record.createdAt,
          record.updatedAt,
        ]),
      ).toEqual([...entryIds, ...assetIds].map(() => [createdAt, updatedAt]));
      expect([period?.createdAt, period?.updatedAt]).toEqual([
        "1970-01-01T00:00:00.000Z",
        "1970-01-01T00:00:00.000Z",
      ]);
    });

    if (ctx.checksItsOwnSeeds) {
      it("rejects a seeded record whose timestamp cannot be read", async () => {
        const seed = seedWithPeriods("fp-seed");

        await expect(
          ctx.makeSeededAdapter({
            ...seed,
            fiscalPeriods: seed.fiscalPeriods.map((period) => ({
              ...period,
              createdAt: "yesterday",
            })),
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });

      it("rejects invalid seeded child data before exposing the adapter", async () => {
        const seed = seedWithPeriods("fp-seed-invalid");
        seed.entries = [
          {
            id: "entry-invalid",
            userId: "user-1",
            fiscalPeriodId: "fp-seed-invalid",
            date: "2026-04-01",
            description: "unbalanced",
            localId: "invalid-seed-entry",
            businessRate: 1,
            lines: [{ id: "line-1", ...testEntryLine }],
            createdAt: "1970-01-01T00:00:00.000Z",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ];

        await expect(ctx.makeSeededAdapter(seed)).rejects.toThrow(
          /positive debit and credit lines/,
        );
      });

      it("rejects a malformed seeded entry identity as validation failure", async () => {
        const seed = seedWithPeriods("fp-malformed-entry");
        seed.entries = [
          {
            id: undefined as unknown as string,
            userId: "user-1",
            fiscalPeriodId: "fp-malformed-entry",
            date: "2026-04-01",
            description: "malformed identity",
            localId: "malformed-identity",
            businessRate: 1,
            lines: [
              { id: "line-1", ...testEntryLine },
              { id: "line-2", ...testCreditEntryLine },
            ],
            createdAt: "1970-01-01T00:00:00.000Z",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ];

        await expect(ctx.makeSeededAdapter(seed)).rejects.toMatchObject({
          name: "AppError",
          statusCode: 400,
        });
      });

      it("rejects missing parents, ownership mismatches, and overlapping active seed periods", async () => {
        const missingParent = seedWithPeriods("fp-valid");
        missingParent.entries = [
          {
            id: "entry-orphan",
            userId: "user-1",
            fiscalPeriodId: "fp-missing",
            date: "2026-04-01",
            description: "orphan",
            localId: "orphan",
            businessRate: 1,
            lines: [
              { id: "line-1", ...testEntryLine },
              { id: "line-2", ...testCreditEntryLine },
            ],
            createdAt: "1970-01-01T00:00:00.000Z",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ];
        await expect(ctx.makeSeededAdapter(missingParent)).rejects.toThrow(
          /Seed fiscal period not found/,
        );

        const wrongOwner = seedWithPeriods("fp-wrong-owner");
        wrongOwner.entries = missingParent.entries.map((entry) => ({
          ...entry,
          fiscalPeriodId: "fp-wrong-owner",
          userId: "user-2",
        }));
        await expect(ctx.makeSeededAdapter(wrongOwner)).rejects.toThrow(
          /Seed record owner does not match/,
        );

        await expect(
          ctx.makeSeededAdapter(
            seedWithPeriods("fp-overlap-1", "fp-overlap-2"),
          ),
        ).rejects.toThrow(/overlaps active fiscal period/);
      });

      it("rejects out-of-period children", async () => {
        const invalidDate = seedWithPeriods("fp-invalid-date");
        invalidDate.entries = [
          {
            id: "entry-invalid-date",
            userId: "user-1",
            fiscalPeriodId: "fp-invalid-date",
            date: "2027-01-01",
            description: "outside period",
            localId: "outside-period",
            businessRate: 1,
            lines: [
              { id: "line-1", ...testEntryLine },
              { id: "line-2", ...testCreditEntryLine },
            ],
            createdAt: "1970-01-01T00:00:00.000Z",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ];
        await expect(ctx.makeSeededAdapter(invalidDate)).rejects.toThrow(
          /must be within fiscal period/,
        );
      });
    }
  });
}
