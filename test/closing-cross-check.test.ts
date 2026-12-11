import { describe, expect, it } from "vitest";
import {
  buildFinalClosingPayload,
  journalMasterOfSet,
  loadFiscalPeriodReportInput,
  type EntryApiRecord,
  type EntryLineApiRecord,
  type FiscalPeriodApiRecord,
  type FixedAssetApiRecord,
  type MasterSetApiRecord,
  type OpeningJournalApiRecord,
  type OpenkkBackendPort,
} from "../packages/driver/src/index.js";
import {
  assertClosingEntriesMatch,
  assertEntryMatchesRules,
  assertFixedAssetMatchesRules,
  assertOpeningMatchesRules,
  bookAccountsOfMasterSet,
  buildCarryoverOpeningJournals,
  buildExpectedClosingEntries,
  computeFixedAssetPeriodDepreciation,
  type DefaultBookAccount,
  FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD,
  isDepreciatedByTheLedger,
  MASTER_SETS,
  memorandumBookValueOf,
  straightLineDepreciationRateOfMasterSet,
} from "../packages/engine/src/index.js";
import { depreciableFixedAssetAccountOf } from "../packages/engine/src/domain/master-set-lookup.js";
import { masterSetRecords } from "../packages/engine/src/usecases/master-sets.js";

const MASTER_SET_ID = "jp-2026";
const KEEPS_ONE_DISPOSAL_OUTSIDE_THE_LEDGER_IN = 10;

function recordsADisposal(asset: { status: string }): boolean {
  return asset.status === "sold" || asset.status === "disposed";
}
const SEED = 20_261_128;
const CASES = 1_500;
const TIMEOUT_FOR_EVERY_GENERATED_CASE_MS = 60_000;
const STAMP = "2026-01-01T00:00:00.000Z";

const PERIODS: ReadonlyArray<readonly [string, string]> = [
  ["2026-01-01", "2026-12-31"],
  ["2027-01-01", "2027-12-31"],
  ["2028-01-01", "2028-12-31"],
  ["2026-04-15", "2027-04-14"],
  ["2026-03-31", "2027-03-30"],
  ["2027-03-01", "2028-02-29"],
  ["2028-02-29", "2029-02-28"],
  ["2026-07-01", "2026-12-31"],
  ["2026-12-31", "2026-12-31"],
  ["2026-01-31", "2026-02-28"],
  ["2026-01-31", "2027-01-30"],
  ["2026-08-31", "2027-08-30"],
  ["2026-02-28", "2027-02-27"],
  ["2026-10-15", "2027-03-31"],
];
const BUSINESS_RATES = [
  1, 1, 1, 0, 0.5, 0.29, 0.3333, 0.005, 0.999999, 0.145, 0.335, 0.7, 0.07, 0.57,
  0.58, 0.1, 0.99, 0.01, 0.8,
];
const USEFUL_LIVES = [2, 2, 3, 3, 4, 5, 6, 7, 8, 10, 15, 22, 47, 50];
const COSTS = [
  1, 2, 3, 10, 11, 12, 99, 100, 101, 999, 1_000, 1_001, 99_999, 100_000,
  199_999, 300_000, 300_001, 1_234_567, 9_999_999, 12_345_678_901,
];
const AMOUNTS = [
  0, 1, 2, 3, 5, 7, 9, 10, 99, 100, 101, 333, 1_450, 1_000, 999_999, 1_000_001,
  21_000, 123_456_789, 999_999_999_999,
];
const PROCEEDS = [null, "bank", "cash", "owner", "receivable"] as const;
const TAXES = ["tax_10", "tax_8", "tax_out_of_scope", "", "custom tax"];
const BUSINESSES = ["biz_none", "biz_5", "", "独自"];
const EMOJI = "\u{1F4BB}";
const ASSET_NAMES = [
  "業務用PC",
  "車",
  "あ".repeat(400),
  "あ".repeat(395),
  "あ".repeat(394) + EMOJI,
  "あ".repeat(395) + EMOJI,
  EMOJI.repeat(200),
  "  前後に空白  ",
];
const DESCRIPTIONS = [
  "摘要",
  "家賃",
  "あ".repeat(400),
  "あ".repeat(394) + EMOJI,
];
const REVERSIBLE_ACCOUNT_NAMES = new Set([
  "未収入金",
  "未収収益",
  "前払金",
  "前払費用",
  "貯蔵品",
  "未払金",
  "未払費用",
  "前受金",
  "前受収益",
]);
const LONG_TEXT_LENGTH = 395;

