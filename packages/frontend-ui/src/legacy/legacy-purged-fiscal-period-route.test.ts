import { describe, expect, it } from "vitest";

import type { FiscalPeriod } from "@rubydogjp/openkk-driver";
import {
  LEGACY_PURGED_FISCAL_PERIOD_PATH,
  shouldRedirectLegacyPurgedFiscalPeriod,
} from "./legacy-purged-fiscal-period-route.js";

const closedPeriod = period({ phase: "post_closing" });
const purgedPeriod = period({ archiveStatus: "purged" });

describe("shouldRedirectLegacyPurgedFiscalPeriod", () => {
  it("redirects the routes of a purged period to the notice screen", () => {
    expect(
      shouldRedirectLegacyPurgedFiscalPeriod({
        isReady: true,
        hasSession: true,
        pathname: "/assist/fixed-assets",
        currentFiscalPeriod: purgedPeriod,
      }),
    ).toBe(true);
    expect(
      shouldRedirectLegacyPurgedFiscalPeriod({
        isReady: true,
        hasSession: true,
        pathname: LEGACY_PURGED_FISCAL_PERIOD_PATH,
        currentFiscalPeriod: purgedPeriod,
      }),
    ).toBe(false);
    expect(
      shouldRedirectLegacyPurgedFiscalPeriod({
        isReady: true,
        hasSession: true,
        pathname: "/assist/fixed-assets",
        currentFiscalPeriod: closedPeriod,
      }),
    ).toBe(false);
  });

  it("lets the list and the creation of periods open while a purged period is chosen, so another period can be chosen", () => {
    for (const pathname of ["/fiscal-periods", "/fiscal-periods/new"]) {
      expect(
        shouldRedirectLegacyPurgedFiscalPeriod({
          isReady: true,
          hasSession: true,
          pathname,
          currentFiscalPeriod: purgedPeriod,
        }),
      ).toBe(false);
    }
  });
});

function period(overrides: Partial<FiscalPeriod>): FiscalPeriod {
  return {
    id: "fp-1",
    userId: "user-1",
    name: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    phase: "journalizing",
    archiveStatus: "active",
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
    opening: {
      balanceLines: [],
      journals: [],
    },
    ...overrides,
  };
}
