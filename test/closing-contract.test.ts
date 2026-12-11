import { describe, expect, it } from "vitest";
import {
  buildFinalClosingPayload,
  loadFiscalPeriodReportInput,
  loadJournalMaster,
  type FiscalPeriodApiRecord,
  type OpenkkBackendPort,
} from "../packages/driver/src/index.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";
import {
  createOpenkkBackendApi,
  type OpenkkBackendApi,
} from "../packages/backend-api/src/index.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import { createEngineUsecases } from "../packages/engine/src/usecases/usecases.js";
import type { OpeningJournalApiRecord } from "../packages/backend-api/src/contract.js";

const CLOSING_DAY = new Date(2027, 1, 10);

function backendPortOf(backendApi: OpenkkBackendApi): OpenkkBackendPort {
  return createOpenkkEmbeddedBackendAdapter(
    backendApi,
    reportUnexpectedFailureToConsole,
  );
}

async function closeAsTheScreensAndTheCommandDo(
  backend: OpenkkBackendPort,
  period: FiscalPeriodApiRecord,
): Promise<FiscalPeriodApiRecord> {
  await backend.preClosings.run(period.id);
  const preClosed = (await backend.fiscalPeriods.getAll()).find(
    (candidate) => candidate.id === period.id,
  )!;
  const payload = buildFinalClosingPayload(
    await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
    await loadJournalMaster(backend, preClosed.masterSetId),
  );
  return backend.closings.run(period.id, payload);
}

const OPENING_BOOK_VALUE_BY_ACQUISITION: Readonly<Record<string, number>> = {
  "2025-03-01": 95_000,
  "2021-01-01": 1,
};

describe("final closing between the frontend side and the backend side", () => {
  it("rejects missing generated entries when calling the closing usecase directly", async () => {
    const db = (await createMemoryDb(null)).db;
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const period = await backendApi.fiscalPeriods.create({
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    await backendApi.fiscalPeriods.start(period.id);
    await backendApi.fiscalPeriods.patch(period.id, {
      openingBalancesCompleted: true,
    });
    await backendApi.fixedAssets.create(period.id, {
      name: "PC",
      acquisitionDate: "2026-01-01",
      acquisitionCost: 120_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    await backendApi.preClosings.run(period.id);

    await expect(
      createEngineUsecases(db).closings.run("user-1", period.id, []),
    ).rejects.toThrow(/do not match the current fiscal-period source data/);
    expect((await db.fiscalPeriods.getById(period.id))?.phase).toBe(
      "pre_closing",
    );
    expect(await db.entries.getAll(period.id)).toEqual([]);
  });

  it.each(["", "tax_10", "custom-tax"])(
    "closes a period without changing stored category id %j",
    async (taxCategoryId) => {
      const journal: OpeningJournalApiRecord = {
        id: "reversal-1",
        date: "2026-01-01",
        description: "再振替",
        businessRate: 1,
        lines: [
          {
            id: "debit-1",
            side: "debit",
            bookAccountId: "acct_cash",
            amount: 100,
            partnerName: "取引先A",
            taxCategoryId,
            businessCategoryId: "",
          },
          {
            id: "credit-1",
            side: "credit",
            bookAccountId: "acct_sales",
            amount: 100,
            partnerName: "取引先B",
            taxCategoryId: "tax_out_of_scope",
            businessCategoryId: "biz_none",
          },
        ],
      };
      const stamp = "1970-01-01T00:00:00.000Z";
      const backendApi = createOpenkkBackendApi(
        (
          await createMemoryDb({
            fiscalPeriods: [
              {
                id: "fp-2026",
                userId: "user-1",
                name: "2026年分",
                startDate: "2026-01-01",
                endDate: "2026-12-31",
                phase: "journalizing",
                archiveStatus: "active",
                archivedAt: null,
                openingBalancesCompleted: true,
                documentsReceivedCompleted: false,
                masterSetId: "jp-2026",
                opening: { balanceLines: [], journals: [journal] },
                createdAt: stamp,
                updatedAt: stamp,
              },
            ],
            entries: [],
            fixedAssets: [],
          })
        ).db,
        { userId: "user-1" },
      );
      const [period] = await backendApi.fiscalPeriods.getAll();
      if (period == null) throw new Error("the seeded period is missing");

      const closed = await closeAsTheScreensAndTheCommandDo(
        backendPortOf(backendApi),
        period,
      );

      expect(closed.phase).toBe("post_closing");
      const saved = await backendApi.entries.getAll(period.id);
      expect(saved).toHaveLength(1);
      expect(saved[0]!.lines).toMatchObject(
        journal.lines.map(({ id: _id, ...line }) => line),
      );
    },
  );
});

describe("final closing of sold and disposed fixed assets", () => {
  type Disposal = {
    acquisitionDate: string;
    status: "sold" | "disposed";
    disposalPrice: number | null;
    disposalProceedsTo: "bank" | "cash" | "owner" | null;
  };

  it.each<[string, Disposal]>([
    [
      "a sale into the bank account above book value",
      {
        acquisitionDate: "2026-01-01",
        status: "sold",
        disposalPrice: 130_000,
        disposalProceedsTo: "bank",
      },
    ],
    [
      "a sale into cash below book value",
      {
        acquisitionDate: "2026-01-01",
        status: "sold",
        disposalPrice: 50_000,
        disposalProceedsTo: "cash",
      },
    ],
    [
      "a sale paid to the owner",
      {
        acquisitionDate: "2025-03-01",
        status: "sold",
        disposalPrice: 80_000,
        disposalProceedsTo: "owner",
      },
    ],
    [
      "a sale for nothing",
      {
        acquisitionDate: "2025-03-01",
        status: "sold",
        disposalPrice: 0,
        disposalProceedsTo: null,
      },
    ],
    [
      "a disposal of an asset still depreciating",
      {
        acquisitionDate: "2025-03-01",
        status: "disposed",
        disposalPrice: null,
        disposalProceedsTo: null,
      },
    ],
    [
      "a disposal of a fully depreciated asset",
      {
        acquisitionDate: "2021-01-01",
        status: "disposed",
        disposalPrice: null,
        disposalProceedsTo: null,
      },
    ],
  ])(
    "closes with the entries the screens and the command build for %s",
    async (_label, disposal) => {
      const backendApi = createOpenkkBackendApi(
        (await createMemoryDb(null)).db,
        {
          userId: "user-1",
        },
      );
      const period = await backendApi.fiscalPeriods.create({
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      await backendApi.fiscalPeriods.start(period.id);
      await backendApi.fiscalPeriods.patch(period.id, {
        openingBalancesCompleted: true,
      });
      const created = await backendApi.fixedAssets.create(period.id, {
        name: "PC",
        acquisitionDate: disposal.acquisitionDate,
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue:
          OPENING_BOOK_VALUE_BY_ACQUISITION[disposal.acquisitionDate] ?? null,
        businessRate: 0.8,
        bookAccountId: "acct_equipment",
      });
      await backendApi.fixedAssets.patch(period.id, created.id, {
        status: disposal.status,
        disposalDate: "2026-06-30",
        disposalPrice: disposal.disposalPrice,
        disposalProceedsTo: disposal.disposalProceedsTo,
      });
      const closed = await closeAsTheScreensAndTheCommandDo(
        backendPortOf(backendApi),
        period,
      );

      expect(closed.phase).toBe("post_closing");
    },
  );
});