type Random = {
  int: (min: number, max: number) => number;
  pick: <T>(list: ReadonlyArray<T>) => T;
  chance: (probability: number) => boolean;
};

function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) =>
    min + Math.floor(next() * (max - min + 1));
  return {
    int,
    pick: (list) => {
      const item = list[int(0, list.length - 1)];
      if (item === undefined) throw new Error("empty list");
      return item;
    },
    chance: (probability) => next() < probability,
  };
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

function localDate(isoDate: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
}

const ACCOUNTS: ReadonlyArray<DefaultBookAccount> =
  MASTER_SETS.find((masterSet) => masterSet.id === MASTER_SET_ID)
    ?.bookAccounts ?? [];
const BOOK_ACCOUNTS = bookAccountsOfMasterSet(MASTER_SET_ID, MASTER_SETS);
const FIXED_ASSET_ACCOUNT_IDS = ACCOUNTS.filter(
  (account) =>
    account.accountType === "asset" &&
    account.balanceSheetSection === "fixed_asset",
).map((account) => account.id);
const DEPRECIABLE_FIXED_ASSET_ACCOUNT_IDS = FIXED_ASSET_ACCOUNT_IDS.filter(
  (id) => depreciableFixedAssetAccountOf(id) != null,
);
const PICKS_ANY_FIXED_ASSET_ACCOUNT_IN = 4;
const ENTRY_ACCOUNT_IDS = [
  ...(["expense", "cost_of_sales", "revenue", "asset", "liability"] as const)
    .flatMap((type) =>
      ACCOUNTS.filter((account) => account.accountType === type).slice(0, 10),
    )
    .map((account) => account.id),
  ...ACCOUNTS.filter((account) => account.accountType === "equity").map(
    (account) => account.id,
  ),
  "acct_proprietor_withdrawal",
  "acct_proprietor_loan",
  "acct_depreciation",
  "acct_bank",
  "acct_cash",
  "acct_accrued_revenue",
];
const PROFIT_LOSS_ACCOUNT_IDS = ACCOUNTS.filter((account) =>
  ["expense", "cost_of_sales", "revenue"].includes(account.accountType),
)
  .slice(0, 20)
  .map((account) => account.id);
const REVERSIBLE_ACCOUNT_IDS = ACCOUNTS.filter((account) =>
  REVERSIBLE_ACCOUNT_NAMES.has(account.name),
).map((account) => account.id);

type Coverage = {
  sales: number;
  disposals: number;
  assetsBoughtBeforeThePeriod: number;
  assetsOfTheOldStraightLineMethod: number;
  assetsOnAccountsNotDepreciated: number;
  closingsRefusedForDisposalsOutsideTheLedger: number;
  reversals: number;
  sharedReversals: number;
  sharedEntries: number;
  longTexts: number;
  periodsOffTheMonth: number;
  closingsBeforeTheEnd: number;
  closingEntries: number;
  intangibleAssetsDepreciatedToZero: number;
};

type ClosingCase = {
  period: FiscalPeriodApiRecord;
  entries: EntryApiRecord[];
  fixedAssets: FixedAssetApiRecord[];
  today: Date;
};

