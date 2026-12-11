import type {
  EntryApiRecord,
  EntryUpsertInput,
  FiscalPeriodApiRecord,
  FixedAssetApiRecord,
  FiscalPeriodPatchInput,
  FiscalPeriodOpeningApiRecord,
  OpenkkBackendPort,
} from "../ports/index.js";
import { isOpenkkApiErrorResponse } from "../ports/index.js";
import { MAX_TEXT_FIELD_LENGTH } from "../domain/shared/text-limits.js";
import {
  isMaterializedVirtualEntry,
  LEGACY_RECORDS_MASTER_SET_ID,
  masterSetForStartDate,
} from "../domain/index.js";
import {
  carryOverFromBackend,
  copyFiscalPeriodToBackend,
  loadFiscalPeriodArchivePayload,
} from "../usecases/archive/fiscal-period-transfer.js";
import { buildFinalClosingPayload } from "../usecases/closing/final-closing.js";
import {
  loadFiscalPeriodReportInput,
  journalMasterOfSet,
  loadMasterSets,
  type LoadedJournalMaster,
} from "../usecases/records/load-records.js";

export type BackendContractSubject = {
  backend: OpenkkBackendPort;
  close(): Promise<void>;
};

export type OpenBackendContractSubject = () => Promise<BackendContractSubject>;

export type BackendWithPurgedPeriod = BackendContractSubject & {
  purgedPeriodId: string;
};

export type OpenBackendWithPurgedPeriod =
  () => Promise<BackendWithPurgedPeriod>;

export type PurgedPeriodContractCase = {
  name: string;
  run(open: OpenBackendWithPurgedPeriod): Promise<void>;
};

export const PURGED_PERIOD_RANGE = {
  name: "2025年分",
  startDate: "2025-01-01",
  endDate: "2025-12-31",
};

export type BackendContractCase = {
  name: string;
  run(open: OpenBackendContractSubject): Promise<void>;
};

const PERIOD_2026 = {
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
};
const PERIOD_2027 = {
  name: "2027年分",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
};
const CLOSING_DAY = new Date(2026, 11, 31);
const HTTP_BAD_REQUEST = 400;

async function loadLatestJournalMaster(backend: OpenkkBackendPort) {
  const masterSets = await loadMasterSets(backend);
  return journalMasterOfSet(masterSets, masterSets.at(-1)?.id ?? "");
}
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const CASH = "現金";
const SALES = "売上";
const EQUIPMENT = "工具器具備品";
const SOFTWARE = "ソフトウエア";
const OWNER_EQUITY = "元入金";
const OWNER_LOAN = "事業主借";
const LAPTOP_COST = 240_000;
const LAPTOP_DEPRECIATION_2026 = 60_000;

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner != null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : inner,
  );
}

function sameInAnyOrder(
  left: ReadonlyArray<unknown>,
  right: ReadonlyArray<unknown>,
): boolean {
  const keysOf = (items: ReadonlyArray<unknown>) =>
    items.map(canonicalJson).sort();
  return JSON.stringify(keysOf(left)) === JSON.stringify(keysOf(right));
}

function sameOpening(
  left: FiscalPeriodOpeningApiRecord,
  right: FiscalPeriodOpeningApiRecord,
): boolean {
  return (
    sameInAnyOrder(left.balanceLines, right.balanceLines) &&
    sameInAnyOrder(left.journals, right.journals)
  );
}

function check(condition: boolean, expectation: string): asserts condition {
  if (!condition) throw new Error(`backend contract: ${expectation}`);
}

async function rejectionOf(
  call: Promise<unknown>,
  expectation: string,
): Promise<unknown> {
  let resolved = false;
  try {
    await call;
    resolved = true;
  } catch (error) {
    return error;
  }
  check(!resolved, expectation);
  return null;
}

async function checkRejectedWith(
  statusCode: number,
  call: Promise<unknown>,
  expectation: string,
): Promise<void> {
  const error = await rejectionOf(call, expectation);
  check(
    isOpenkkApiErrorResponse(error),
    `${expectation} (the rejection must be an OpenkkApiErrorResponse)`,
  );
  check(
    error.statusCode === statusCode,
    `${expectation} (expected status ${statusCode}, got ${error.statusCode})`,
  );
  check(
    error.messageForUser.trim() !== "",
    `${expectation} (the rejection must carry a message for the user)`,
  );
}

function accountId(master: LoadedJournalMaster, name: string): string {
  const account = master.accounts.find((candidate) => candidate.name === name);
  check(account != null, `master data has the account ${name}`);
  return account.id;
}

function pairEntry(
  master: LoadedJournalMaster,
  input: {
    date: string;
    description: string;
    debit: string;
    credit: string;
    amount: number;
    localId: string | null;
  },
): EntryUpsertInput {
  const [taxCategory] = master.taxCategories;
  const [businessCategory] = master.businessCategories;
  check(
    taxCategory != null && businessCategory != null,
    "master data has tax and business categories",
  );
  const line = (side: "debit" | "credit", name: string) => ({
    side,
    bookAccountId: accountId(master, name),
    amount: input.amount,
    partnerName: "",
    taxCategoryId: taxCategory.id,
    businessCategoryId: businessCategory.id,
  });
  return {
    date: input.date,
    description: input.description,
    localId: input.localId,
    businessRate: 1,
    lines: [line("debit", input.debit), line("credit", input.credit)],
  };
}

function lineValues(line: {
  side: string;
  bookAccountId: string;
  amount: number;
  partnerName: string | null;
  taxCategoryId: string | null;
  businessCategoryId: string | null;
}) {
  return [
    line.side,
    line.bookAccountId,
    line.amount,
    line.partnerName ?? "",
    line.taxCategoryId,
    line.businessCategoryId,
  ];
}

async function journalizingPeriod(
  backend: OpenkkBackendPort,
): Promise<FiscalPeriodApiRecord> {
  const created = await backend.fiscalPeriods.create(PERIOD_2026);
  await backend.fiscalPeriods.start(created.id);
  return backend.fiscalPeriods.patch(created.id, {
    openingBalancesCompleted: true,
  });
}

const OPENING_CASH = 100_000;
const SALES_IN_CASH = 50_000;
const CASH_BALANCE_LINE_ID = `a:${CASH}`;

type PeriodRange = { name: string; startDate: string; endDate: string };

const PERIOD_2025 = {
  name: "2025年分",
  startDate: "2025-01-01",
  endDate: "2025-12-31",
};
const ACCRUED_EXPENSE = "未払金";
const COMMUNICATION_EXPENSE = "通信費";
const ORDINARY_DEPOSIT = "普通預金";
const OTHER_DEPOSITS_ROW = "その他の預金";
const LONG_TERM_LOAN = "長期借入金";
const LOANS_ROW = "借入金";
const PREPAID_EXPENSE = "前払費用";
const PREPAID_ROW = "前払金";
const MERCHANDISE = "商品";
const CLOSING_MERCHANDISE = "期末商品棚卸高";
const INVENTORY_ROW = "棚卸資産";
const ACCRUED_AT_YEAR_END = 3_300;

async function closedPeriodWithFixedAsset(
  backend: OpenkkBackendPort,
): Promise<FiscalPeriodApiRecord> {
  return closedPeriod(backend, PERIOD_2026, "2026-01-10");
}

async function closedPeriod(
  backend: OpenkkBackendPort,
  range: PeriodRange,
  fixedAssetAcquisitionDate: string | null,
): Promise<FiscalPeriodApiRecord> {
  const created = await backend.fiscalPeriods.create(range);
  await backend.fiscalPeriods.start(created.id);
  const period = await backend.fiscalPeriods.patch(created.id, {
    openingBalancesCompleted: true,
    openingBalanceLines: [
      {
        id: CASH_BALANCE_LINE_ID,
        accountId: CASH_BALANCE_LINE_ID,
        amount: OPENING_CASH,
      },
      {
        id: `l:${OWNER_EQUITY}`,
        accountId: `l:${OWNER_EQUITY}`,
        amount: OPENING_CASH,
      },
    ],
  });
  const master = await loadLatestJournalMaster(backend);
  await backend.entries.create(
    period.id,
    pairEntry(master, {
      date: `${range.startDate.slice(0, 4)}-03-01`,
      description: "売上",
      debit: CASH,
      credit: SALES,
      amount: SALES_IN_CASH,
      localId: null,
    }),
  );
  if (fixedAssetAcquisitionDate != null) {
    await backend.fixedAssets.create(period.id, {
      name: "ノートパソコン",
      acquisitionDate: fixedAssetAcquisitionDate,
      acquisitionCost: LAPTOP_COST,
      acquisitionPaidFrom: "owner",
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: accountId(master, EQUIPMENT),
    });
  }
  const preClosed = await backend.preClosings.run(period.id);
  await backend.closings.run(
    period.id,
    buildFinalClosingPayload(
      await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
      master,
    ),
  );
  return backend.fiscalPeriods.patch(period.id, {
    documentsReceivedCompleted: true,
  });
}

async function nextPeriodWithCarriedReversal(
  backend: OpenkkBackendPort,
): Promise<FiscalPeriodApiRecord> {
  const master = await loadLatestJournalMaster(backend);
  const sourceOpen = await backend.fiscalPeriods.create(PERIOD_2025);
  await backend.fiscalPeriods.start(sourceOpen.id);
  await backend.fiscalPeriods.patch(sourceOpen.id, {
    openingBalancesCompleted: true,
    openingBalanceLines: [
      {
        id: CASH_BALANCE_LINE_ID,
        accountId: CASH_BALANCE_LINE_ID,
        amount: OPENING_CASH,
      },
      {
        id: `l:${OWNER_EQUITY}`,
        accountId: `l:${OWNER_EQUITY}`,
        amount: OPENING_CASH,
      },
    ],
  });
  const accrual = await backend.entries.create(
    sourceOpen.id,
    pairEntry(master, {
      date: "2025-12-31",
      description: "12月分の通信費",
      debit: COMMUNICATION_EXPENSE,
      credit: ACCRUED_EXPENSE,
      amount: ACCRUED_AT_YEAR_END,
      localId: null,
    }),
  );
  const source = await closeAndReceiveDocuments(backend, sourceOpen.id, master);
  const next = await backend.fiscalPeriods.createNext({
    sourceFiscalPeriodId: source.id,
    ...PERIOD_2026,
    carryBalances: true,
    reversalEntryIds: [accrual.id],
    carryFixedAssets: false,
  });
  const [reversal] = next.opening.journals;
  check(
    next.opening.journals.length === 1 &&
      reversal != null &&
      reversal.date === PERIOD_2026.startDate &&
      JSON.stringify(
        reversal.lines
          .map((line) => [line.side, line.bookAccountId, line.amount])
          .sort(),
      ) ===
        JSON.stringify(
          [
            ["debit", accountId(master, ACCRUED_EXPENSE), ACCRUED_AT_YEAR_END],
            [
              "credit",
              accountId(master, COMMUNICATION_EXPENSE),
              ACCRUED_AT_YEAR_END,
            ],
          ].sort(),
        ),
    "the accrual of the year before is reversed in the opening on its first day, the same amount on the other sides",
  );
  return next;
}

const SHARED_USE_PARTNER = "通信会社";
const SHARED_USE_ENTRY_RATE = 0.5;
const SHARED_USE_ASSET_RATE = 0.6;

async function closedPeriodWithSharedUse(backend: OpenkkBackendPort): Promise<{
  source: FiscalPeriodApiRecord;
  accrual: EntryApiRecord;
  asset: FixedAssetApiRecord;
}> {
  const master = await loadLatestJournalMaster(backend);
  const opened = await backend.fiscalPeriods.create(PERIOD_2025);
  await backend.fiscalPeriods.start(opened.id);
  await backend.fiscalPeriods.patch(opened.id, {
    openingBalancesCompleted: true,
    openingBalanceLines: [
      {
        id: CASH_BALANCE_LINE_ID,
        accountId: CASH_BALANCE_LINE_ID,
        amount: OPENING_CASH,
      },
      {
        id: `l:${OWNER_EQUITY}`,
        accountId: `l:${OWNER_EQUITY}`,
        amount: OPENING_CASH,
      },
    ],
  });
  const accrualInput = pairEntry(master, {
    date: "2025-12-31",
    description: "12月分の通信費 (半分を事業に使う)",
    debit: COMMUNICATION_EXPENSE,
    credit: ACCRUED_EXPENSE,
    amount: ACCRUED_AT_YEAR_END,
    localId: null,
  });
  const accrual = await backend.entries.create(opened.id, {
    ...accrualInput,
    businessRate: SHARED_USE_ENTRY_RATE,
    lines: accrualInput.lines.map((line) => ({
      ...line,
      partnerName: SHARED_USE_PARTNER,
    })),
  });
  await backend.entries.create(
    opened.id,
    pairEntry(master, {
      date: "2025-01-10",
      description: "ノートパソコンの購入",
      debit: EQUIPMENT,
      credit: OWNER_LOAN,
      amount: LAPTOP_COST,
      localId: null,
    }),
  );
  const asset = await backend.fixedAssets.create(opened.id, {
    name: "ノートパソコン",
    acquisitionDate: "2025-01-10",
    acquisitionCost: LAPTOP_COST,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationMethod: "straight_line",
    openingBookValue: null,
    businessRate: SHARED_USE_ASSET_RATE,
    bookAccountId: accountId(master, EQUIPMENT),
  });
  const source = await closeAndReceiveDocuments(backend, opened.id, master);
  return { source, accrual, asset };
}

