import { describe, expect, it, vi } from "vitest";

import type { OpenkkDbPort } from "../ports/index.js";
import { createEngineUsecases } from "./usecases.js";

const USER = "user-1";
const PERIOD = {
  id: "fp-1",
  userId: USER,
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  phase: "journalizing",
  masterSetId: "jp-2026",
};

function line(side: "debit" | "credit", partnerName: string) {
  return {
    side,
    bookAccountId: side === "debit" ? "acct_cash" : "acct_sales",
    amount: 1000,
    partnerName,
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  };
}

function fakeDb() {
  const mutations = {
    createPeriod: vi.fn(),
    createNext: vi.fn(),
    patchPeriod: vi.fn(),
    createEntry: vi.fn(),
    importEntries: vi.fn(),
    applyChanges: vi.fn(),
    createAsset: vi.fn(),
  };
  const db = {
    fiscalPeriods: {
      getById: vi.fn(async () => PERIOD),
      getAll: vi.fn(async () => [PERIOD]),
      create: mutations.createPeriod,
      createNext: mutations.createNext,
      patch: mutations.patchPeriod,
    },
    entries: {
      create: mutations.createEntry,
      importMany: mutations.importEntries,
      applyChanges: mutations.applyChanges,
    },
    fixedAssets: { create: mutations.createAsset },
  } as unknown as OpenkkDbPort;
  return { usecases: createEngineUsecases(db), mutations };
}

const asset = (bookAccountId: string, usefulLife: number) => ({
  name: "資産",
  acquisitionDate: "2026-02-01",
  acquisitionCost: 1_000_000,
  usefulLife,
  depreciationMethod: "straight_line" as const,
  openingBookValue: null,
  businessRate: 1,
  status: "active" as const,
  disposalDate: null,
  disposalPrice: null,
  disposalProceedsTo: null,
  bookAccountId,
});

describe("the input rules the engine keeps for every inbound module", () => {
  it("refuses a period longer than a year, when it is made and when its dates change", async () => {
    const { usecases, mutations } = fakeDb();

    await expect(
      usecases.fiscalPeriods.create(USER, {
        name: "2 年",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      usecases.fiscalPeriods.patch(USER, PERIOD.id, {
        endDate: "2027-12-31",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mutations.createPeriod).not.toHaveBeenCalled();
    expect(mutations.patchPeriod).not.toHaveBeenCalled();
  });

  it("refuses to reverse the same entry twice in the next period", async () => {
    const { usecases, mutations } = fakeDb();

    await expect(
      usecases.fiscalPeriods.createNext(USER, {
        sourceFiscalPeriodId: PERIOD.id,
        name: "2027年分",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
        carryBalances: true,
        reversalEntryIds: ["entry-1", "entry-1"],
        carryFixedAssets: false,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mutations.createNext).not.toHaveBeenCalled();
  });

  it("refuses a fixed asset on an account that is not depreciated or with a useful life of one year", async () => {
    const { usecases, mutations } = fakeDb();

    for (const input of [asset("acct_land", 4), asset("acct_equipment", 1)]) {
      await expect(
        usecases.fixedAssets.create(USER, PERIOD.id, input as never),
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mutations.createAsset).not.toHaveBeenCalled();
  });

  it("refuses an entry whose lines name different partners, alone, among changes or in an import", async () => {
    const { usecases, mutations } = fakeDb();
    const entry = {
      date: "2026-03-01",
      description: "売上",
      localId: null,
      businessRate: 1,
      lines: [line("debit", "A 社"), line("credit", "B 社")],
    };

    await expect(
      usecases.entries.create(USER, PERIOD.id, entry),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      usecases.entries.applyChanges(USER, PERIOD.id, {
        updates: [],
        creates: [entry],
        removeIds: [],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      usecases.entries.importMany(USER, PERIOD.id, [entry]),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mutations.createEntry).not.toHaveBeenCalled();
    expect(mutations.applyChanges).not.toHaveBeenCalled();
    expect(mutations.importEntries).not.toHaveBeenCalled();
  });
});