function generateCase(
  random: Random,
  caseIndex: number,
  coverage: Coverage,
): ClosingCase {
  const [startDate, endDate] = random.pick(PERIODS);
  const span = { startDate, endDate };
  const dateIn = (from: string, to: string) =>
    addDays(from, random.int(0, daysBetween(from, to)));

  const fixedAssets: FixedAssetApiRecord[] = [];
  const assetCount = random.int(0, 4);
  for (let index = 0; index < assetCount; index += 1) {
    const acquisitionDate = random.chance(0.4)
      ? dateIn(startDate, endDate)
      : addDays(startDate, -random.int(1, 8_000));
    const acquisitionCost = random.chance(0.6)
      ? random.pick(COSTS)
      : random.int(1, 5_000_000);
    const usefulLife = random.pick(USEFUL_LIVES);
    const boughtBefore = acquisitionDate < startDate;
    const status = random.pick([
      "active",
      "active",
      "retired",
      "sold",
      "sold",
      "disposed",
    ] as const);
    const disposed = status === "sold" || status === "disposed";
    const asset: FixedAssetApiRecord = {
      id: `fa-${caseIndex}-${index}`,
      userId: "user",
      fiscalPeriodId: "fp",
      name: random.pick(ASSET_NAMES),
      acquisitionDate,
      acquisitionCost,
      acquisitionPaidFrom: boughtBefore
        ? null
        : random.pick([null, "bank", "cash", "payable", "owner"] as const),
      usefulLife,
      depreciationMethod: "straight_line",
      depreciationRate: straightLineDepreciationRateOfMasterSet(
        MASTER_SET_ID,
        usefulLife,
      ),
      openingBookValue: boughtBefore
        ? random.pick([
            1,
            acquisitionCost,
            Math.max(1, Math.floor(acquisitionCost / 2)),
            Math.max(1, acquisitionCost - 1),
            random.int(1, acquisitionCost),
          ])
        : null,
      businessRate: random.pick(BUSINESS_RATES),
      status,
      disposalDate: disposed
        ? dateIn(
            acquisitionDate > startDate ? acquisitionDate : startDate,
            endDate,
          )
        : null,
      disposalPrice: null,
      disposalProceedsTo: null,
      bookAccountId:
        random.int(0, PICKS_ANY_FIXED_ASSET_ACCOUNT_IN - 1) === 0
          ? random.pick(FIXED_ASSET_ACCOUNT_IDS)
          : random.pick(DEPRECIABLE_FIXED_ASSET_ACCOUNT_IDS),
      createdAt: STAMP,
      updatedAt: STAMP,
    };
    if (status === "sold" && asset.disposalDate != null) {
      const { bookValue } = computeFixedAssetPeriodDepreciation(
        asset,
        startDate,
        asset.disposalDate,
      );
      asset.disposalPrice = random.pick([
        0,
        1,
        Math.max(0, bookValue - 1),
        bookValue,
        bookValue + 1,
        Math.floor(bookValue / 2),
        bookValue * 2,
        random.int(0, 3_000_000),
      ]);
      asset.disposalProceedsTo = random.pick(PROCEEDS);
    }
    if (
      recordsADisposal(asset) &&
      !isDepreciatedByTheLedger(asset) &&
      random.int(0, KEEPS_ONE_DISPOSAL_OUTSIDE_THE_LEDGER_IN - 1) !== 0
    ) {
      asset.status = "active";
      asset.disposalDate = null;
      asset.disposalPrice = null;
      asset.disposalProceedsTo = null;
    }
    try {
      assertFixedAssetMatchesRules(asset, span);
    } catch {
      continue;
    }
    fixedAssets.push(asset);
    if (asset.status === "sold") coverage.sales += 1;
    if (asset.status === "disposed") coverage.disposals += 1;
    if (boughtBefore) coverage.assetsBoughtBeforeThePeriod += 1;
    if (acquisitionDate < FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD) {
      coverage.assetsOfTheOldStraightLineMethod += 1;
    }
    if (depreciableFixedAssetAccountOf(asset.bookAccountId) == null) {
      coverage.assetsOnAccountsNotDepreciated += 1;
    }
    if (asset.name.length >= LONG_TEXT_LENGTH) coverage.longTexts += 1;
    if (
      memorandumBookValueOf(asset.bookAccountId) === 0 &&
      computeFixedAssetPeriodDepreciation(asset, startDate, endDate)
        .bookValue === 0
    ) {
      coverage.intangibleAssetsDepreciatedToZero += 1;
    }
  }

  const entries: EntryApiRecord[] = [];
  const entryCount = random.int(0, 6);
  for (let index = 0; index < entryCount; index += 1) {
    const entry: EntryApiRecord = {
      id: `e-${caseIndex}-${index}`,
      userId: "user",
      fiscalPeriodId: "fp",
      date: random.chance(0.3)
        ? random.pick([startDate, endDate])
        : dateIn(startDate, endDate),
      description: random.pick(DESCRIPTIONS),
      localId: random.chance(0.3) ? `n-${caseIndex}-${index}` : null,
      businessRate: random.chance(0.4) ? 1 : random.pick(BUSINESS_RATES),
      lines: balancedLines(random, ENTRY_ACCOUNT_IDS),
      createdAt: STAMP,
      updatedAt: STAMP,
    };
    try {
      assertEntryMatchesRules(entry, span, "Entry");
    } catch {
      continue;
    }
    entries.push(entry);
    if (entry.businessRate < 1) coverage.sharedEntries += 1;
  }

  const journals: OpeningJournalApiRecord[] = [];
  const accrualCount = random.chance(0.5) ? random.int(1, 4) : 0;
  for (let index = 0; index < accrualCount; index += 1) {
    const amount = random.chance(0.5)
      ? random.pick(AMOUNTS.filter((value) => value > 0))
      : random.int(1, 300_000);
    const side = random.pick(["debit", "credit"] as const);
    const shared = {
      partnerName: random.pick(["", "取引先A"]),
      taxCategoryId: random.pick(TAXES),
      businessCategoryId: random.pick(BUSINESSES),
    };
    const accrual = {
      id: `src-${index}`,
      date: addDays(startDate, -1),
      description: random.pick(DESCRIPTIONS),
      localId: null,
      businessRate: random.pick(BUSINESS_RATES),
      lines: [
        {
          id: "a",
          side,
          bookAccountId: random.pick(REVERSIBLE_ACCOUNT_IDS),
          amount,
          ...shared,
        },
        {
          id: "b",
          side: side === "debit" ? ("credit" as const) : ("debit" as const),
          bookAccountId: random.pick(PROFIT_LOSS_ACCOUNT_IDS),
          amount,
          ...shared,
        },
      ],
    };
    journals.push(
      ...buildCarryoverOpeningJournals({
        masterSetId: MASTER_SET_ID,
        entries: [accrual],
        startDate,
      }).map((journal) => ({ ...journal, id: `${journal.id}-${index}` })),
    );
  }
  assertOpeningMatchesRules({ balanceLines: [], journals }, span, "Opening", {
    completed: true,
  });
  coverage.reversals += journals.length;
  coverage.sharedReversals += journals.filter(
    (journal) => journal.businessRate < 1,
  ).length;
  if (startDate.slice(8) !== "01") coverage.periodsOffTheMonth += 1;

  const closingBeforeTheEnd = random.chance(0.2);
  if (closingBeforeTheEnd) coverage.closingsBeforeTheEnd += 1;
  const today = localDate(
    closingBeforeTheEnd ? dateIn(startDate, endDate) : addDays(endDate, 40),
  );
  return {
    period: {
      id: "fp",
      userId: "user",
      name: "期間",
      startDate,
      endDate,
      phase: "pre_closing",
      archiveStatus: "active",
      archivedAt: null,
      openingBalancesCompleted: true,
      documentsReceivedCompleted: false,
      masterSetId: MASTER_SET_ID,
      opening: { balanceLines: [], journals },
      createdAt: STAMP,
      updatedAt: STAMP,
    },
    entries,
    fixedAssets,
    today,
  };
}

