import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const copying = vi.hoisted(() => ({ fails: false }));

vi.mock("@rubydogjp/openkk-db-shared", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@rubydogjp/openkk-db-shared")>();
  return {
    ...original,
    createSqlDbPort: async (
      ...args: Parameters<typeof original.createSqlDbPort>
    ) => {
      const port = await original.createSqlDbPort(...args);
      if (copying.fails && args[1] != null) {
        throw new Error("the disk is full");
      }
      return port;
    },
  };
});

const { openBookFile } = await import("./index.js");

const tempDirs: string[] = [];

afterEach(() => {
  copying.fails = false;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("leaves no file where it was writing a period that it could not finish", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-copy-failure-"));
  tempDirs.push(dir);
  const bookPath = path.join(dir, "book.openkk");
  const book = await openBookFile(bookPath, null);
  try {
    const period = await book.db.fiscalPeriods.create("user-1", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    const targetPath = path.join(dir, "2026.openkk");
    copying.fails = true;

    await expect(
      book.copyFiscalPeriodInto(period.id, targetPath),
    ).rejects.toThrow();

    expect(fs.readdirSync(dir)).toEqual(["book.openkk"]);
  } finally {
    book.close();
  }
});
