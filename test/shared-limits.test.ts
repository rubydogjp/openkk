import { describe, expect, it } from "vitest";

import * as driverDomain from "../packages/driver/src/domain/index.js";
import * as driverPorts from "../packages/driver/src/ports/index.js";
import * as engineDomain from "../packages/engine/src/domain/index.js";

const SHARED_LIMITS = [
  "MAX_ENTRY_LINES",
  "MAX_ENTRY_IMPORT_ITEMS",
  "MAX_ENTRY_IMPORT_LINES",
  "MAX_TEXT_FIELD_LENGTH",
  "MAX_FISCAL_PERIOD_ARCHIVE_BYTES",
  "MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES",
  "MAX_FIXED_ASSET_USEFUL_LIFE_YEARS",
  "MIN_NEW_FIXED_ASSET_USEFUL_LIFE_YEARS",
  "BUSINESS_RATE_UNITS_PER_ONE",
] as const;

describe("shared driver/engine limits", () => {
  it.each(SHARED_LIMITS)("keeps %s identical on both sides", (name) => {
    const driverLimit = (driverDomain as Record<string, unknown>)[name];
    const engineLimit = (engineDomain as Record<string, unknown>)[name];
    expect(typeof driverLimit).toBe("number");
    expect(driverLimit).toBe(engineLimit);
  });
});

describe("shared carryover rules", () => {
  it("carries fixed assets of the same states on both sides and refuses the others with the same words", () => {
    expect([...driverDomain.CARRIED_FIXED_ASSET_STATUSES].sort()).toEqual(
      [...engineDomain.CARRIED_FIXED_ASSET_STATUSES].sort(),
    );
    expect(driverDomain.FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE).toBe(
      engineDomain.FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE,
    );
  });

  it.each([
    [
      "bought the day before the next period starts",
      "2026-12-31",
      "acct_equipment",
    ],
    [
      "bought on the day the next period starts",
      "2027-01-01",
      "acct_equipment",
    ],
    ["bought after the next period started", "2027-03-01", "acct_equipment"],
    ["of an account not depreciated", "2015-04-01", "acct_land"],
    [
      "bought under the old straight-line method",
      "2005-04-01",
      "acct_building",
    ],
  ])(
    "replaces a fixed asset %s on both sides alike",
    (_label, acquisitionDate, bookAccountId) => {
      const target = { startDate: "2027-01-01" };
      const asset = { acquisitionDate, bookAccountId, status: "active" };
      expect(
        driverDomain.fixedAssetsReplacedByCarryover([asset], target).length ===
          1,
      ).toBe(!engineDomain.keepsFixedAssetOnCarryover(asset, target));
    },
  );
});

describe("shared rule for assets outside the ledger", () => {
  it("draws the line on the same day, on the same accounts, with the same words on both sides", () => {
    expect(driverDomain.FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD).toBe(
      engineDomain.FIRST_ACQUISITION_DATE_OF_STRAIGHT_LINE_METHOD,
    );
    expect(driverDomain.OLD_STRAIGHT_LINE_METHOD_MESSAGE).toBe(
      engineDomain.OLD_STRAIGHT_LINE_METHOD_MESSAGE,
    );
    const fixedAssetAccountIds = engineDomain.MASTER_SETS.flatMap((masterSet) =>
      masterSet.bookAccounts
        .filter((account) => account.balanceSheetSection === "fixed_asset")
        .map((account) => account.id),
    );
    expect(fixedAssetAccountIds).toContain("acct_land");
    for (const acquisitionDate of ["2007-03-31", "2007-04-01"]) {
      for (const bookAccountId of fixedAssetAccountIds) {
        expect(
          driverDomain.isDepreciatedByTheLedger({
            acquisitionDate,
            bookAccountId,
          }),
        ).toBe(
          engineDomain.isDepreciatedByTheLedger({
            acquisitionDate,
            bookAccountId,
          }),
        );
      }
    }
  });
});

describe("shared error codes", () => {
  it("gives the refusal without a message for the user the same code on both sides", () => {
    expect(driverPorts.INVALID_REQUEST_ERROR_CODE).toBe(
      engineDomain.INVALID_REQUEST_ERROR_CODE,
    );
    expect(engineDomain.engineValidationError("refused", null).code).toBe(
      driverPorts.INVALID_REQUEST_ERROR_CODE,
    );
    expect(engineDomain.engineValidationError("refused", "文").code).toBeNull();
  });
});