function balancedLines(
  random: Random,
  accountIds: ReadonlyArray<string>,
): EntryLineApiRecord[] {
  const shared = {
    partnerName: random.pick(["", "取引先A"]),
    taxCategoryId: random.pick(TAXES),
    businessCategoryId: random.pick(BUSINESSES),
  };
  const lines: EntryLineApiRecord[] = [];
  let net = 0;
  const lineCount = random.pick([2, 2, 2, 3, 4, 6]);
  for (let index = 0; index < lineCount - 1; index += 1) {
    const side =
      index === 0 ? "debit" : random.pick(["debit", "credit"] as const);
    const amount = random.chance(0.5)
      ? random.pick(AMOUNTS)
      : random.int(0, 500_000);
    net += side === "debit" ? amount : -amount;
    lines.push({
      id: `l-${index}`,
      side,
      bookAccountId: random.pick(accountIds),
      amount,
      ...shared,
    });
  }
  lines.push({
    id: "l-last",
    side: net >= 0 ? "credit" : "debit",
    bookAccountId: random.pick(accountIds),
    amount: Math.abs(net),
    ...shared,
  });
  return lines;
}

function backendOf(
  masterSets: MasterSetApiRecord[],
  closingCase: ClosingCase,
): OpenkkBackendPort {
  return {
    masterData: { getMasterSets: async () => masterSets },
    entries: { getAll: async () => closingCase.entries },
    fixedAssets: { getAll: async () => closingCase.fixedAssets },
  } as unknown as OpenkkBackendPort;
}