async function checkSharedUseCarried(
  backend: OpenkkBackendPort,
  next: FiscalPeriodApiRecord,
  accrual: EntryApiRecord,
  asset: FixedAssetApiRecord,
): Promise<void> {
  const carriedAssets = await backend.fixedAssets.getAll(next.id);
  const [carried] = carriedAssets;
  check(
    carriedAssets.length === 1 &&
      carried != null &&
      carried.businessRate === SHARED_USE_ASSET_RATE &&
      carried.name === asset.name &&
      carried.acquisitionDate === asset.acquisitionDate &&
      carried.acquisitionCost === asset.acquisitionCost &&
      carried.usefulLife === asset.usefulLife &&
      carried.depreciationMethod === asset.depreciationMethod &&
      carried.depreciationRate === asset.depreciationRate &&
      carried.status === asset.status &&
      carried.bookAccountId === asset.bookAccountId,
    "a carried fixed asset keeps its business rate and every value but its opening book value",
  );
  const [reversal] = next.opening.journals;
  const linesOf = (lines: EntryApiRecord["lines"]) =>
    JSON.stringify(
      lines
        .map((line) => [
          line.side,
          line.bookAccountId,
          line.amount,
          line.partnerName,
          line.taxCategoryId,
          line.businessCategoryId,
        ])
        .sort(),
    );
  check(
    next.opening.journals.length === 1 &&
      reversal != null &&
      reversal.businessRate === SHARED_USE_ENTRY_RATE &&
      linesOf(reversal.lines) ===
        linesOf(
          accrual.lines.map((line) => ({
            ...line,
            side: line.side === "debit" ? "credit" : "debit",
          })),
        ),
    "a carried reversal keeps the business rate, partner and categories of the entry it reverses",
  );
}

async function closeAndReceiveDocuments(
  backend: OpenkkBackendPort,
  fiscalPeriodId: string,
  master: LoadedJournalMaster,
): Promise<FiscalPeriodApiRecord> {
  const preClosed = await backend.preClosings.run(fiscalPeriodId);
  await backend.closings.run(
    fiscalPeriodId,
    buildFinalClosingPayload(
      await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
      master,
    ),
  );
  return backend.fiscalPeriods.patch(fiscalPeriodId, {
    documentsReceivedCompleted: true,
  });
}

function openingCashOf(period: FiscalPeriodApiRecord): number | null {
  return (
    period.opening.balanceLines.find(
      (line) => line.accountId === CASH_BALANCE_LINE_ID,
    )?.amount ?? null
  );
}

async function storedPeriod(
  backend: OpenkkBackendPort,
  id: string,
): Promise<FiscalPeriodApiRecord> {
  const period = (await backend.fiscalPeriods.getAll()).find(
    (candidate) => candidate.id === id,
  );
  check(period != null, `the fiscal period ${id} is listed`);
  return period;
}

async function withSubject(
  open: OpenBackendContractSubject,
  run: (backend: OpenkkBackendPort) => Promise<void>,
): Promise<void> {
  const subject = await open();
  try {
    await run(subject.backend);
  } finally {
    await subject.close();
  }
}

function contractCase(
  name: string,
  run: (backend: OpenkkBackendPort) => Promise<void>,
): BackendContractCase {
  return { name, run: (open) => withSubject(open, run) };
}

