import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  DbSnapshot,
  FiscalPeriodDbRecord,
} from "@rubydogjp/openkk-engine";

import {
  closeTestBooks,
  openTestBooks,
  seededStore,
} from "../../test-support/books.js";
import { createMemoryDb } from "./memory-db.js";

afterEach(() => {
  closeTestBooks();
  vi.restoreAllMocks();
});

const period2026: FiscalPeriodDbRecord = {
  id: "fp-1",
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
  opening: { balanceLines: [], journals: [] },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("U+0000 in text given to the database", () => {
  it("refuses a seed holding U+0000 before storing anything", async () => {
    const seed: DbSnapshot = {
      fiscalPeriods: [{ ...period2026, name: "2026\u0000年分" }],
      entries: [],
      fixedAssets: [],
    };

    await expect(createMemoryDb(seed)).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("refuses an ID holding U+0000 in the books kept per period before searching each book for it", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const books = await openTestBooks(
      await seededStore({
        fiscalPeriods: [period2026],
        entries: [],
        fixedAssets: [],
      }),
    );

    await expect(
      books.adapter.db.entries.getById("entry\u0000"),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      books.adapter.db.fixedAssets.remove("asset\u0000"),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(errors).not.toHaveBeenCalled();
  });
});