describe("closing entries made by the driver and expected by the engine", () => {
  it(
    "agree on generated periods with sales, disposals, reversals, household shares and long texts, also when closing before the period ends",
    async () => {
      const masterSets: MasterSetApiRecord[] = masterSetRecords();
      const master = journalMasterOfSet(masterSets, MASTER_SET_ID);
      const random = seededRandom(SEED);
      const coverage: Coverage = {
        sales: 0,
        disposals: 0,
        assetsBoughtBeforeThePeriod: 0,
        assetsOfTheOldStraightLineMethod: 0,
        assetsOnAccountsNotDepreciated: 0,
        closingsRefusedForDisposalsOutsideTheLedger: 0,
        reversals: 0,
        sharedReversals: 0,
        sharedEntries: 0,
        longTexts: 0,
        periodsOffTheMonth: 0,
        closingsBeforeTheEnd: 0,
        closingEntries: 0,
        intangibleAssetsDepreciatedToZero: 0,
      };
      const disagreements: string[] = [];

      for (let caseIndex = 0; caseIndex < CASES; caseIndex += 1) {
        const closingCase = generateCase(random, caseIndex, coverage);
        const { period } = closingCase;
        const refusesTheClosing = closingCase.fixedAssets.some(
          (asset) =>
            recordsADisposal(asset) && !isDepreciatedByTheLedger(asset),
        );
        const reportInput = await loadFiscalPeriodReportInput(
          backendOf(masterSets, closingCase),
          period,
          closingCase.today,
        );
        if (refusesTheClosing) {
          expect(() => buildFinalClosingPayload(reportInput, master)).toThrow(
            expect.objectContaining({
              messageForUser:
                expect.stringContaining("本締めで仕訳になりません"),
            }),
          );
          coverage.closingsRefusedForDisposalsOutsideTheLedger += 1;
          continue;
        }
        const payload = buildFinalClosingPayload(reportInput, master);
        const expected = buildExpectedClosingEntries({
          periodStartDate: period.startDate,
          periodEndDate: period.endDate,
          entries: closingCase.entries,
          fixedAssets: closingCase.fixedAssets,
          openingJournals: period.opening.journals,
          bookAccounts: BOOK_ACCOUNTS,
        });
        coverage.closingEntries += payload.length;
        try {
          assertClosingEntriesMatch(payload, expected);
          for (const entry of payload) {
            assertEntryMatchesRules(entry, period, "Closing entry");
          }
        } catch (error) {
          disagreements.push(
            `case ${caseIndex} (${period.startDate}〜${period.endDate}): ${String(error)}`,
          );
        }
      }

      expect(disagreements).toEqual([]);
      expect(coverage.sales).toBeGreaterThan(600);
      expect(coverage.disposals).toBeGreaterThan(300);
      expect(coverage.assetsBoughtBeforeThePeriod).toBeGreaterThan(1_000);
      expect(coverage.assetsOfTheOldStraightLineMethod).toBeGreaterThan(100);
      expect(coverage.assetsOnAccountsNotDepreciated).toBeGreaterThan(300);
      expect(
        coverage.closingsRefusedForDisposalsOutsideTheLedger,
      ).toBeGreaterThan(20);
      expect(coverage.reversals).toBeGreaterThan(1_300);
      expect(coverage.sharedReversals).toBeGreaterThan(1_000);
      expect(coverage.sharedEntries).toBeGreaterThan(1_500);
      expect(coverage.longTexts).toBeGreaterThan(1_000);
      expect(coverage.periodsOffTheMonth).toBeGreaterThan(600);
      expect(coverage.closingsBeforeTheEnd).toBeGreaterThan(180);
      expect(coverage.closingEntries).toBeGreaterThan(5_000);
      expect(coverage.intangibleAssetsDepreciatedToZero).toBeGreaterThan(20);
    },
    TIMEOUT_FOR_EVERY_GENERATED_CASE_MS,
  );
});
