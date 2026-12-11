import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "./index.js";
import type {
  EntryUpsertInput,
  FiscalPeriodArchiveImportInput,
  FiscalPeriodOpeningApiRecord,
  OpenkkBackendApi,
} from "./contract.js";
import {
  entry,
  fiscalPeriod,
  fixedAsset,
} from "../test-support/api-records.js";
import { createFakeDb } from "../test-support/fake-db.js";

const NUL = "\u0000";
const UNUSABLE_CHARACTER_MESSAGE = "使えない文字が含まれています";

function backendApiOverStoredRecords(): {
  backendApi: OpenkkBackendApi;
  writes: string[];
} {
  const db = createFakeDb({
    fiscalPeriods: [
      fiscalPeriod({ id: "fp-1", userId: "user-1" }),
      fiscalPeriod({
        id: "fp-unopened",
        userId: "user-1",
        phase: "pre_opening",
        openingBalancesCompleted: false,
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    ],
    entries: [
      entry({
        id: "entry-1",
        fiscalPeriodId: "fp-1",
        lines: entryInput({}).lines.map((line, index) => ({
          ...line,
          id: `line-${index + 1}`,
        })),
      }),
    ],
    fixedAssets: [
      fixedAsset({ id: "asset-1", fiscalPeriodId: "fp-1", name: "パソコン" }),
    ],
  });
  return {
    backendApi: createOpenkkBackendApi(db, { userId: "user-1" }),
    writes: db.writes,
  };
}

function entryInput(overrides: Partial<EntryUpsertInput>): EntryUpsertInput {
  const line = (side: "debit" | "credit", bookAccountId: string) => ({
    side,
    bookAccountId,
    amount: 1000,
    partnerName: "",
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  });
  return {
    date: "2026-04-01",
    description: "家賃",
    localId: null,
    businessRate: 1,
    lines: [line("debit", "acct_cash"), line("credit", "acct_sales")],
    ...overrides,
  };
}

function archiveInput(
  name: string,
  opening: FiscalPeriodOpeningApiRecord,
): FiscalPeriodArchiveImportInput {
  const fiscalPeriod = {
    id: "fp-2025",
    name,
    startDate: "2025-01-01",
    endDate: "2025-12-31",
    phase: "post_closing",
    openingBalancesCompleted: true,
    documentsReceivedCompleted: true,
    opening,
  };
  return {
    manifest: {
      format: "openkk.fiscal-period-archive",
      version: 2,
      createdAt: "2026-01-05T00:00:00.000Z",
      fiscalPeriodId: fiscalPeriod.id,
      name: fiscalPeriod.name,
      startDate: fiscalPeriod.startDate,
      endDate: fiscalPeriod.endDate,
    },
    fiscalPeriod,
    entries: [],
    fixedAssets: [],
    closings: [
      { fiscalPeriodId: fiscalPeriod.id, year: 2025, kind: "pre_closing" },
      { fiscalPeriodId: fiscalPeriod.id, year: 2025, kind: "closing" },
    ],
  };
}

const NO_OPENING: FiscalPeriodOpeningApiRecord = {
  balanceLines: [],
  journals: [],
};

describe("backend-api refuses U+0000 at every entrance", () => {
  const withNul = entryInput({});
  const cases: Array<{
    name: string;
    call: (backendApi: OpenkkBackendApi) => Promise<unknown>;
  }> = [
    {
      name: "entry description on create",
      call: (api) =>
        api.entries.create("fp-1", entryInput({ description: `${NUL}家賃` })),
    },
    {
      name: "entry number on create",
      call: (api) =>
        api.entries.create("fp-1", entryInput({ localId: `A${NUL}B` })),
    },
    {
      name: "entry line partner on update",
      call: (api) =>
        api.entries.update(
          "fp-1",
          "entry-1",
          entryInput({
            lines: withNul.lines.map((line) => ({
              ...line,
              partnerName: `大家${NUL}`,
            })),
          }),
        ),
    },
    {
      name: "entry description in a bulk import",
      call: (api) =>
        api.entries.importMany("fp-1", [
          entryInput({}),
          entryInput({ description: `家賃${NUL}2` }),
        ]),
    },
    {
      name: "entry description added in a batch of changes",
      call: (api) =>
        api.entries.applyChanges("fp-1", {
          updates: [],
          creates: [entryInput({ description: `家賃${NUL}` })],
          removeIds: [],
        }),
    },
    {
      name: "generated entry description on closing",
      call: (api) =>
        api.closings.run("fp-1", [
          entryInput({
            description: `減価償却${NUL}`,
            localId: "virtual:closing",
          }),
        ]),
    },
    {
      name: "fiscal period name on create",
      call: (api) =>
        api.fiscalPeriods.create({
          name: `2030${NUL}年分`,
          startDate: "2030-01-01",
          endDate: "2030-12-31",
        }),
    },
    {
      name: "fiscal period name on patch",
      call: (api) =>
        api.fiscalPeriods.patch("fp-unopened", { name: `2027${NUL}` }),
    },
    {
      name: "opening balance line id on patch",
      call: (api) =>
        api.fiscalPeriods.patch("fp-1", {
          openingBalanceLines: [
            { id: `${NUL}a`, accountId: "a:現金", amount: 1000 },
            { id: "b", accountId: "l:元入金", amount: 1000 },
          ],
        }),
    },
    {
      name: "next fiscal period name",
      call: (api) =>
        api.fiscalPeriods.createNext({
          sourceFiscalPeriodId: "fp-1",
          name: `2028${NUL}`,
          startDate: "2028-01-01",
          endDate: "2028-12-31",
          carryBalances: true,
          reversalEntryIds: [],
          carryFixedAssets: true,
        }),
    },
    {
      name: "reversal entry id in a carryover",
      call: (api) =>
        api.fiscalPeriods.applyCarryover("fp-unopened", {
          sourceFiscalPeriodId: "fp-1",
          carryBalances: true,
          reversalEntryIds: [`entry-1${NUL}`],
          carryFixedAssets: false,
        }),
    },
    {
      name: "opening balance line id in an imported archive",
      call: (api) =>
        api.fiscalPeriods.importArchived(
          archiveInput("2025年分", {
            balanceLines: [
              { id: `${NUL}a`, accountId: "a:現金", amount: 1000 },
              { id: "b", accountId: "l:元入金", amount: 1000 },
            ],
            journals: [],
          }),
        ),
    },
    {
      name: "fiscal period name in an archive used for carryover",
      call: (api) =>
        api.fiscalPeriods.applyCarryoverFromArchive("fp-unopened", {
          archive: archiveInput(`2025${NUL}年分`, NO_OPENING),
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: false,
        }),
    },
    {
      name: "fixed asset name on create",
      call: (api) =>
        api.fixedAssets.create("fp-1", {
          name: `パソコン${NUL}`,
          acquisitionDate: "2026-04-01",
          acquisitionCost: 180000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          openingBookValue: null,
          businessRate: 1,
          bookAccountId: "acct_equipment",
        }),
    },
    {
      name: "fixed asset name on patch",
      call: (api) =>
        api.fixedAssets.patch("fp-1", "asset-1", { name: `${NUL}パソコン` }),
    },
  ];

  it.each(cases)("$name", async ({ call }) => {
    const { backendApi, writes } = backendApiOverStoredRecords();

    await expect(call(backendApi)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: UNUSABLE_CHARACTER_MESSAGE,
    });
    expect(writes).toEqual([]);
  });
});
