import { describe, expect, it } from "vitest";
import {
  createFixedClock,
  DEFAULT_EDITING_POLICY,
  DEFAULT_FISCAL_PERIOD_POLICY,
  type OpenkkConfig,
} from "@rubydogjp/openkk-driver";
import { createMemoryDb } from "@rubydogjp/openkk-db-shared/memory";

import {
  demoFixedAssetItems,
  demoOpeningBalanceLines,
} from "../demo/demo-content";
import { buildOpenkkDemoSeed } from "../demo/demo-seed";

const ASSET_ACCOUNT_NAME_BY_ID: Record<string, string> = {
  acct_equipment: "a:工具器具備品",
  acct_vehicle: "a:車両運搬具",
  acct_machine: "a:機械装置",
};

const config: OpenkkConfig = {
  clock: createFixedClock(new Date(2026, 8, 5)),
  bundleLabel: "デモ版",
  authMode: "embedded",
  embeddedUser: { kind: "embedded", id: "openkk-demo-user", displayName: "" },
  initialFiscalPeriodId: null,
  sessionStorageKey: "test.session",
  fiscalPeriodStorageKey: "test.fiscal_period",
  fiscalPeriodPolicy: DEFAULT_FISCAL_PERIOD_POLICY,
  editingPolicy: DEFAULT_EDITING_POLICY,
  debugRoutesEnabled: false,
  myPagePath: null,
};

describe("demo seed", () => {
  it("loads a balanced sample period ready for journalizing", async () => {
    const db = (await createMemoryDb(buildOpenkkDemoSeed(config))).db;
    const periods = await db.fiscalPeriods.getAll(config.embeddedUser.id);
    expect(periods.map((period) => period.id)).toEqual(["fp-2026"]);
    const period = periods[0]!;
    expect(period.phase).toBe("journalizing");
    expect(period.openingBalancesCompleted).toBe(true);
    const balances = period.opening.balanceLines;
    const total = (prefix: string) =>
      balances
        .filter((line) => line.accountId.startsWith(prefix))
        .reduce((sum, line) => sum + line.amount, 0);
    expect(total("a:")).toBeGreaterThan(0);
    expect(total("a:")).toBe(total("l:"));
  });

  it("gives the fixed assets bought before the period the book value the law leaves at its start", () => {
    const RATE_UNITS_PER_ONE = 1_000;
    const MEMORANDUM_BOOK_VALUE = 1;
    const statutoryOpeningBookValue = (asset: {
      acquisitionDate: string;
      acquisitionCost: number;
      depreciationRate: number;
    }) => {
      const [acquiredYear, acquiredMonth] = asset.acquisitionDate
        .split("-")
        .map(Number) as [number, number];
      const rateUnits = Math.round(asset.depreciationRate * RATE_UNITS_PER_ONE);
      let bookValue = asset.acquisitionCost;
      for (let year = acquiredYear; year < 2026; year += 1) {
        const months = year === acquiredYear ? 13 - acquiredMonth : 12;
        const depreciation = Math.ceil(
          (asset.acquisitionCost * rateUnits * months) /
            (12 * RATE_UNITS_PER_ONE),
        );
        bookValue = Math.max(MEMORANDUM_BOOK_VALUE, bookValue - depreciation);
      }
      return bookValue;
    };

    const boughtBefore = demoFixedAssetItems.filter(
      (asset) => asset.acquisitionDate < "2026-01-01",
    );

    expect(boughtBefore.length).toBeGreaterThan(0);
    for (const asset of boughtBefore) {
      expect([asset.id, asset.openingBookValue]).toEqual([
        asset.id,
        statutoryOpeningBookValue(asset),
      ]);
    }
  });

  it("opens with the opening book values of the fixed assets bought before the period", () => {
    const bookValues = new Map<string, number>();
    for (const asset of demoFixedAssetItems) {
      expect(asset.openingBookValue == null).toBe(
        asset.acquisitionDate >= "2026-01-01",
      );
      if (asset.openingBookValue == null) continue;
      const accountId = ASSET_ACCOUNT_NAME_BY_ID[asset.bookAccountId]!;
      bookValues.set(
        accountId,
        (bookValues.get(accountId) ?? 0) + asset.openingBookValue,
      );
    }
    expect(
      Object.fromEntries(
        demoOpeningBalanceLines
          .filter((line) => bookValues.has(line.accountId))
          .map((line) => [line.accountId, line.amount]),
      ),
    ).toEqual(Object.fromEntries(bookValues));
  });
});