export const BACKEND_CONTRACT_CASES: BackendContractCase[] = [
  contractCase("serves master data with unique ids", async (backend) => {
    const master = await loadLatestJournalMaster(backend);
    for (const [label, items] of [
      ["book accounts", master.accounts],
      ["tax categories", master.taxCategories],
      ["business categories", master.businessCategories],
    ] as const) {
      check(items.length > 0, `${label} are not empty`);
      check(
        new Set(items.map((item) => item.id)).size === items.length,
        `${label} have unique ids`,
      );
    }
    for (const name of [CASH, SALES, EQUIPMENT, OWNER_EQUITY]) {
      accountId(master, name);
    }
  }),

  contractCase(
    "serves the versions of accounts and categories, oldest first",
    async (backend) => {
      const masterSets = await backend.masterData.getMasterSets();
      check(masterSets.length > 0, "there is at least one version");
      check(
        new Set(masterSets.map((masterSet) => masterSet.id)).size ===
          masterSets.length,
        "versions have unique ids",
      );
      check(
        masterSets.every(
          (masterSet, index) =>
            index === 0 ||
            masterSets[index - 1]!.effectiveFrom < masterSet.effectiveFrom,
        ),
        "versions are listed from the oldest",
      );
      check(
        masterSets.some(
          (masterSet) => masterSet.id === LEGACY_RECORDS_MASTER_SET_ID,
        ),
        `the version ${LEGACY_RECORDS_MASTER_SET_ID} that records without one are read as is served`,
      );
    },
  ),

  contractCase(
    "gives a new period the version in effect on its start date and switches it only before pre-closing",
    async (backend) => {
      const masterSets = await backend.masterData.getMasterSets();
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      check(
        created.masterSetId ===
          masterSetForStartDate(PERIOD_2026.startDate, masterSets)?.id,
        "a new period takes the newest version in effect on its start date",
      );
      const switched = await backend.fiscalPeriods.patch(created.id, {
        masterSetId: created.masterSetId,
      });
      check(
        switched.masterSetId === created.masterSetId,
        "a period before opening can be given a known version",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(created.id, {
          masterSetId: "unknown-version",
        }),
        "a version the server does not know is refused",
      );
      const next = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fiscalPeriods.start(next.id);
      const period = await backend.fiscalPeriods.patch(next.id, {
        openingBalancesCompleted: true,
      });
      await backend.preClosings.run(period.id);
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(period.id, {
          masterSetId: period.masterSetId,
        }),
        "a pre-closed period keeps its version",
      );
    },
  ),

  contractCase("starts with no fiscal periods", async (backend) => {
    check(
      (await backend.fiscalPeriods.getAll()).length === 0,
      "a new user has no fiscal periods",
    );
  }),

  contractCase("creates a fiscal period before opening", async (backend) => {
    const created = await backend.fiscalPeriods.create(PERIOD_2026);
    check(created.id.trim() !== "", "the created period has an id");
    check(created.phase === "pre_opening", "a new period is pre_opening");
    check(created.archiveStatus === "active", "a new period is active");
    check(
      created.opening.balanceLines.length === 0 &&
        created.opening.journals.length === 0,
      "a new period has an empty opening",
    );
    const listed = await backend.fiscalPeriods.getAll();
    check(
      listed.length === 1 && listed[0]?.id === created.id,
      "the created period is listed",
    );
  }),

  contractCase("refuses an overlapping fiscal period", async (backend) => {
    await backend.fiscalPeriods.create(PERIOD_2026);
    await checkRejectedWith(
      HTTP_CONFLICT,
      backend.fiscalPeriods.create({
        name: "重なる期間",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
      }),
      "a period overlapping an active one is refused",
    );
  }),

  contractCase(
    "refuses new dates or a next period that would overlap another period, and new dates that leave an entry outside",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const source = await closedPeriod(backend, PERIOD_2026, null);
      const next = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.entries.applyChanges(next.id, {
        updates: [],
        creates: [
          pairEntry(master, {
            date: "2027-10-15",
            description: "開始前に足した売上",
            debit: CASH,
            credit: SALES,
            amount: 100,
            localId: null,
          }),
        ],
        removeIds: [],
      });

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(next.id, {
          startDate: "2026-12-01",
          endDate: "2027-11-30",
        }),
        "new dates overlapping another active period are refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(next.id, { endDate: "2027-09-30" }),
        "new dates that leave an entry outside the period are refused",
      );
      const kept = await storedPeriod(backend, next.id);
      check(
        kept.startDate === PERIOD_2027.startDate &&
          kept.endDate === PERIOD_2027.endDate,
        "the refused dates leave the period as it was",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.createNext({
          sourceFiscalPeriodId: source.id,
          ...PERIOD_2027,
          carryBalances: true,
          reversalEntryIds: [],
          carryFixedAssets: false,
        }),
        "a next period overlapping an active period is refused",
      );
      check(
        (await backend.fiscalPeriods.getAll()).length === 2,
        "the refused next period is not made",
      );
    },
  ),

  contractCase("answers 404 for a missing fiscal period", async (backend) => {
    await checkRejectedWith(
      HTTP_NOT_FOUND,
      backend.fiscalPeriods.start("missing-fiscal-period"),
      "starting a missing period is refused",
    );
    await checkRejectedWith(
      HTTP_NOT_FOUND,
      backend.entries.getAll("missing-fiscal-period"),
      "listing entries of a missing period is refused",
    );
  }),

  contractCase("keeps the opening balances it is given", async (backend) => {
    const created = await backend.fiscalPeriods.create(PERIOD_2026);
    await backend.fiscalPeriods.start(created.id);
    const balanceLines = [
      { id: `a:${CASH}`, accountId: `a:${CASH}`, amount: 100_000 },
      {
        id: `l:${OWNER_EQUITY}`,
        accountId: `l:${OWNER_EQUITY}`,
        amount: 100_000,
      },
    ];
    const patched = await backend.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
      openingBalanceLines: balanceLines,
    });
    check(patched.phase === "journalizing", "a started period is journalizing");
    check(patched.openingBalancesCompleted, "the opening is marked complete");
    check(
      sameInAnyOrder(patched.opening.balanceLines, balanceLines),
      "opening balance lines come back unchanged",
    );
    check(
      sameInAnyOrder(
        (await storedPeriod(backend, created.id)).opening.balanceLines,
        balanceLines,
      ),
      "opening balance lines are stored",
    );
  }),

  contractCase("stores, changes and removes an entry", async (backend) => {
    const period = await journalizingPeriod(backend);
    const master = await loadLatestJournalMaster(backend);
    const input = pairEntry(master, {
      date: "2026-03-01",
      description: "売上",
      debit: CASH,
      credit: SALES,
      amount: 1_200,
      localId: null,
    });

    const created = await backend.entries.create(period.id, input);
    check(created.fiscalPeriodId === period.id, "the entry keeps its period");
    check(created.lines.length === 2, "the entry keeps both lines");
    check(
      created.lines.every((line) => line.id.trim() !== ""),
      "stored lines have ids",
    );
    check(
      created.lines.every((line) => line.amount === 1_200),
      "stored amounts are unchanged",
    );

    const updated = await backend.entries.update(period.id, created.id, {
      ...input,
      description: "売上 (直し)",
    });
    check(updated.id === created.id, "an update keeps the entry id");
    const [stored, ...others] = await backend.entries.getAll(period.id);
    check(
      others.length === 0 &&
        stored?.id === created.id &&
        stored.description === "売上 (直し)",
      "an update is stored in place",
    );

    await backend.entries.remove(period.id, created.id);
    check(
      (await backend.entries.getAll(period.id)).length === 0,
      "a removed entry is gone",
    );
  }),

  contractCase("changes every part of an entry on update", async (backend) => {
    const period = await journalizingPeriod(backend);
    const master = await loadLatestJournalMaster(backend);
    const created = await backend.entries.create(
      period.id,
      pairEntry(master, {
        date: "2026-03-01",
        description: "売上",
        debit: CASH,
        credit: SALES,
        amount: 1_200,
        localId: null,
      }),
    );
    const otherTax = master.taxCategories.at(-1);
    const otherBusiness = master.businessCategories.at(-1);
    check(
      otherTax != null && otherBusiness != null,
      "master data has tax and business categories",
    );
    const line = (side: "debit" | "credit", name: string) => ({
      side,
      bookAccountId: accountId(master, name),
      amount: 3_300,
      partnerName: "取引先B",
      taxCategoryId: otherTax.id,
      businessCategoryId: otherBusiness.id,
    });

    await backend.entries.update(period.id, created.id, {
      date: "2026-04-15",
      description: "通信費",
      localId: null,
      businessRate: 0.5,
      lines: [line("debit", COMMUNICATION_EXPENSE), line("credit", CASH)],
    });
    const [stored] = await backend.entries.getAll(period.id);

    check(
      stored?.date === "2026-04-15" &&
        stored.description === "通信費" &&
        stored.businessRate === 0.5 &&
        stored.lines.length === 2 &&
        stored.lines.every(
          (storedLine) =>
            storedLine.amount === 3_300 &&
            storedLine.partnerName === "取引先B" &&
            storedLine.taxCategoryId === otherTax.id &&
            storedLine.businessCategoryId === otherBusiness.id,
        ) &&
        stored.lines.some(
          (storedLine) =>
            storedLine.side === "debit" &&
            storedLine.bookAccountId ===
              accountId(master, COMMUNICATION_EXPENSE),
        ),
      "an update changes the date, description, business rate, accounts, amounts, partner and categories",
    );
  }),

  contractCase(
    "refuses text with a NUL character or longer than the limit",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const entryWith = (description: string) =>
        pairEntry(master, {
          date: "2026-03-01",
          description,
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId: null,
        });

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(period.id, entryWith("売上\u0000")),
        "a description with U+0000 is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(
          period.id,
          entryWith("あ".repeat(MAX_TEXT_FIELD_LENGTH + 1)),
        ),
        "a description longer than the limit is refused",
      );
      await backend.entries.create(
        period.id,
        entryWith("あ".repeat(MAX_TEXT_FIELD_LENGTH)),
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(
          period.id,
          entryWith("😀".repeat(MAX_TEXT_FIELD_LENGTH / 2 + 1)),
        ),
        "a description longer than the limit counted in UTF-16 units is refused",
      );
      await backend.entries.create(
        period.id,
        entryWith("😀".repeat(MAX_TEXT_FIELD_LENGTH / 2)),
      );
      check(
        (await backend.entries.getAll(period.id)).length === 2,
        "only the entries within the limit are stored",
      );
    },
  ),

  contractCase(
    "takes an entry number of up to 100 characters",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const entryNumbered = (localId: string) =>
        pairEntry(master, {
          date: "2026-03-01",
          description: "売上",
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId,
        });

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(period.id, entryNumbered("9".repeat(101))),
        "an entry number of 101 characters is refused",
      );
      const stored = await backend.entries.create(
        period.id,
        entryNumbered("9".repeat(100)),
      );
      check(
        stored.localId === "9".repeat(100),
        "an entry number of 100 characters is kept",
      );
    },
  ),

  contractCase(
    "takes only additions of entries before the period starts",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await backend.fiscalPeriods.create(PERIOD_2026);
      const entryOf = (description: string) =>
        pairEntry(master, {
          date: "2026-01-01",
          description,
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId: null,
        });
      await backend.entries.applyChanges(period.id, {
        updates: [],
        creates: [entryOf("開始前に足す")],
        removeIds: [],
      });
      const [added] = await backend.entries.getAll(period.id);
      check(added != null, "an addition before the period starts is applied");

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.applyChanges(period.id, {
          updates: [{ id: added.id, input: entryOf("開始前に直す") }],
          creates: [],
          removeIds: [],
        }),
        "a change before the period starts is refused",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: [added.id],
        }),
        "a removal before the period starts is refused",
      );
    },
  ),

  contractCase(
    "refuses an entry outside the fiscal period",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(
          period.id,
          pairEntry(master, {
            date: "2027-01-01",
            description: "期間の外",
            debit: CASH,
            credit: SALES,
            amount: 100,
            localId: null,
          }),
        ),
        "an entry dated outside the period is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.create(
          period.id,
          pairEntry(master, {
            date: "2025-12-31",
            description: "期首の前",
            debit: CASH,
            credit: SALES,
            amount: 100,
            localId: null,
          }),
        ),
        "an entry dated before the period start is refused",
      );
      check(
        (await backend.entries.getAll(period.id)).length === 0,
        "a refused entry is not stored",
      );
    },
  ),

  contractCase(
    "refuses an entry whose lines disagree on partner or category",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const agreeing = pairEntry(master, {
        date: "2026-03-01",
        description: "取引先が行ごとに違う",
        debit: CASH,
        credit: SALES,
        amount: 100,
        localId: null,
      });
      const [debit, credit] = agreeing.lines;
      check(
        debit != null && credit != null,
        "the pair entry has a debit and a credit line",
      );
      const [, otherTaxCategory] = master.taxCategories;
      const [, otherBusinessCategory] = master.businessCategories;
      check(
        otherTaxCategory != null && otherBusinessCategory != null,
        "master data has two tax and two business categories",
      );
      const stored = await backend.entries.create(period.id, agreeing);
      for (const disagreeingCredit of [
        { ...credit, partnerName: "別の取引先" },
        { ...credit, taxCategoryId: otherTaxCategory.id },
        { ...credit, businessCategoryId: otherBusinessCategory.id },
      ]) {
        const disagreeing = { ...agreeing, lines: [debit, disagreeingCredit] };
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.entries.create(period.id, disagreeing),
          "an entry whose lines disagree on partner or category is refused",
        );
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.entries.importMany(period.id, [disagreeing]),
          "an import whose lines disagree on partner or category is refused",
        );
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.entries.update(period.id, stored.id, disagreeing),
          "a change whose lines disagree on partner or category is refused",
        );
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.entries.applyChanges(period.id, {
            updates: [{ id: stored.id, input: disagreeing }],
            creates: [],
            removeIds: [],
          }),
          "a change in a batch whose lines disagree on partner or category is refused",
        );
      }
      const kept = await backend.entries.getAll(period.id);
      check(
        kept.length === 1 &&
          JSON.stringify(kept[0]?.lines) === JSON.stringify(stored.lines),
        "a refused entry or change is not stored",
      );
    },
  ),

  contractCase(
    "refuses opening balances marked done that do not balance",
    async (backend) => {
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(created.id, {
          openingBalancesCompleted: true,
          openingBalanceLines: [
            {
              id: CASH_BALANCE_LINE_ID,
              accountId: CASH_BALANCE_LINE_ID,
              amount: OPENING_CASH,
            },
          ],
        }),
        "opening balances marked done that do not balance are refused",
      );
      check(
        !(await storedPeriod(backend, created.id)).openingBalancesCompleted,
        "the refused opening balances are not marked done",
      );
    },
  ),

  contractCase(
    "refuses changes of entries while the period is pre-closed",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const entryOf = (description: string) =>
        pairEntry(master, {
          date: "2026-03-01",
          description,
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId: null,
        });
      const stored = await backend.entries.create(
        period.id,
        entryOf("仮締めの前に入れた売上"),
      );
      await backend.preClosings.run(period.id);

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.create(period.id, entryOf("仮締め中に足す")),
        "an entry added while the period is pre-closed is refused",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.update(period.id, stored.id, entryOf("仮締め中に直す")),
        "a change while the period is pre-closed is refused",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.remove(period.id, stored.id),
        "a removal while the period is pre-closed is refused",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [entryOf("仮締め中にまとめて足す")],
          removeIds: [stored.id],
        }),
        "a batch of changes while the period is pre-closed is refused",
      );
      const kept = await backend.entries.getAll(period.id);
      check(
        kept.length === 1 && kept[0]?.description === "仮締めの前に入れた売上",
        "the refused changes leave the entries as they were",
      );
    },
  ),

  contractCase(
    "refuses to remove or change an entry of another period through a batch of changes",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const other = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fiscalPeriods.start(other.id);
      await backend.fiscalPeriods.patch(other.id, {
        openingBalancesCompleted: true,
      });
      const entryOf = (date: string, description: string) =>
        pairEntry(master, {
          date,
          description,
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId: null,
        });
      const ofTheOtherPeriod = await backend.entries.create(
        other.id,
        entryOf("2027-03-01", "別の期間の売上"),
      );

      await checkRejectedWith(
        HTTP_NOT_FOUND,
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: [ofTheOtherPeriod.id],
        }),
        "a removal of an entry of another period is refused",
      );
      await checkRejectedWith(
        HTTP_NOT_FOUND,
        backend.entries.applyChanges(period.id, {
          updates: [
            {
              id: ofTheOtherPeriod.id,
              input: entryOf("2026-03-01", "書き換えた"),
            },
          ],
          creates: [],
          removeIds: [],
        }),
        "a change of an entry of another period is refused",
      );
      const kept = await backend.entries.getAll(other.id);
      check(
        kept.length === 1 && kept[0]?.description === "別の期間の売上",
        "the entry of the other period is left as it was",
      );
    },
  ),

  contractCase(
    "applies removals, changes and additions of entries all at once or not at all",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const entryOf = (description: string, localId: string | null) =>
        pairEntry(master, {
          date: "2026-03-01",
          description,
          debit: CASH,
          credit: SALES,
          amount: 100,
          localId,
        });
      const changed = await backend.entries.create(
        period.id,
        entryOf("直す前", "1"),
      );
      const removed = await backend.entries.create(
        period.id,
        entryOf("消す", "2"),
      );

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.entries.applyChanges(period.id, {
          updates: [{ id: changed.id, input: entryOf("直した", "1") }],
          creates: [entryOf("売上\u0000", null)],
          removeIds: [removed.id],
        }),
        "a set of changes with one refused entry is refused",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.applyChanges(period.id, {
          updates: [{ id: changed.id, input: entryOf("直した", "1") }],
          creates: [entryOf("足す 1", "9"), entryOf("足す 2", "9")],
          removeIds: [removed.id],
        }),
        "a set of changes whose additions share an entry number is refused",
      );
      check(
        (await backend.entries.getAll(period.id))
          .map((entry) => entry.description)
          .sort()
          .join() === ["消す", "直す前"].sort().join(),
        "a refused set of changes leaves every entry as it was",
      );

      await backend.entries.applyChanges(period.id, {
        updates: [{ id: changed.id, input: entryOf("直した", "1") }],
        creates: [entryOf("足した", "2"), entryOf("番号なし", null)],
        removeIds: [removed.id],
      });
      check(
        (await backend.entries.getAll(period.id))
          .map((entry) => entry.description)
          .sort()
          .join() === ["直した", "足した", "番号なし"].sort().join(),
        "the removals, changes and additions are all applied",
      );
    },
  ),

  contractCase("refuses an entry whose sides differ", async (backend) => {
    const period = await journalizingPeriod(backend);
    const master = await loadLatestJournalMaster(backend);
    const balanced = pairEntry(master, {
      date: "2026-03-01",
      description: "貸借が合わない",
      debit: CASH,
      credit: SALES,
      amount: 100,
      localId: null,
    });
    const [debit, credit] = balanced.lines;
    check(debit != null && credit != null, "the pair has two lines");
    await checkRejectedWith(
      HTTP_BAD_REQUEST,
      backend.entries.create(period.id, {
        ...balanced,
        lines: [debit, { ...credit, amount: 99 }],
      }),
      "an unbalanced entry is refused",
    );
  }),

  contractCase("imports an entry once per localId", async (backend) => {
    const period = await journalizingPeriod(backend);
    const master = await loadLatestJournalMaster(backend);
    const entries = [
      pairEntry(master, {
        date: "2026-03-01",
        description: "一度目",
        debit: CASH,
        credit: SALES,
        amount: 100,
        localId: "import-1",
      }),
      pairEntry(master, {
        date: "2026-03-02",
        description: "二つ目",
        debit: CASH,
        credit: SALES,
        amount: 200,
        localId: "import-2",
      }),
    ];

    const first = await backend.entries.importMany(period.id, entries);
    check(first.importedCount === 2, "new localIds are imported");
    const second = await backend.entries.importMany(period.id, entries);
    check(second.importedCount === 0, "known localIds are skipped");
    check(
      (await backend.entries.getAll(period.id)).length === 2,
      "importing twice does not duplicate entries",
    );
  }),

  contractCase("keeps fixed assets per fiscal period", async (backend) => {
    const period = await journalizingPeriod(backend);
    const master = await loadLatestJournalMaster(backend);
    const created = await backend.fixedAssets.create(period.id, {
      name: "ノートパソコン",
      acquisitionDate: "2026-01-10",
      acquisitionCost: 240_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: accountId(master, EQUIPMENT),
    });
    check(created.status === "active", "a new fixed asset is active");
    const otherPeriod = await backend.fiscalPeriods.create(PERIOD_2027);
    check(
      (await backend.fixedAssets.getAll(period.id)).length === 1 &&
        (await backend.fixedAssets.getAll(otherPeriod.id)).length === 0,
      "a fixed asset belongs to its fiscal period only",
    );

    const patched = await backend.fixedAssets.patch(period.id, created.id, {
      name: "パソコン",
    });
    check(patched.name === "パソコン", "a fixed asset patch is stored");
    check(
      patched.acquisitionCost === 240_000,
      "a patch leaves other fields unchanged",
    );

    await backend.fixedAssets.remove(period.id, created.id);
    check(
      (await backend.fixedAssets.getAll(period.id)).length === 0,
      "a removed fixed asset is gone",
    );
  }),

  contractCase(
    "refuses to sell or scrap a fixed asset on a day outside its period",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fixedAssets.create(period.id, {
        name: "ノートパソコン",
        acquisitionDate: "2026-01-10",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      for (const disposalDate of ["2025-12-31", "2027-01-01"]) {
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.fixedAssets.patch(period.id, created.id, {
            status: "disposed",
            disposalDate,
          }),
          `a disposal on ${disposalDate}, outside the period, is refused`,
        );
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.fixedAssets.patch(period.id, created.id, {
            status: "sold",
            disposalDate,
            disposalPrice: 100_000,
            disposalProceedsTo: "bank",
          }),
          `a sale on ${disposalDate}, outside the period, is refused`,
        );
      }
      const carried = await backend.fixedAssets.create(period.id, {
        name: "前の年に買ったノートパソコン",
        acquisitionDate: "2025-06-01",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: 200_000,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, carried.id, {
          status: "disposed",
          disposalDate: "2025-12-31",
        }),
        "a disposal before the period start of an asset bought before it is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, carried.id, {
          status: "sold",
          disposalDate: "2025-12-31",
          disposalPrice: 100_000,
          disposalProceedsTo: "bank",
        }),
        "a sale before the period start of an asset bought before it is refused",
      );
      check(
        (await backend.fixedAssets.getAll(period.id)).every(
          (asset) => asset.status === "active",
        ),
        "the refused disposals leave the fixed assets in use",
      );
    },
  ),

  contractCase(
    "takes only an account that is depreciated for a fixed asset",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const asset = {
        name: "ノートパソコン",
        acquisitionDate: "2026-01-10",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        openingBookValue: null,
        businessRate: 1,
      };
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(period.id, {
          ...asset,
          bookAccountId: accountId(master, COMMUNICATION_EXPENSE),
        }),
        "a fixed asset on an expense account is refused",
      );
      const created = await backend.fixedAssets.create(period.id, {
        ...asset,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, created.id, {
          bookAccountId: accountId(master, CASH),
        }),
        "moving a fixed asset to an account that is not depreciated is refused",
      );
      check(
        (await backend.fixedAssets.getAll(period.id))[0]?.bookAccountId ===
          accountId(master, EQUIPMENT),
        "the refused change leaves the account as it was",
      );
    },
  ),

  contractCase(
    "refuses a fixed asset bought before April 2007, made or moved there, as the ledger does not depreciate the old straight-line method",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const store = {
        name: "店舗",
        acquisitionDate: "2007-03-31",
        acquisitionCost: 3_000_000,
        acquisitionPaidFrom: null,
        usefulLife: 22,
        depreciationMethod: "straight_line" as const,
        openingBookValue: 1_200_000,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(period.id, store),
        "a fixed asset bought before April 2007 is refused",
      );
      const created = await backend.fixedAssets.create(period.id, {
        ...store,
        acquisitionDate: "2007-04-01",
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, created.id, {
          acquisitionDate: "2007-03-31",
        }),
        "moving a fixed asset's acquisition before April 2007 is refused",
      );
      check(
        (await backend.fixedAssets.getAll(period.id))
          .map((asset) => asset.acquisitionDate)
          .join() === "2007-04-01",
        "the refused change leaves the asset as it was",
      );
    },
  ),

  contractCase(
    "takes a new or changed useful life of two years or more and a new or changed period of up to a year",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const asset = {
        name: "椅子",
        acquisitionDate: "2026-02-01",
        acquisitionCost: 150_000,
        acquisitionPaidFrom: null,
        usefulLife: 1,
        depreciationMethod: "straight_line" as const,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(period.id, asset),
        "a fixed asset with a useful life of one year is refused",
      );
      const created = await backend.fixedAssets.create(period.id, {
        ...asset,
        usefulLife: 2,
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, created.id, { usefulLife: 1 }),
        "changing a useful life to one year is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.create({
          name: "長い期間",
          startDate: "2027-04-01",
          endDate: "2028-04-01",
        }),
        "a period longer than a year is refused",
      );
      const aprilToMarch = await backend.fiscalPeriods.create({
        name: "4 月から",
        startDate: "2027-04-01",
        endDate: "2028-03-31",
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(aprilToMarch.id, {
          endDate: "2028-06-30",
        }),
        "stretching a period beyond a year is refused",
      );
    },
  ),

  {
    name: "takes in a fiscal period whose useful lives and length were stored before the rules",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await closedPeriodWithFixedAsset(source);
        const payload = await loadFiscalPeriodArchivePayload(
          source,
          period,
          CLOSING_DAY,
        );
        const manifest = payload.manifest as Record<string, unknown>;
        const longer = {
          ...payload,
          manifest: { ...manifest, startDate: "2025-07-01" },
          fiscalPeriod: { ...payload.fiscalPeriod, startDate: "2025-07-01" },
          fixedAssets: payload.fixedAssets.map((asset) => ({
            ...asset,
            usefulLife: 1,
          })),
        };
        await withSubject(open, async (target) => {
          const copied = await target.fiscalPeriods.importArchived(longer);
          check(
            copied.startDate === "2025-07-01",
            "a period longer than a year stored before is taken in",
          );
          check(
            (await target.fixedAssets.getAll(copied.id))[0]?.usefulLife === 1,
            "a one-year useful life stored before is taken in",
          );
        });
      });
    },
  },

  contractCase(
    "decides the depreciation rate itself and takes an opening book value only for an asset bought before the period",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const asset = (
        acquisitionDate: string,
        openingBookValue: number | null,
      ) => ({
        name: "ノートパソコン",
        acquisitionDate,
        acquisitionCost: LAPTOP_COST,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        openingBookValue,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(period.id, {
          ...asset("2026-02-01", null),
          depreciationRate: 0.5,
        } as Parameters<OpenkkBackendPort["fixedAssets"]["create"]>[1]),
        "a depreciation rate sent with a new asset is refused",
      );
      for (const [acquisitionDate, openingBookValue, label] of [
        [
          "2025-06-01",
          null,
          "an asset bought before the period without an opening book value",
        ],
        [
          "2026-02-01",
          100_000,
          "an asset bought in the period with an opening book value",
        ],
        ["2025-06-01", LAPTOP_COST + 1, "an opening book value above the cost"],
        [
          "2025-06-01",
          0,
          "an opening book value below the memorandum value of a tangible asset",
        ],
      ] as const) {
        await checkRejectedWith(
          HTTP_BAD_REQUEST,
          backend.fixedAssets.create(
            period.id,
            asset(acquisitionDate, openingBookValue),
          ),
          `${label} is refused`,
        );
      }
      const bought = await backend.fixedAssets.create(
        period.id,
        asset("2026-02-01", null),
      );
      check(
        bought.depreciationRate === 0.25,
        "the backend gives a new asset the statutory rate of its useful life",
      );
    },
  ),

  contractCase(
    "refuses a patch with a key it does not know, and keeps only the three values of an opening balance line",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const asset = await backend.fixedAssets.create(period.id, {
        name: "ノートパソコン",
        acquisitionDate: "2026-02-01",
        acquisitionCost: LAPTOP_COST,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, asset.id, {
          usefullife: 5,
        } as unknown as Parameters<
          OpenkkBackendPort["fixedAssets"]["patch"]
        >[2]),
        "a fixed asset patch with a key it does not know is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(period.id, {
          openingbalancesCompleted: true,
        } as unknown as FiscalPeriodPatchInput),
        "a fiscal period patch with a key it does not know is refused",
      );
      check(
        (await backend.fixedAssets.getAll(period.id))[0]?.usefulLife === 4,
        "the refused patch leaves the fixed asset as it was",
      );
      const patched = await backend.fiscalPeriods.patch(period.id, {
        openingBalanceLines: [
          {
            id: CASH_BALANCE_LINE_ID,
            accountId: CASH_BALANCE_LINE_ID,
            amount: OPENING_CASH,
            extra: "書き間違い",
          },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: OPENING_CASH,
          },
        ],
      } as unknown as FiscalPeriodPatchInput);
      check(
        patched.opening.balanceLines.every(
          (line) =>
            Object.keys(line).sort().join(",") === "accountId,amount,id",
        ),
        "an opening balance line is answered with its id, account and amount only",
      );
    },
  ),

  contractCase(
    "refuses new dates for a period not started that would move an asset across its start",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fixedAssets.create(period.id, {
        name: "ノートパソコン",
        acquisitionDate: "2026-02-01",
        acquisitionCost: LAPTOP_COST,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(period.id, {
          startDate: "2026-03-01",
          endDate: "2027-02-28",
        }),
        "new dates that put an asset bought in the period before its start are refused",
      );
    },
  ),

  contractCase(
    "keeps the start of a period not started that holds the opening of that start, and still moves its end",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const withBalances = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.patch(withBalances.id, {
        openingBalanceLines: [
          {
            id: CASH_BALANCE_LINE_ID,
            accountId: CASH_BALANCE_LINE_ID,
            amount: OPENING_CASH,
          },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: OPENING_CASH,
          },
        ],
      });
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(withBalances.id, {
          startDate: "2026-02-01",
        }),
        "a new start for a period holding opening balances is refused",
      );
      const movedEnd = await backend.fiscalPeriods.patch(withBalances.id, {
        endDate: "2026-11-30",
      });
      check(
        movedEnd.startDate === PERIOD_2026.startDate &&
          movedEnd.endDate === "2026-11-30",
        "the end of a period holding opening balances still moves",
      );

      const withAsset = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fixedAssets.create(withAsset.id, {
        name: "ノートパソコン",
        acquisitionDate: "2026-06-01",
        acquisitionCost: LAPTOP_COST,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: LAPTOP_COST,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(withAsset.id, {
          startDate: "2027-02-01",
        }),
        "a new start for a period holding an asset bought before it is refused",
      );
    },
  ),

  contractCase(
    "keeps where the proceeds of a sale went and refuses it for anything but a sale",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fixedAssets.create(period.id, {
        name: "カメラ",
        acquisitionDate: "2026-01-10",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      check(
        created.disposalProceedsTo === null,
        "a new fixed asset has no proceeds destination",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, created.id, {
          status: "disposed",
          disposalDate: "2026-06-30",
          disposalProceedsTo: "cash",
        }),
        "a disposal without a sale refuses a proceeds destination",
      );
      const sold = await backend.fixedAssets.patch(period.id, created.id, {
        status: "sold",
        disposalDate: "2026-06-30",
        disposalPrice: 100_000,
        disposalProceedsTo: "owner",
      });
      check(
        sold.disposalProceedsTo === "owner" &&
          (await backend.fixedAssets.getAll(period.id))[0]
            ?.disposalProceedsTo === "owner",
        "a sale keeps where its proceeds went",
      );
      const unpaid = await backend.fixedAssets.patch(period.id, created.id, {
        disposalProceedsTo: "receivable",
      });
      check(
        unpaid.disposalProceedsTo === "receivable",
        "a sale whose proceeds are not received yet keeps that",
      );
    },
  ),

  contractCase("moves into pre-closing and back", async (backend) => {
    const period = await journalizingPeriod(backend);
    const preClosed = await backend.preClosings.run(period.id);
    check(preClosed.phase === "pre_closing", "pre-closing sets the phase");
    const reopened = await backend.preClosings.cancel(period.id);
    check(
      reopened.phase === "journalizing",
      "cancelling returns to journalizing",
    );
  }),

  contractCase(
    "accepts the closing entries the driver builds",
    async (backend) => {
      const period = await journalizingPeriod(backend);
      const master = await loadLatestJournalMaster(backend);
      await backend.entries.create(
        period.id,
        pairEntry(master, {
          date: "2026-03-01",
          description: "売上",
          debit: CASH,
          credit: SALES,
          amount: 500_000,
          localId: null,
        }),
      );
      await backend.fixedAssets.create(period.id, {
        name: "ノートパソコン",
        acquisitionDate: "2026-01-10",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      const preClosed = await backend.preClosings.run(period.id);

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.closings.run(period.id, []),
        "closing entries that differ from the backend's calculation are refused",
      );

      const closingEntries = buildFinalClosingPayload(
        await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
        master,
      );
      check(
        closingEntries.length > 0,
        "the driver builds closing entries for depreciation",
      );
      const closed = await backend.closings.run(period.id, closingEntries);
      check(closed.phase === "post_closing", "closing sets the phase");
      check(
        (await backend.entries.getAll(period.id)).length ===
          1 + closingEntries.length,
        "the closing entries are stored with the period's entries",
      );

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.create(
          period.id,
          pairEntry(master, {
            date: "2026-04-01",
            description: "締めたあと",
            debit: CASH,
            credit: SALES,
            amount: 100,
            localId: null,
          }),
        ),
        "a closed period refuses new entries",
      );
    },
  ),

  contractCase(
    "accepts the closing entries the driver builds for a period that starts mid-month with a sale, a scrapping, a household share and a reversal in the opening",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const sourceOpen = await backend.fiscalPeriods.create({
        name: "2025年度",
        startDate: "2025-04-16",
        endDate: "2026-04-15",
      });
      await backend.fiscalPeriods.start(sourceOpen.id);
      await backend.fiscalPeriods.patch(sourceOpen.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: [
          {
            id: CASH_BALANCE_LINE_ID,
            accountId: CASH_BALANCE_LINE_ID,
            amount: OPENING_CASH,
          },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: OPENING_CASH,
          },
        ],
      });
      const accrual = await backend.entries.create(sourceOpen.id, {
        ...pairEntry(master, {
          date: "2026-04-15",
          description: "3月分の通信費 (半分を事業に使う)",
          debit: COMMUNICATION_EXPENSE,
          credit: ACCRUED_EXPENSE,
          amount: ACCRUED_AT_YEAR_END,
          localId: null,
        }),
        businessRate: 0.5,
      });
      const source = await closeAndReceiveDocuments(
        backend,
        sourceOpen.id,
        master,
      );
      const range = {
        name: "2026年度",
        startDate: "2026-04-16",
        endDate: "2027-04-15",
      };
      const created = await backend.fiscalPeriods.create(range);
      await backend.fiscalPeriods.start(created.id);
      const period = await backend.fiscalPeriods.applyCarryover(created.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: [accrual.id],
        carryFixedAssets: false,
      });
      check(
        period.opening.journals.length === 1,
        "the accrual of the year before is reversed in the opening",
      );
      await backend.entries.create(
        period.id,
        pairEntry(master, {
          date: "2026-06-01",
          description: "売上",
          debit: CASH,
          credit: SALES,
          amount: 500_000,
          localId: null,
        }),
      );
      await backend.entries.create(period.id, {
        ...pairEntry(master, {
          date: "2026-07-01",
          description: "電話代 (29% を事業に使う)",
          debit: COMMUNICATION_EXPENSE,
          credit: CASH,
          amount: 1_450,
          localId: null,
        }),
        businessRate: 0.29,
      });
      const asset = {
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        openingBookValue: null,
        businessRate: 0.6,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      const sold = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "売ったカメラ",
        acquisitionDate: "2026-05-20",
        acquisitionCost: 240_000,
        acquisitionPaidFrom: null,
      });
      await backend.fixedAssets.patch(period.id, sold.id, {
        status: "sold",
        disposalDate: "2026-12-10",
        disposalPrice: 150_000,
        disposalProceedsTo: "cash",
      });
      const tradedIn = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "下取りに出したカメラ",
        acquisitionDate: "2026-02-01",
        acquisitionCost: 180_000,
        acquisitionPaidFrom: null,
        openingBookValue: 168_750,
      });
      await backend.fixedAssets.patch(period.id, tradedIn.id, {
        status: "sold",
        disposalDate: "2026-11-30",
        disposalPrice: 90_000,
        disposalProceedsTo: "receivable",
      });
      const scrapped = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "捨てた机",
        acquisitionDate: "2026-04-20",
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
      });
      await backend.fixedAssets.patch(period.id, scrapped.id, {
        status: "disposed",
        disposalDate: "2027-02-01",
      });
      const preClosed = await backend.preClosings.run(period.id);
      const closingEntries = buildFinalClosingPayload(
        await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
        master,
      );

      const closed = await backend.closings.run(period.id, closingEntries);

      check(
        closed.phase === "post_closing",
        "the backend agrees with the driver on depreciation from a mid-month start, the sales paid in cash and not yet received, the scrapping, the household share and the reversal",
      );
      const generated = (await backend.entries.getAll(period.id)).filter(
        isMaterializedVirtualEntry,
      );
      const linesOf = (entries: ReadonlyArray<EntryUpsertInput>) =>
        JSON.stringify(
          entries
            .map((entry) =>
              [
                entry.localId,
                entry.date,
                ...entry.lines
                  .map(
                    (line) =>
                      `${line.side}:${line.bookAccountId}:${line.amount}`,
                  )
                  .sort(),
              ].join("|"),
            )
            .sort(),
        );
      check(
        linesOf(generated) === linesOf(closingEntries),
        "the closing entries are stored as the driver built them",
      );
    },
  ),

  contractCase(
    "carries a negative capital as a negative capital, not as 事業主貸",
    async (backend) => {
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: [
          {
            id: CASH_BALANCE_LINE_ID,
            accountId: CASH_BALANCE_LINE_ID,
            amount: OPENING_CASH,
          },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: OPENING_CASH,
          },
        ],
      });
      const master = await loadLatestJournalMaster(backend);
      await backend.entries.create(
        created.id,
        pairEntry(master, {
          date: "2026-05-01",
          description: "赤字になる経費",
          debit: COMMUNICATION_EXPENSE,
          credit: ACCRUED_EXPENSE,
          amount: 250_000,
          localId: null,
        }),
      );
      const preClosed = await backend.preClosings.run(created.id);
      await backend.closings.run(
        created.id,
        buildFinalClosingPayload(
          await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
          master,
        ),
      );
      await backend.fiscalPeriods.patch(created.id, {
        documentsReceivedCompleted: true,
      });

      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: created.id,
        ...PERIOD_2027,
        carryBalances: true,
        reversalEntryIds: [],
        carryFixedAssets: false,
      });

      const lines = Object.fromEntries(
        next.opening.balanceLines.map((line) => [line.accountId, line.amount]),
      );
      check(
        lines[`a:${OWNER_EQUITY}`] === 150_000,
        "a capital of -150,000 opens as a:元入金 150,000",
      );
      check(
        lines["a:事業主貸"] == null && lines[`l:${OWNER_EQUITY}`] == null,
        "the negative capital is neither 事業主貸 nor a positive 元入金",
      );
      check(
        lines[CASH_BALANCE_LINE_ID] === OPENING_CASH &&
          lines[`l:${ACCRUED_EXPENSE}`] === 250_000,
        "the other balances open as they closed",
      );
    },
  ),

  contractCase(
    "carries the rows of the closing balance sheet, not the names of accounts, except the accounts an opening reversal takes back",
    async (backend) => {
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: [
          {
            id: `a:${ORDINARY_DEPOSIT}`,
            accountId: `a:${ORDINARY_DEPOSIT}`,
            amount: 300_000,
          },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: 300_000,
          },
        ],
      });
      const master = await loadLatestJournalMaster(backend);
      for (const [debit, credit, amount] of [
        [COMMUNICATION_EXPENSE, ORDINARY_DEPOSIT, 100_000],
        [CASH, LONG_TERM_LOAN, 200_000],
        [PREPAID_EXPENSE, COMMUNICATION_EXPENSE, 10_000],
        [MERCHANDISE, CLOSING_MERCHANDISE, 80_000],
      ] as const) {
        await backend.entries.create(
          created.id,
          pairEntry(master, {
            date: "2026-05-01",
            description: "行に集まる科目の仕訳",
            debit,
            credit,
            amount,
            localId: null,
          }),
        );
      }
      const preClosed = await backend.preClosings.run(created.id);
      await backend.closings.run(
        created.id,
        buildFinalClosingPayload(
          await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
          master,
        ),
      );
      await backend.fiscalPeriods.patch(created.id, {
        documentsReceivedCompleted: true,
      });

      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: created.id,
        ...PERIOD_2027,
        carryBalances: true,
        reversalEntryIds: [],
        carryFixedAssets: false,
      });

      const lines = Object.fromEntries(
        next.opening.balanceLines.map((line) => [line.accountId, line.amount]),
      );
      check(
        lines[`a:${OTHER_DEPOSITS_ROW}`] === 200_000 &&
          lines[`a:${ORDINARY_DEPOSIT}`] == null,
        "普通預金 opens under the row その他の預金",
      );
      check(
        lines[`l:${LOANS_ROW}`] === 200_000 &&
          lines[`l:${LONG_TERM_LOAN}`] == null,
        "長期借入金 opens under the row 借入金",
      );
      check(
        lines[`a:${PREPAID_EXPENSE}`] === 10_000 &&
          lines[`a:${PREPAID_ROW}`] == null,
        "前払費用, which an opening reversal takes back, keeps its own name",
      );
      check(
        lines[`a:${INVENTORY_ROW}`] === 80_000 &&
          lines[`a:${MERCHANDISE}`] == null,
        "商品 opens under the row 棚卸資産",
      );
      check(
        lines[CASH_BALANCE_LINE_ID] === 200_000 &&
          lines[`l:${OWNER_EQUITY}`] === 290_000,
        "the other rows open as they closed",
      );
    },
  ),

  contractCase(
    "creates the next period keeping the business rates, partners and categories of what it carries",
    async (backend) => {
      const { source, accrual, asset } =
        await closedPeriodWithSharedUse(backend);
      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: source.id,
        ...PERIOD_2026,
        carryBalances: true,
        reversalEntryIds: [accrual.id],
        carryFixedAssets: true,
      });
      await checkSharedUseCarried(backend, next, accrual, asset);
    },
  ),

  contractCase(
    "carries over keeping the business rates, partners and categories of what it carries",
    async (backend) => {
      const { source, accrual, asset } =
        await closedPeriodWithSharedUse(backend);
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      const next = await backend.fiscalPeriods.applyCarryover(created.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: [accrual.id],
        carryFixedAssets: true,
      });
      await checkSharedUseCarried(backend, next, accrual, asset);
    },
  ),

  contractCase("creates the next period from a closed one", async (backend) => {
    const period = await closedPeriodWithFixedAsset(backend);

    const next = await backend.fiscalPeriods.createNext({
      sourceFiscalPeriodId: period.id,
      ...PERIOD_2027,
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: true,
    });

    check(
      next.startDate === PERIOD_2027.startDate,
      "the next period starts where asked",
    );
    check(next.phase === "pre_opening", "the next period is not opened yet");
    check(
      openingCashOf(next) === OPENING_CASH + SALES_IN_CASH,
      "the next period opens with the closing balance, not the previous opening",
    );
    const carried = await backend.fixedAssets.getAll(next.id);
    check(carried.length === 1, "the next period carries the fixed assets");
    check(
      carried[0]?.depreciationRate === 0.25 &&
        carried[0]?.openingBookValue === LAPTOP_COST - LAPTOP_DEPRECIATION_2026,
      "a carried fixed asset keeps its rate and opens with the year-end book value of the source",
    );
    const openingOf = (accountId: string) =>
      next.opening.balanceLines.find((line) => line.accountId === accountId)
        ?.amount ?? null;
    check(
      openingOf(`a:${EQUIPMENT}`) === LAPTOP_COST - LAPTOP_DEPRECIATION_2026,
      "the next period opens 工具器具備品 at the book value the closing's depreciation left",
    );
    check(
      openingOf(`l:${OWNER_EQUITY}`) ===
        OPENING_CASH + SALES_IN_CASH - LAPTOP_DEPRECIATION_2026 + LAPTOP_COST,
      "the next period's 元入金 takes in the year's income after depreciation and what the owner put in",
    );
  }),

  contractCase(
    "carries a fully depreciated fixed asset to the next period until it is sold or disposed",
    async (backend) => {
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      const master = await loadLatestJournalMaster(backend);
      const asset = await backend.fixedAssets.create(created.id, {
        name: "古いプリンター",
        acquisitionDate: "2019-04-01",
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: 1,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      await backend.fixedAssets.patch(created.id, asset.id, {
        status: "retired",
      });
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
      });
      await closeAndReceiveDocuments(backend, created.id, master);

      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: created.id,
        ...PERIOD_2027,
        carryBalances: true,
        reversalEntryIds: [],
        carryFixedAssets: true,
      });
      const carried = await backend.fixedAssets.getAll(next.id);

      check(
        carried.length === 1 &&
          carried[0]?.name === "古いプリンター" &&
          carried[0]?.status === "retired",
        "a fully depreciated asset is carried as it is",
      );
    },
  ),

  contractCase(
    "keeps an intangible asset at zero yen from its creation through the closing into the next period, and a tangible one at no less than one yen",
    async (backend) => {
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      const master = await loadLatestJournalMaster(backend);
      const boughtLongAgo = {
        acquisitionDate: "2020-01-10",
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 5,
        depreciationMethod: "straight_line" as const,
        openingBookValue: 0,
        businessRate: 1,
      };
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(created.id, {
          ...boughtLongAgo,
          name: "古い机",
          bookAccountId: accountId(master, EQUIPMENT),
        }),
        "a tangible asset keeps a memorandum value of one yen",
      );
      const depreciated = await backend.fixedAssets.create(created.id, {
        ...boughtLongAgo,
        name: "古い会計ソフト",
        bookAccountId: accountId(master, SOFTWARE),
      });
      await backend.fixedAssets.patch(created.id, depreciated.id, {
        status: "retired",
      });
      await backend.fixedAssets.create(created.id, {
        ...boughtLongAgo,
        name: "最後の年の会計ソフト",
        acquisitionDate: "2022-01-10",
        acquisitionCost: 150_000,
        acquisitionPaidFrom: null,
        openingBookValue: 30_000,
        bookAccountId: accountId(master, SOFTWARE),
      });
      check(
        (await backend.fixedAssets.getAll(created.id)).some(
          (fixedAsset) =>
            fixedAsset.name === "古い会計ソフト" &&
            fixedAsset.openingBookValue === 0 &&
            fixedAsset.status === "retired",
        ),
        "an intangible asset opens at zero yen and is done there",
      );
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: [
          { id: `a:${SOFTWARE}`, accountId: `a:${SOFTWARE}`, amount: 30_000 },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: 30_000,
          },
        ],
      });
      await closeAndReceiveDocuments(backend, created.id, master);

      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: created.id,
        ...PERIOD_2027,
        carryBalances: true,
        reversalEntryIds: [],
        carryFixedAssets: true,
      });
      const carried = await backend.fixedAssets.getAll(next.id);
      check(
        JSON.stringify(
          carried
            .map((fixedAsset) => [fixedAsset.name, fixedAsset.openingBookValue])
            .sort(),
        ) ===
          JSON.stringify([
            ["古い会計ソフト", 0],
            ["最後の年の会計ソフト", 0],
          ]),
        "the intangible assets open the next period at zero yen, the one that reached it in the closing included",
      );
    },
  ),

  contractCase(
    "carries over into an opened period by replacing what it had, keeping the assets bought in that period",
    async (backend) => {
      const source = await closedPeriodWithFixedAsset(backend);
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fiscalPeriods.start(created.id);
      const asset = {
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      await backend.fixedAssets.create(created.id, {
        ...asset,
        name: "前の年に買って手で入れた資産",
        acquisitionDate: "2026-11-10",
        openingBookValue: 115_000,
      });
      await backend.fixedAssets.create(created.id, {
        ...asset,
        name: "今期に買った資産",
        acquisitionDate: PERIOD_2027.startDate,
      });
      const carryover = {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: true,
      };

      await backend.fiscalPeriods.applyCarryover(created.id, carryover);
      const carried = await backend.fiscalPeriods.applyCarryover(
        created.id,
        carryover,
      );

      check(
        openingCashOf(carried) === OPENING_CASH + SALES_IN_CASH &&
          openingCashOf(await storedPeriod(backend, created.id)) ===
            OPENING_CASH + SALES_IN_CASH,
        "the opened period takes the source's closing balance",
      );
      const fixedAssetNames = (await backend.fixedAssets.getAll(created.id))
        .map((fixedAsset) => fixedAsset.name)
        .sort();
      check(
        JSON.stringify(fixedAssetNames) ===
          JSON.stringify(["ノートパソコン", "今期に買った資産"].sort()),
        "the carried fixed assets replace the ones bought before the period, without duplicates, and keep the ones bought in it",
      );
    },
  ),

  contractCase(
    "refuses to carry fixed assets over a sale recorded in the opened period, changing nothing",
    async (backend) => {
      const source = await closedPeriodWithFixedAsset(backend);
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fiscalPeriods.start(created.id);
      const recorded = await backend.fixedAssets.create(created.id, {
        name: "今期に売った前の年の資産",
        acquisitionDate: "2026-11-10",
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: 115_000,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });
      await backend.fixedAssets.patch(created.id, recorded.id, {
        status: "sold",
        disposalDate: "2027-03-31",
        disposalPrice: 30_000,
        disposalProceedsTo: "bank",
      });
      const before = await storedPeriod(backend, created.id);

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.applyCarryover(created.id, {
          sourceFiscalPeriodId: source.id,
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: true,
        }),
        "carrying fixed assets would undo the sale recorded in the opened period",
      );
      check(
        sameOpening(
          (await storedPeriod(backend, created.id)).opening,
          before.opening,
        ),
        "the refused carryover leaves the opening as it was",
      );
      const kept = await backend.fixedAssets.getAll(created.id);
      check(
        kept.length === 1 &&
          kept[0]?.status === "sold" &&
          kept[0]?.disposalPrice === 30_000,
        "the refused carryover keeps the recorded sale",
      );
    },
  ),

  contractCase(
    "refuses to reverse again the entry that closing made from a reversal in the opening",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const accrualPeriod = await backend.fiscalPeriods.create(PERIOD_2025);
      await backend.fiscalPeriods.start(accrualPeriod.id);
      await backend.fiscalPeriods.patch(accrualPeriod.id, {
        openingBalancesCompleted: true,
      });
      const accrual = await backend.entries.create(
        accrualPeriod.id,
        pairEntry(master, {
          date: PERIOD_2025.endDate,
          description: "12月分の通信費",
          debit: COMMUNICATION_EXPENSE,
          credit: ACCRUED_EXPENSE,
          amount: ACCRUED_AT_YEAR_END,
          localId: null,
        }),
      );
      const accrualClosed = await closeAndReceiveDocuments(
        backend,
        accrualPeriod.id,
        master,
      );
      const reversalPeriod = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: accrualClosed.id,
        ...PERIOD_2026,
        carryBalances: true,
        reversalEntryIds: [accrual.id],
        carryFixedAssets: false,
      });
      await backend.fiscalPeriods.start(reversalPeriod.id);
      const reversalClosed = await closeAndReceiveDocuments(
        backend,
        reversalPeriod.id,
        master,
      );
      const madeAtClosing = (
        await backend.entries.getAll(reversalClosed.id)
      ).find(
        (entry) =>
          isMaterializedVirtualEntry(entry) &&
          entry.lines.some(
            (line) => line.bookAccountId === accountId(master, ACCRUED_EXPENSE),
          ),
      );
      check(
        madeAtClosing != null,
        "closing keeps the reversal in the opening as an entry of the period",
      );

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.createNext({
          sourceFiscalPeriodId: reversalClosed.id,
          ...PERIOD_2027,
          carryBalances: true,
          reversalEntryIds: [madeAtClosing!.id],
          carryFixedAssets: false,
        }),
        "an entry made at closing is not reversed again (the expense would be counted twice)",
      );
      check(
        (await backend.fiscalPeriods.getAll()).every(
          (period) => period.startDate !== PERIOD_2027.startDate,
        ),
        "the refused next period is not created",
      );
    },
  ),

  contractCase(
    "carries over only from the period right before",
    async (backend) => {
      const source = await closedPeriod(backend, PERIOD_2025, null);
      await backend.fiscalPeriods.create(PERIOD_2026);
      const later = await backend.fiscalPeriods.create(PERIOD_2027);

      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.applyCarryover(later.id, {
          sourceFiscalPeriodId: source.id,
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: false,
        }),
        "a carryover from a period that is not right before is refused",
      );
    },
  ),

  contractCase(
    "makes the next period only from a closed period whose documents are received, starting on the day after it",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(created.id);
      const open2026 = await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
      });
      const nextOf = (sourceFiscalPeriodId: string, startDate: string) =>
        backend.fiscalPeriods.createNext({
          sourceFiscalPeriodId,
          ...PERIOD_2027,
          startDate,
          carryBalances: true,
          reversalEntryIds: [],
          carryFixedAssets: false,
        });

      await checkRejectedWith(
        HTTP_CONFLICT,
        nextOf(open2026.id, PERIOD_2027.startDate),
        "the next period of a period that is not closed is refused",
      );
      const preClosed = await backend.preClosings.run(open2026.id);
      await backend.closings.run(
        open2026.id,
        buildFinalClosingPayload(
          await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
          master,
        ),
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        nextOf(open2026.id, PERIOD_2027.startDate),
        "the next period of a closed period whose documents are not received is refused",
      );
      await backend.fiscalPeriods.patch(open2026.id, {
        documentsReceivedCompleted: true,
      });
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        nextOf(open2026.id, "2027-02-01"),
        "a next period that does not start on the day after is refused",
      );
      const next = await nextOf(open2026.id, PERIOD_2027.startDate);
      check(
        next.openingBalancesCompleted,
        "carried balances complete the opening of the next period",
      );
    },
  ),

  contractCase(
    "carries into a started period only from a closed period whose documents are received, leaves its fixed assets out when told to, and opens the ones it carries at the year-end book value",
    async (backend) => {
      const open2026 = await backend.fiscalPeriods.start(
        (await backend.fiscalPeriods.create(PERIOD_2026)).id,
      );
      const started2027 = await backend.fiscalPeriods.start(
        (await backend.fiscalPeriods.create(PERIOD_2027)).id,
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.applyCarryover(started2027.id, {
          sourceFiscalPeriodId: open2026.id,
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: true,
        }),
        "a carryover from a period that is not closed is refused",
      );
      await backend.fiscalPeriods.remove(open2026.id);
      const source = await closedPeriodWithFixedAsset(backend);

      await backend.fiscalPeriods.applyCarryover(started2027.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: false,
      });
      check(
        (await backend.fixedAssets.getAll(started2027.id)).length === 0,
        "the fixed assets are left out when told to",
      );
      await backend.fiscalPeriods.applyCarryover(started2027.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: true,
      });
      const carried = await backend.fixedAssets.getAll(started2027.id);
      check(
        carried.length === 1 &&
          carried[0]?.depreciationRate === 0.25 &&
          carried[0]?.openingBookValue ===
            LAPTOP_COST - LAPTOP_DEPRECIATION_2026,
        "a carried fixed asset keeps its rate and opens with the year-end book value of the source",
      );
    },
  ),

  contractCase(
    "completes the opening it carries the balances into",
    async (backend) => {
      const source = await closedPeriod(backend, PERIOD_2025, null);
      const created = await backend.fiscalPeriods.create(PERIOD_2026);
      const target = await backend.fiscalPeriods.start(created.id);
      check(
        !target.openingBalancesCompleted,
        "a started period has no completed opening yet",
      );

      const carried = await backend.fiscalPeriods.applyCarryover(target.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: false,
      });

      check(
        carried.openingBalancesCompleted,
        "carried balances complete the opening",
      );
    },
  ),

  contractCase(
    "cuts the description of a reversal at the text limit without splitting a character",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const created = await backend.fiscalPeriods.create(PERIOD_2025);
      await backend.fiscalPeriods.start(created.id);
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
      });
      const longDescription = "😀".repeat(MAX_TEXT_FIELD_LENGTH / 2);
      const accrual = await backend.entries.create(
        created.id,
        pairEntry(master, {
          date: "2025-12-31",
          description: longDescription,
          debit: COMMUNICATION_EXPENSE,
          credit: ACCRUED_EXPENSE,
          amount: ACCRUED_AT_YEAR_END,
          localId: null,
        }),
      );
      const source = await closeAndReceiveDocuments(
        backend,
        created.id,
        master,
      );

      const next = await backend.fiscalPeriods.createNext({
        sourceFiscalPeriodId: source.id,
        ...PERIOD_2026,
        carryBalances: true,
        reversalEntryIds: [accrual.id],
        carryFixedAssets: false,
      });

      const prefix = "再振替: ";
      check(
        next.opening.journals[0]?.description ===
          `${prefix}${"😀".repeat((MAX_TEXT_FIELD_LENGTH - prefix.length - 1) / 2)}`,
        "the reversal's description is cut at the limit, before a character that would be split",
      );
    },
  ),

  contractCase("refuses a carryover into a closed period", async (backend) => {
    const source = await closedPeriod(backend, PERIOD_2025, null);
    const target = await closedPeriod(backend, PERIOD_2026, null);

    await checkRejectedWith(
      HTTP_CONFLICT,
      backend.fiscalPeriods.applyCarryover(target.id, {
        sourceFiscalPeriodId: source.id,
        carryBalances: true,
        reversalEntryIds: null,
        carryFixedAssets: false,
      }),
      "a closed period refuses a carryover from a period that may be carried over",
    );
    check(
      sameOpening(
        (await storedPeriod(backend, target.id)).opening,
        target.opening,
      ),
      "the refused carryover leaves the closed period's opening as it was",
    );
  }),

  contractCase(
    "carries over only what it is asked to into an opened period",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const sourceOpen = await backend.fiscalPeriods.create(PERIOD_2026);
      await backend.fiscalPeriods.start(sourceOpen.id);
      await backend.fiscalPeriods.patch(sourceOpen.id, {
        openingBalancesCompleted: true,
      });
      const accrual = await backend.entries.create(
        sourceOpen.id,
        pairEntry(master, {
          date: PERIOD_2026.endDate,
          description: "12月分の通信費",
          debit: COMMUNICATION_EXPENSE,
          credit: ACCRUED_EXPENSE,
          amount: ACCRUED_AT_YEAR_END,
          localId: null,
        }),
      );
      const preClosed = await backend.preClosings.run(sourceOpen.id);
      await backend.closings.run(
        sourceOpen.id,
        buildFinalClosingPayload(
          await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
          master,
        ),
      );
      const source = await backend.fiscalPeriods.patch(sourceOpen.id, {
        documentsReceivedCompleted: true,
      });

      const created = await backend.fiscalPeriods.create(PERIOD_2027);
      await backend.fiscalPeriods.start(created.id);
      const ownOpening = {
        balanceLines: [
          { id: `a:${CASH}`, accountId: `a:${CASH}`, amount: 7_000 },
          {
            id: `l:${OWNER_EQUITY}`,
            accountId: `l:${OWNER_EQUITY}`,
            amount: 7_000,
          },
        ],
        journals: [],
      };
      await backend.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
        openingBalanceLines: ownOpening.balanceLines,
      });
      await backend.entries.create(
        created.id,
        pairEntry(master, {
          date: "2027-02-01",
          description: "当期の売上",
          debit: CASH,
          credit: SALES,
          amount: 1_000,
          localId: null,
        }),
      );
      await backend.fixedAssets.create(created.id, {
        name: "当期の資産",
        acquisitionDate: "2027-01-10",
        acquisitionCost: 120_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      });

      const withReversal = await backend.fiscalPeriods.applyCarryover(
        created.id,
        {
          sourceFiscalPeriodId: source.id,
          carryBalances: false,
          reversalEntryIds: [accrual.id],
          carryFixedAssets: false,
        },
      );
      check(
        sameInAnyOrder(
          withReversal.opening.balanceLines,
          ownOpening.balanceLines,
        ),
        "the opening balances stay when they are not carried over",
      );
      check(
        withReversal.opening.journals.length > 0,
        "the chosen entry becomes a reversal journal",
      );
      const fixedAssets = await backend.fixedAssets.getAll(created.id);
      check(
        fixedAssets.length === 1 && fixedAssets[0]?.name === "当期の資産",
        "the fixed assets stay when they are not carried over",
      );

      const keptReversal = await backend.fiscalPeriods.applyCarryover(
        created.id,
        {
          sourceFiscalPeriodId: source.id,
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: false,
        },
      );
      check(
        sameInAnyOrder(
          keptReversal.opening.journals,
          withReversal.opening.journals,
        ),
        "reversalEntryIds null keeps the reversal journals the period has",
      );

      const clearedReversal = await backend.fiscalPeriods.applyCarryover(
        created.id,
        {
          sourceFiscalPeriodId: source.id,
          carryBalances: false,
          reversalEntryIds: [],
          carryFixedAssets: false,
        },
      );
      check(
        clearedReversal.opening.journals.length === 0 &&
          (await storedPeriod(backend, created.id)).opening.journals.length ===
            0,
        "reversalEntryIds [] removes the reversal journals the period had",
      );
      check(
        (await backend.entries.getAll(created.id))
          .map((entry) => entry.description)
          .join() === "当期の売上",
        "a carryover keeps the entries of the period it is applied to",
      );
    },
  ),

  contractCase("removes a fiscal period in any phase", async (backend) => {
    const unopened = await backend.fiscalPeriods.create(PERIOD_2027);
    await backend.fiscalPeriods.remove(unopened.id);
    check(
      (await backend.fiscalPeriods.getAll()).length === 0,
      "a removed period is gone",
    );

    const opened = await journalizingPeriod(backend);
    await backend.fiscalPeriods.remove(opened.id);
    check(
      (await backend.fiscalPeriods.getAll()).length === 0,
      "an opened period is removed too",
    );
    await checkRejectedWith(
      HTTP_NOT_FOUND,
      backend.entries.getAll(opened.id),
      "the entries of a removed period are gone with it",
    );

    const preClosed = await backend.preClosings.run(
      (await journalizingPeriod(backend)).id,
    );
    check(preClosed.phase === "pre_closing", "the period is pre-closed");
    await backend.fiscalPeriods.remove(preClosed.id);
    check(
      (await backend.fiscalPeriods.getAll()).length === 0,
      "a pre-closed period is removed too",
    );
  }),

  {
    name: "drops an opening reversal whose lines are all 0 yen when it takes in a period",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await journalizingPeriod(source);
        const payload = await loadFiscalPeriodArchivePayload(
          source,
          period,
          CLOSING_DAY,
        );
        const opening = payload.fiscalPeriod.opening as {
          balanceLines: unknown[];
          journals: unknown[];
        };
        const draftReversal = {
          id: "draft-reversal",
          date: PERIOD_2026.startDate,
          description: "",
          businessRate: 1,
          lines: [],
        };
        await withSubject(open, async (target) => {
          const taken = await target.fiscalPeriods.importArchived({
            ...payload,
            fiscalPeriod: {
              ...payload.fiscalPeriod,
              opening: { ...opening, journals: [draftReversal] },
            },
          });
          check(
            taken.opening.journals.length === 0,
            "an opening reversal whose lines are all 0 yen is not taken in",
          );
          check(
            (await storedPeriod(target, taken.id)).opening.journals.length ===
              0,
            "an opening reversal whose lines are all 0 yen is not stored",
          );
        });
      });
    },
  },

  {
    name: "drops the entries the final closing makes from a period that is not closed when it takes in a period",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await journalizingPeriod(source);
        const payload = await loadFiscalPeriodArchivePayload(
          source,
          period,
          CLOSING_DAY,
        );
        const master = await loadLatestJournalMaster(source);
        const leftOverClosingEntry = {
          id: "left-over-closing-entry",
          fiscalPeriodId: period.id,
          localId: "virtual:business-rate-transfer",
          date: PERIOD_2026.endDate,
          description: "家事按分の振替",
          businessRate: 1,
          lines: [
            {
              id: "debit",
              side: "debit",
              bookAccountId: accountId(master, OWNER_LOAN),
              amount: 1_000,
              partnerName: "",
              taxCategoryId: "tax_out_of_scope",
              businessCategoryId: "biz_none",
            },
            {
              id: "credit",
              side: "credit",
              bookAccountId: accountId(master, CASH),
              amount: 1_000,
              partnerName: "",
              taxCategoryId: "tax_out_of_scope",
              businessCategoryId: "biz_none",
            },
          ],
          createdAt: CLOSING_DAY.toISOString(),
          updatedAt: CLOSING_DAY.toISOString(),
        };
        await withSubject(open, async (target) => {
          const taken = await target.fiscalPeriods.importArchived({
            ...payload,
            entries: [...payload.entries, leftOverClosingEntry],
          });
          check(
            (await target.entries.getAll(taken.id)).every(
              (entry) => entry.localId !== leftOverClosingEntry.localId,
            ),
            "an entry the final closing makes is not taken in for a period that is not closed",
          );
        });
      });
    },
  },

  {
    name: "evens an entered opening that does not balance with 元入金 when it takes in a period of the first archive version",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await journalizingPeriod(source);
        const payload = await loadFiscalPeriodArchivePayload(
          source,
          period,
          CLOSING_DAY,
        );
        await withSubject(open, async (target) => {
          const taken = await target.fiscalPeriods.importArchived({
            ...payload,
            manifest: { ...payload.manifest, version: 1 },
            fiscalPeriod: {
              ...payload.fiscalPeriod,
              openingBalancesCompleted: true,
              opening: {
                openingBalanceLines: [
                  {
                    id: CASH_BALANCE_LINE_ID,
                    accountId: CASH_BALANCE_LINE_ID,
                    amount: OPENING_CASH,
                  },
                ],
                openingJournals: [],
              },
            },
          });
          check(
            taken.opening.balanceLines.some(
              (line) =>
                line.accountId === `l:${OWNER_EQUITY}` &&
                line.amount === OPENING_CASH,
            ),
            "元入金 takes the difference of an entered opening that does not balance",
          );
        });
      });
    },
  },

  {
    name: "takes in a period saved as archived as an ordinary period, and keeps its version of accounts even when it does not know it",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await journalizingPeriod(source);
        const payload = await loadFiscalPeriodArchivePayload(
          source,
          period,
          CLOSING_DAY,
        );
        const withVersion = (masterSetId: string, name: string) => ({
          ...payload,
          manifest: { ...payload.manifest, name },
          fiscalPeriod: {
            ...payload.fiscalPeriod,
            name,
            masterSetId,
            archiveStatus: "archived",
          },
        });
        await withSubject(open, async (target) => {
          const taken = await target.fiscalPeriods.importArchived(
            withVersion("jp-2099", PERIOD_2026.name),
          );
          check(
            taken.archiveStatus === "active",
            "a period saved as archived is taken in as an ordinary period",
          );
          check(
            taken.masterSetId === "jp-2099",
            "an unknown version of accounts and categories is kept as it is",
          );
        });
        await withSubject(open, async (target) => {
          for (const masterSetId of ["", " jp-2026"]) {
            await checkRejectedWith(
              HTTP_BAD_REQUEST,
              target.fiscalPeriods.importArchived(
                withVersion(masterSetId, PERIOD_2026.name),
              ),
              `a version of accounts written as ${JSON.stringify(masterSetId)} is refused`,
            );
          }
        });
      });
    },
  },

  {
    name: "copies every value of a period to another backend but its ids and times: the opening and its reversals, the entries with their numbers, partners, shares and categories, and the marks of a closed period",
    async run(open) {
      await withSubject(open, async (source) => {
        const master = await loadLatestJournalMaster(source);
        const next = await source.fiscalPeriods.start(
          (await nextPeriodWithCarriedReversal(source)).id,
        );
        const taxCategory = master.taxCategories.at(-1);
        const businessCategory = master.businessCategories.at(-1);
        check(
          taxCategory != null && businessCategory != null,
          "master data has tax and business categories",
        );
        const entry = pairEntry(master, {
          date: "2026-03-01",
          description: "写す仕訳",
          debit: COMMUNICATION_EXPENSE,
          credit: CASH,
          amount: 3_300,
          localId: "copy-1",
        });
        await source.entries.create(next.id, {
          ...entry,
          businessRate: 0.5,
          lines: entry.lines.map((line) => ({
            ...line,
            partnerName: "写す取引先",
            taxCategoryId: taxCategory.id,
            businessCategoryId: businessCategory.id,
          })),
        });
        const periods = await source.fiscalPeriods.getAll();
        const periodValues = (period: FiscalPeriodApiRecord) =>
          JSON.stringify({
            name: period.name,
            startDate: period.startDate,
            endDate: period.endDate,
            phase: period.phase,
            masterSetId: period.masterSetId,
            openingBalancesCompleted: period.openingBalancesCompleted,
            documentsReceivedCompleted: period.documentsReceivedCompleted,
            balanceLines: period.opening.balanceLines
              .map((line) => [line.id, line.accountId, line.amount])
              .sort(),
            journals: period.opening.journals
              .map((journal) =>
                JSON.stringify({
                  date: journal.date,
                  description: journal.description,
                  businessRate: journal.businessRate,
                  lines: journal.lines.map(lineValues).sort(),
                }),
              )
              .sort(),
          });
        const entryValues = async (
          backend: OpenkkBackendPort,
          fiscalPeriodId: string,
        ) =>
          JSON.stringify(
            (await backend.entries.getAll(fiscalPeriodId))
              .map((stored) => ({
                date: stored.date,
                description: stored.description,
                localId: stored.localId,
                businessRate: stored.businessRate,
                lines: stored.lines.map(lineValues).sort(),
              }))
              .sort((left, right) =>
                `${left.date}${left.localId}${left.description}`.localeCompare(
                  `${right.date}${right.localId}${right.description}`,
                ),
              ),
          );
        await withSubject(open, async (target) => {
          for (const period of periods) {
            const copied = await copyFiscalPeriodToBackend(
              source,
              period,
              target,
              CLOSING_DAY,
            );
            check(
              periodValues(copied) === periodValues(period),
              `the copy of ${period.name} keeps its dates, phase, version, marks and opening`,
            );
            check(
              (await entryValues(target, copied.id)) ===
                (await entryValues(source, period.id)),
              `the copy of ${period.name} keeps every value of its entries`,
            );
          }
        });
      });
    },
  },

  {
    name: "takes in a fiscal period copied from another backend",
    async run(open) {
      await withSubject(open, async (source) => {
        const period = await closedPeriodWithFixedAsset(source);
        await withSubject(open, async (target) => {
          const copied = await copyFiscalPeriodToBackend(
            source,
            period,
            target,
            CLOSING_DAY,
          );
          check(
            copied.name === period.name && copied.phase === "post_closing",
            "the copied period keeps its name and phase",
          );
          check(
            copied.masterSetId === period.masterSetId,
            "the copied period keeps its version of accounts and categories",
          );
          const [sourceAsset] = await source.fixedAssets.getAll(period.id);
          const [copiedAsset] = await target.fixedAssets.getAll(copied.id);
          const content = (asset: typeof sourceAsset) =>
            asset == null
              ? null
              : JSON.stringify({
                  ...asset,
                  id: "",
                  fiscalPeriodId: "",
                  createdAt: "",
                  updatedAt: "",
                });
          check(
            sourceAsset != null &&
              content(sourceAsset) === content(copiedAsset),
            "the copied fixed asset keeps every field but its id and times",
          );
          check(
            (await target.entries.getAll(copied.id)).length ===
              (await source.entries.getAll(period.id)).length,
            "the copied period keeps its entries",
          );
          check(
            (await target.fixedAssets.getAll(copied.id)).length === 1,
            "the copied period keeps its fixed assets",
          );
          await checkRejectedWith(
            HTTP_CONFLICT,
            copyFiscalPeriodToBackend(source, period, target, CLOSING_DAY),
            "a copy that overlaps a stored period is refused",
          );
        });
      });
    },
  },

  {
    name: "carries over from a period of another backend as from a period of its own",
    async run(open) {
      await withSubject(open, async (source) => {
        const closed = await closedPeriodWithFixedAsset(source);
        const carriedHere = await source.fiscalPeriods.createNext({
          sourceFiscalPeriodId: closed.id,
          ...PERIOD_2027,
          carryBalances: true,
          reversalEntryIds: [],
          carryFixedAssets: true,
        });
        await withSubject(open, async (target) => {
          const opened = await target.fiscalPeriods.create(PERIOD_2027);
          const carried = await carryOverFromBackend(
            source,
            closed,
            target,
            opened.id,
            CLOSING_DAY,
            null,
          );
          const linesOf = (period: FiscalPeriodApiRecord) =>
            JSON.stringify(
              period.opening.balanceLines
                .map((line) => [line.accountId, line.amount])
                .sort(),
            );
          check(
            linesOf(carried) === linesOf(carriedHere),
            "the opening carried from a file equals the opening carried within the backend",
          );
          check(
            (await target.fixedAssets.getAll(opened.id)).map(
              (asset) => asset.name,
            )[0] === "ノートパソコン",
            "the fixed asset is carried from the file",
          );
          await checkRejectedWith(
            HTTP_BAD_REQUEST,
            target.fiscalPeriods.applyCarryoverFromArchive(opened.id, {
              archive: {
                manifest: {},
                fiscalPeriod: {},
                entries: [],
                fixedAssets: [],
                closings: [],
              },
              carryBalances: true,
              reversalEntryIds: null,
              carryFixedAssets: true,
            }),
            "a carryover from a file that is not a fiscal period archive is refused",
          );
        });
      });
    },
  },

  {
    name: "keeps the reversals of the opening when it carries over from a period of another backend",
    async run(open) {
      await withSubject(open, async (source) => {
        const closed = await closedPeriod(source, PERIOD_2025, null);
        await withSubject(open, async (target) => {
          const withReversal = await nextPeriodWithCarriedReversal(target);

          const carried = await carryOverFromBackend(
            source,
            closed,
            target,
            withReversal.id,
            CLOSING_DAY,
            null,
          );

          check(
            openingCashOf(carried) === OPENING_CASH + SALES_IN_CASH,
            "the opening takes the balances of the period of the other backend",
          );
          check(
            sameInAnyOrder(
              carried.opening.journals,
              withReversal.opening.journals,
            ) &&
              sameInAnyOrder(
                (await storedPeriod(target, withReversal.id)).opening.journals,
                withReversal.opening.journals,
              ),
            "the reversal the opening already had is kept, when no reversals are chosen",
          );
        });
      });
    },
  },

  {
    name: "makes the reversals chosen in a period of another backend as createNext makes them, and refuses an entry that period does not hold",
    async run(open) {
      await withSubject(open, async (source) => {
        const carriedHere = await nextPeriodWithCarriedReversal(source);
        const closed = (await source.fiscalPeriods.getAll()).find(
          (period) => period.startDate === PERIOD_2025.startDate,
        )!;
        const accrual = (await source.entries.getAll(closed.id)).find(
          (entry) => entry.description === "12月分の通信費",
        )!;
        const shapeOf = (period: FiscalPeriodApiRecord) =>
          period.opening.journals.map((journal) => ({
            date: journal.date,
            description: journal.description,
            lines: journal.lines.map((line) => [
              line.side,
              line.bookAccountId,
              line.amount,
            ]),
          }));
        await withSubject(open, async (target) => {
          const opened = await target.fiscalPeriods.create(PERIOD_2026);

          await checkRejectedWith(
            HTTP_NOT_FOUND,
            carryOverFromBackend(
              source,
              closed,
              target,
              opened.id,
              CLOSING_DAY,
              ["entry-the-period-does-not-hold"],
            ),
            "a reversal of an entry the period of the other backend does not hold is refused",
          );
          const carried = await carryOverFromBackend(
            source,
            closed,
            target,
            opened.id,
            CLOSING_DAY,
            [accrual.id],
          );

          check(
            carried.opening.journals.length === 1 &&
              sameInAnyOrder(shapeOf(carried), shapeOf(carriedHere)) &&
              sameInAnyOrder(
                shapeOf(await storedPeriod(target, opened.id)),
                shapeOf(carriedHere),
              ),
            "the reversal chosen in the period of the other backend is made as createNext makes it",
          );
          const cleared = await carryOverFromBackend(
            source,
            closed,
            target,
            opened.id,
            CLOSING_DAY,
            [],
          );
          check(
            cleared.opening.journals.length === 0,
            "choosing no reversals clears the reversals of the opening",
          );
        });
      });
    },
  },

  contractCase(
    "keeps the start and the reversals of a carried period not started, and moves only its end",
    async (backend) => {
      const next = await nextPeriodWithCarriedReversal(backend);

      const shortened = await backend.fiscalPeriods.patch(next.id, {
        endDate: "2026-06-30",
      });
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(next.id, { startDate: "2026-04-01" }),
        "a new start for a period holding carried opening balances is refused",
      );

      check(
        sameInAnyOrder(shortened.opening.journals, next.opening.journals),
        "a reversal the new end still holds is kept",
      );
      const stored = await storedPeriod(backend, next.id);
      check(
        stored.startDate === next.startDate &&
          sameInAnyOrder(stored.opening.journals, next.opening.journals) &&
          sameInAnyOrder(
            stored.opening.balanceLines,
            next.opening.balanceLines,
          ),
        "the refused start leaves the start, the reversals and the opening balances as they were",
      );
      const started = await backend.fiscalPeriods.start(next.id);
      check(
        started.phase === "journalizing",
        "the period with a new end starts",
      );
    },
  ),

  contractCase(
    "keeps the carried reversals when only the opening balances are patched, and refuses a patch that sends the whole opening",
    async (backend) => {
      const next = await nextPeriodWithCarriedReversal(backend);
      const raised = next.opening.balanceLines.map((line) =>
        line.accountId === CASH_BALANCE_LINE_ID ||
        line.accountId === `l:${OWNER_EQUITY}`
          ? { ...line, amount: line.amount + 1_000 }
          : line,
      );

      const patched = await backend.fiscalPeriods.patch(next.id, {
        openingBalanceLines: raised,
      });

      check(
        openingCashOf(patched) === (openingCashOf(next) ?? 0) + 1_000,
        "the opening balances are patched",
      );
      check(
        sameInAnyOrder(patched.opening.journals, next.opening.journals),
        "patching the opening balances keeps the reversals the carryover wrote",
      );
      const wholeOpening = {
        opening: { balanceLines: raised, journals: [] },
      } as unknown as FiscalPeriodPatchInput;
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fiscalPeriods.patch(next.id, wholeOpening),
        "a patch that sends the whole opening is refused",
      );
      check(
        sameOpening(
          (await storedPeriod(backend, next.id)).opening,
          patched.opening,
        ),
        "the refused patch changes nothing",
      );
    },
  ),

  contractCase(
    "refuses to change an entry or a fixed asset through the URL of another period",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const closed = await closedPeriod(backend, PERIOD_2025, "2025-02-01");
      const closedEntries = await backend.entries.getAll(closed.id);
      const closedAssets = await backend.fixedAssets.getAll(closed.id);
      const closedEntry = closedEntries.find(
        (entry) => !isMaterializedVirtualEntry(entry),
      );
      const [closedAsset] = closedAssets;
      check(
        closedEntry != null && closedAsset != null,
        "the closed period holds an entry and a fixed asset",
      );
      const open = await journalizingPeriod(backend);
      const input = pairEntry(master, {
        date: "2026-03-01",
        description: "書き換え",
        debit: CASH,
        credit: SALES,
        amount: 1,
        localId: null,
      });

      for (const [startCall, expectation] of [
        [
          () => backend.entries.update(open.id, closedEntry.id, input),
          "an entry of another period cannot be updated",
        ],
        [
          () => backend.entries.remove(open.id, closedEntry.id),
          "an entry of another period cannot be removed",
        ],
        [
          () =>
            backend.entries.applyChanges(open.id, {
              updates: [{ id: closedEntry.id, input }],
              creates: [],
              removeIds: [],
            }),
          "an entry of another period cannot be changed in a batch",
        ],
        [
          () =>
            backend.entries.applyChanges(open.id, {
              updates: [],
              creates: [],
              removeIds: [closedEntry.id],
            }),
          "an entry of another period cannot be removed in a batch",
        ],
        [
          () =>
            backend.fixedAssets.patch(open.id, closedAsset.id, {
              name: "書き換え",
            }),
          "a fixed asset of another period cannot be changed",
        ],
        [
          () => backend.fixedAssets.remove(open.id, closedAsset.id),
          "a fixed asset of another period cannot be removed",
        ],
      ] as const) {
        await checkRejectedWith(HTTP_NOT_FOUND, startCall(), expectation);
      }
      check(
        JSON.stringify(await backend.entries.getAll(closed.id)) ===
          JSON.stringify(closedEntries) &&
          JSON.stringify(await backend.fixedAssets.getAll(closed.id)) ===
            JSON.stringify(closedAssets),
        "the other period is left as it was",
      );
    },
  ),

  contractCase(
    "refuses a closing one yen off, closes with a sale at a gain to the bank and assets in their last year, and removes the closed period",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const asset = {
        usefulLife: 4,
        depreciationMethod: "straight_line" as const,
        businessRate: 1,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      const inItsLastYear = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "最後の年のパソコン",
        acquisitionDate: "2023-01-10",
        acquisitionCost: 300_000,
        acquisitionPaidFrom: null,
        openingBookValue: 30_000,
      });
      const softwareInItsLastYear = await backend.fixedAssets.create(
        period.id,
        {
          ...asset,
          name: "最後の年の会計ソフト",
          acquisitionDate: "2023-01-10",
          acquisitionCost: 300_000,
          acquisitionPaidFrom: null,
          openingBookValue: 30_000,
          bookAccountId: accountId(master, SOFTWARE),
        },
      );
      const soldAtAGain = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "高く売れたカメラ",
        acquisitionDate: "2026-02-01",
        acquisitionCost: 200_000,
        acquisitionPaidFrom: null,
        openingBookValue: null,
      });
      await backend.fixedAssets.patch(period.id, soldAtAGain.id, {
        status: "sold",
        disposalDate: "2026-10-31",
        disposalPrice: 190_000,
        disposalProceedsTo: "bank",
      });
      const preClosed = await backend.preClosings.run(period.id);
      const closingEntries = buildFinalClosingPayload(
        await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
        master,
      );
      const lastDepreciation = closingEntries.find(
        (entry) =>
          entry.localId === `virtual:virtual-fixed-asset-${inItsLastYear.id}`,
      );
      check(
        lastDepreciation != null &&
          lastDepreciation.lines.length === 2 &&
          lastDepreciation.lines.every((line) => line.amount === 29_999),
        "an asset in its last year depreciates down to the memorandum value of 1 yen",
      );
      const lastSoftwareDepreciation = closingEntries.find(
        (entry) =>
          entry.localId ===
          `virtual:virtual-fixed-asset-${softwareInItsLastYear.id}`,
      );
      check(
        lastSoftwareDepreciation != null &&
          lastSoftwareDepreciation.lines.length === 2 &&
          lastSoftwareDepreciation.lines.every(
            (line) => line.amount === 30_000,
          ),
        "intangible software in its last year depreciates down to zero, as the law leaves it no memorandum value",
      );

      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.closings.run(
          period.id,
          closingEntries.map((entry) =>
            entry === lastDepreciation
              ? {
                  ...entry,
                  lines: entry.lines.map((line) => ({
                    ...line,
                    amount: line.amount + 1,
                  })),
                }
              : entry,
          ),
        ),
        "a closing one yen off what the backend computes is refused",
      );
      check(
        (await storedPeriod(backend, period.id)).phase === "pre_closing",
        "the refused closing leaves the period pre-closed",
      );
      const closed = await backend.closings.run(period.id, closingEntries);
      check(closed.phase === "post_closing", "the exact closing is accepted");
      const sale = (await backend.entries.getAll(period.id)).find(
        (entry) =>
          entry.localId ===
          `virtual:virtual-fixed-asset-sale-${soldAtAGain.id}`,
      );
      check(sale != null, "the sale is stored with the closing");
      const amountOf = (side: "debit" | "credit", name: string) =>
        sale.lines.find(
          (line) =>
            line.side === side &&
            line.bookAccountId === accountId(master, name),
        )?.amount ?? null;
      check(
        amountOf("debit", ORDINARY_DEPOSIT) === 190_000 &&
          amountOf("credit", EQUIPMENT) === 162_500 &&
          amountOf("credit", "事業主借") === 27_500,
        "a sale at a gain puts the price into the bank account and the gain into 事業主借, outside business income",
      );

      await backend.fiscalPeriods.remove(period.id);
      check(
        (await backend.fiscalPeriods.getAll()).every(
          (candidate) => candidate.id !== period.id,
        ),
        "a closed period is removed with its closing entries and fixed assets",
      );
      await checkRejectedWith(
        HTTP_NOT_FOUND,
        backend.entries.getAll(period.id),
        "the entries of a removed period are gone",
      );
    },
  ),

  contractCase(
    "books the purchase of a fixed asset bought in the period against what paid for it, refuses one for an asset bought before the period, and closes only with it",
    async (backend) => {
      const master = await loadLatestJournalMaster(backend);
      const period = await journalizingPeriod(backend);
      const asset = {
        usefulLife: 5,
        depreciationMethod: "straight_line" as const,
        businessRate: 0.8,
        bookAccountId: accountId(master, EQUIPMENT),
      };
      const printer = await backend.fixedAssets.create(period.id, {
        ...asset,
        name: "プリンター",
        acquisitionDate: "2026-05-12",
        acquisitionCost: 300_000,
        acquisitionPaidFrom: "payable",
        openingBookValue: null,
      });
      check(
        printer.acquisitionPaidFrom === "payable",
        "what paid for the purchase is stored with the fixed asset",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.create(period.id, {
          ...asset,
          name: "前の年に買ったプリンター",
          acquisitionDate: "2025-06-01",
          acquisitionCost: 300_000,
          acquisitionPaidFrom: "bank",
          openingBookValue: 250_000,
        }),
        "a purchase entry for an asset bought before the period is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, printer.id, {
          acquisitionDate: "2025-12-31",
          openingBookValue: 300_000,
        }),
        "moving the acquisition of an asset with a purchase entry before the period is refused",
      );
      await checkRejectedWith(
        HTTP_BAD_REQUEST,
        backend.fixedAssets.patch(period.id, printer.id, {
          acquisitionPaidFrom: "receivable",
        } as unknown as Parameters<
          OpenkkBackendPort["fixedAssets"]["patch"]
        >[2]),
        "a payment source it does not know is refused",
      );
      const paidInCash = await backend.fixedAssets.patch(
        period.id,
        printer.id,
        { acquisitionPaidFrom: "cash" },
      );
      check(
        paidInCash.acquisitionPaidFrom === "cash" &&
          paidInCash.acquisitionDate === "2026-05-12",
        "a patch changes what paid for the purchase and leaves the rest",
      );

      const preClosed = await backend.preClosings.run(period.id);
      const closingEntries = buildFinalClosingPayload(
        await loadFiscalPeriodReportInput(backend, preClosed, CLOSING_DAY),
        master,
      );
      const purchaseLocalId = `virtual:virtual-fixed-asset-purchase-${printer.id}`;
      const purchase = closingEntries.find(
        (entry) => entry.localId === purchaseLocalId,
      );
      const amountOf = (side: "debit" | "credit", name: string) =>
        purchase?.lines.find(
          (line) =>
            line.side === side &&
            line.bookAccountId === accountId(master, name),
        )?.amount ?? null;
      check(
        purchase != null &&
          purchase.date === "2026-05-12" &&
          purchase.lines.length === 2 &&
          amountOf("debit", EQUIPMENT) === 300_000 &&
          amountOf("credit", CASH) === 300_000,
        "the closing books the purchase on the acquisition date against the cash that paid for it",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.closings.run(
          period.id,
          closingEntries.filter((entry) => entry !== purchase),
        ),
        "a closing without the purchase entry is refused",
      );
      const closed = await backend.closings.run(period.id, closingEntries);
      check(closed.phase === "post_closing", "the closing with it is accepted");
      check(
        (await backend.entries.getAll(period.id)).some(
          (entry) => entry.localId === purchaseLocalId,
        ),
        "the purchase entry is stored with the closing",
      );
    },
  ),

  contractCase("reports its maintenance status", async (backend) => {
    const status = await backend.maintenance.get();
    check(
      typeof status.enabled === "boolean",
      "maintenance has an enabled flag",
    );
  }),
];

