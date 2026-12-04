import { describe, expect, it } from "vitest";

import {
  archiveClosingRecords,
  buildFiscalPeriodArchivePayload,
  FISCAL_PERIOD_ARCHIVE_FORMAT,
  FISCAL_PERIOD_ARCHIVE_VERSION,
} from "./fiscal-period-archive.js";

describe("fiscal period transfer shape", () => {
  it("keeps the format name and version a stable public contract, and copies the period into the manifest", () => {
    expect(FISCAL_PERIOD_ARCHIVE_FORMAT).toBe("openkk.fiscal-period-archive");
    expect(FISCAL_PERIOD_ARCHIVE_VERSION).toBe(2);

    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [],
      fixedAssets: [],
      closings: [],
    });

    expect(payload.manifest).toEqual({
      format: "openkk.fiscal-period-archive",
      version: 2,
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriodId: "fp-1",
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
  });

  it("records the closings a period has gone through", () => {
    const period = (phase: "journalizing" | "pre_closing" | "post_closing") =>
      archiveClosingRecords({ id: "fp-1", endDate: "2026-12-31", phase });

    expect(period("journalizing")).toEqual([]);
    expect(period("pre_closing")).toEqual([
      { fiscalPeriodId: "fp-1", year: 2026, kind: "pre_closing" },
    ]);
    expect(period("post_closing")).toEqual([
      { fiscalPeriodId: "fp-1", year: 2026, kind: "pre_closing" },
      { fiscalPeriodId: "fp-1", year: 2026, kind: "closing" },
    ]);
  });
});
