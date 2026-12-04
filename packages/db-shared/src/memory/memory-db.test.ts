import { describe, expect, it } from "vitest";

import { createMemoryDb } from "./memory-db.js";

describe("createMemoryDb", () => {
  it("creates independent adapters concurrently", async () => {
    const [first, second] = await Promise.all([
      createMemoryDb(null),
      createMemoryDb(null),
    ]);
    try {
      const created = await first.db.fiscalPeriods.create("user-1", {
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });

      expect(await first.db.fiscalPeriods.getAll("user-1")).toEqual([created]);
      expect(await second.db.fiscalPeriods.getAll("user-1")).toEqual([]);
    } finally {
      first.close();
      second.close();
    }
  });
});

describe("closing a memory database", () => {
  it("stops answering once closed", async () => {
    const adapter = await createMemoryDb(null);
    expect(await adapter.db.fiscalPeriods.getAll("user-1")).toEqual([]);
    adapter.close();
    await expect(adapter.db.fiscalPeriods.getAll("user-1")).rejects.toThrow();
  });
});