async function withPurgedPeriod(
  open: OpenBackendWithPurgedPeriod,
  run: (backend: OpenkkBackendPort, purgedPeriodId: string) => Promise<void>,
): Promise<void> {
  const subject = await open();
  try {
    await run(subject.backend, subject.purgedPeriodId);
  } finally {
    await subject.close();
  }
}

function purgedPeriodCase(
  name: string,
  run: (backend: OpenkkBackendPort, purgedPeriodId: string) => Promise<void>,
): PurgedPeriodContractCase {
  return { name, run: (open) => withPurgedPeriod(open, run) };
}

export const PURGED_PERIOD_CONTRACT_CASES: PurgedPeriodContractCase[] = [
  purgedPeriodCase(
    "lists a period whose data was purged and refuses to read or change its data",
    async (backend, purgedPeriodId) => {
      const purged = await storedPeriod(backend, purgedPeriodId);
      check(
        purged.archiveStatus === "purged",
        "the period is listed as purged",
      );
      const master = await loadLatestJournalMaster(backend);
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.getAll(purgedPeriodId),
        "the entries of a purged period cannot be read",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fixedAssets.getAll(purgedPeriodId),
        "the fixed assets of a purged period cannot be read",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.entries.create(
          purgedPeriodId,
          pairEntry(master, {
            date: "2025-03-01",
            description: "売上",
            debit: CASH,
            credit: SALES,
            amount: SALES_IN_CASH,
            localId: null,
          }),
        ),
        "an entry cannot be added to a purged period",
      );
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.patch(purgedPeriodId, { name: "名前を変える" }),
        "a purged period cannot be changed",
      );
      check(
        (await storedPeriod(backend, purgedPeriodId)).name === purged.name,
        "the refused change leaves the purged period as it was",
      );
    },
  ),

  purgedPeriodCase(
    "neither counts a purged period for overlapping dates nor carries over from it",
    async (backend, purgedPeriodId) => {
      const sameDates = await backend.fiscalPeriods.create({
        ...PURGED_PERIOD_RANGE,
        name: "取り込み直した年",
      });
      check(
        sameDates.startDate === PURGED_PERIOD_RANGE.startDate,
        "a period with the dates of a purged period can be created",
      );
      await backend.fiscalPeriods.remove(sameDates.id);
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.createNext({
          sourceFiscalPeriodId: purgedPeriodId,
          ...PERIOD_2026,
          carryBalances: true,
          reversalEntryIds: [],
          carryFixedAssets: true,
        }),
        "the next period cannot be created from a purged period",
      );
      const next = await backend.fiscalPeriods.create(PERIOD_2026);
      await checkRejectedWith(
        HTTP_CONFLICT,
        backend.fiscalPeriods.applyCarryover(next.id, {
          sourceFiscalPeriodId: purgedPeriodId,
          carryBalances: true,
          reversalEntryIds: null,
          carryFixedAssets: true,
        }),
        "a purged period cannot be carried over",
      );
    },
  ),

  purgedPeriodCase(
    "removes a purged period",
    async (backend, purgedPeriodId) => {
      await backend.fiscalPeriods.remove(purgedPeriodId);
      check(
        (await backend.fiscalPeriods.getAll()).every(
          (period) => period.id !== purgedPeriodId,
        ),
        "the removed purged period is no longer listed",
      );
    },
  ),
];
